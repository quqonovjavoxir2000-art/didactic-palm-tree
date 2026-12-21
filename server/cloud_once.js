'use strict';

/**
 * 24/7 Cloud Cron Single-Shot Signal & Lifecycle Evaluator (GitHub Actions / Cron).
 * - Replays newly closed 5m bars + live quote on pending/active orders.
 * - Sends Telegram alerts for: Signal, Limit/Stop Activated, Smart BE, TP, BE, SL, and Expiry.
 */
const fs = require('fs');
const path = require('path');

for (const envPath of [path.join(__dirname, '..', '.env'), path.join(__dirname, '.env')]) {
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const eq = t.indexOf('=');
      if (eq > 0 && !process.env[t.slice(0, eq).trim()]) process.env[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
    }
  }
}

const rootDir = path.join(__dirname, '..');
const { CONFIG } = require(path.join(rootDir, 'js', 'config.js'));
const Indicators = require(path.join(rootDir, 'js', 'indicators.js'));
require(path.join(rootDir, 'js', 'fibonacci.js'));
const SMC = require(path.join(rootDir, 'js', 'smc.js'));
const ClusterAnalysis = require(path.join(rootDir, 'js', 'cluster.js'));
const Signals = require(path.join(rootDir, 'js', 'signals.js'));
const { ExecutionHelpers } = require(path.join(rootDir, 'js', 'trading.js'));
const AiAdvisor = require(path.join(rootDir, 'js', 'ai_advisor.js'));
const {
  fetchBinanceCandles,
  fetchBtcQuote,
  fetchFuturesMetrics,
  fetchMacroNews,
  fetchCryptoNews,
  fetchFundamentalData
} = require('./tv_feed');

const BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
const CHAT_ID = (process.env.TELEGRAM_CHAT_ID || '').trim();
const RISK_PCT = Math.min(2.0, Math.max(0.1, Number(process.env.RISK_PCT || CONFIG.DEFAULT_RISK_PCT)));
const INIT_BAL = Number(process.env.INITIAL_BALANCE || CONFIG.INITIAL_BALANCE);
const STATE_PATH = path.join(__dirname, 'cloud_state.json');

function round2(v) { return Math.round(v * 100) / 100; }
function utcDayKey(ms = Date.now()) { return new Date(ms).toISOString().slice(0, 10); }
function isWeekendUtc(ms = Date.now()) { const d = new Date(ms).getUTCDay(); return d === 0 || d === 6; }

function loadState() {
  const def = {
    balance: INIT_BAL,
    dailyDay: utcDayKey(),
    dailyStartBalance: INIT_BAL,
    dailyPnl: 0,
    dailyTradeCount: 0,
    consecutiveLosses: 0,
    dailyHalted: false,
    slCooldownUntil: 0,
    lastBarTime: 0,
    pendingOrders: [],
    activeOrders: [],
    history: [],
    sentSignalIds: []
  };
  try {
    if (fs.existsSync(STATE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
      return {
        ...def,
        ...parsed,
        pendingOrders: Array.isArray(parsed.pendingOrders) ? parsed.pendingOrders : [],
        activeOrders: Array.isArray(parsed.activeOrders) ? parsed.activeOrders : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
        sentSignalIds: Array.isArray(parsed.sentSignalIds) ? parsed.sentSignalIds : []
      };
    }
  } catch (_) {}
  return def;
}

function saveState(st) {
  fs.writeFileSync(STATE_PATH, JSON.stringify(st, null, 2));
}

function ensureDailyBucket(st, tsMs = Date.now()) {
  const today = utcDayKey(tsMs);
  if (st.dailyDay !== today) {
    st.dailyDay = today;
    st.dailyStartBalance = st.balance;
    st.dailyPnl = 0;
    st.dailyTradeCount = 0;
    st.consecutiveLosses = 0;
    st.dailyHalted = false;
  }
}

async function sendTelegram(text) {
  if (!BOT_TOKEN || !CHAT_ID) {
    console.log('[DRY-RUN TG]\n' + text.replace(/<[^>]+>/g, ''));
    return;
  }
  const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(BOT_TOKEN)}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: CHAT_ID, text, parse_mode: 'HTML' })
  });
  if (!res.ok) throw new Error(`Telegram ${res.status}: ${await res.text()}`);
}

async function notifyLifecycle(advisor, eventType, order, exitPrice = null, pnl = null, balance = null) {
  if (BOT_TOKEN && CHAT_ID) {
    await advisor.notifyOrderLifecycle(eventType, order, exitPrice, pnl);
    return;
  }
  const balTxt = Number.isFinite(balance) ? ` | Balans: $${balance.toFixed(2)}` : '';
  console.log(`[DRY-RUN ${eventType}] ${order.orderType} @ ${exitPrice || order.fillPrice || order.entryPrice}${pnl !== null ? ` | PnL: ${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}` : ''}${balTxt}`);
}

async function finalizeOrder(st, advisor, idx, exitPrice, netPnl, reason, tsMs) {
  ensureDailyBucket(st, tsMs);
  const [pos] = st.activeOrders.splice(idx, 1);
  st.balance = round2(st.balance + netPnl);
  st.dailyPnl = round2(st.dailyPnl + netPnl);
  if (netPnl < 0) {
    st.consecutiveLosses = (st.consecutiveLosses || 0) + 1;
    if (reason === 'SL') {
      const isMultiSl = st.consecutiveLosses >= (CONFIG.CONSEC_SL_SAFETY || 2);
      st.slCooldownUntil = tsMs + (isMultiSl ? (CONFIG.SL2_COOLDOWN_MS || 120 * 60 * 1000) : (CONFIG.SL_COOLDOWN_MS || 15 * 60 * 1000));
      if (CONFIG.HALT_ON_3_SL !== false && st.consecutiveLosses >= (CONFIG.CONSEC_SL_HALT || 2)) {
        st.dailyHalted = true;
      }
    }
  } else if (netPnl >= 0) {
    st.consecutiveLosses = 0;
  }
  const limitUsd = (st.dailyStartBalance || st.balance) * (CONFIG.DAILY_LOSS_LIMIT_PCT / 100);
  if (st.dailyPnl <= -limitUsd) st.dailyHalted = true;

  const closed = { ...pos, exitPrice: round2(exitPrice), closeReason: reason, pnl: round2(netPnl), closedAt: tsMs };
  st.history.unshift(closed);
  if (st.history.length > 200) st.history = st.history.slice(0, 200);
  await notifyLifecycle(advisor, reason, closed, exitPrice, closed.pnl, st.balance);
}

async function evaluateBarOrQuote(st, advisor, { high, low, close, bid, ask, tsMs }) {
  ensureDailyBucket(st, tsMs);
  const instCfg = CONFIG.INSTRUMENTS.BTCUSDT;
  const spreadUsd = close * (instCfg.spreadPct || 0.00002);
  const halfSpread = spreadUsd * 0.5;
  const buyLow = Number.isFinite(bid) ? bid : low - halfSpread;
  const buyHigh = Number.isFinite(bid) ? bid : high - halfSpread;
  const sellHigh = Number.isFinite(ask) ? ask : high + halfSpread;
  const sellLow = Number.isFinite(ask) ? ask : low + halfSpread;

  // 1. Active orders: SL -> TP -> Smart BE
  for (let i = st.activeOrders.length - 1; i >= 0; i--) {
    const pos = st.activeOrders[i];
    const remBtc = pos.remainingOz !== undefined ? pos.remainingOz : pos.sizeOz;
    const tpTarget = pos.tpPrice;
    const beTrig = Math.max(CONFIG.BE_TRIGGER_R || 0.78, pos.adaptiveBeTriggerR || CONFIG.BE_TRIGGER_R || 0.78);
    const beLock = CONFIG.BE_LOCK_R || 0.25;
    const holdMs = Math.max(0, tsMs - (pos.activatedAt || pos.createdAt || tsMs));

    if (pos.side === 'BUY') {
      pos.mfeR = Math.max(pos.mfeR || 0, (buyHigh - pos.fillPrice) / Math.max(10, pos.initialRisk));
      if (buyLow <= pos.slPrice) {
        const reason = pos.beMoved ? 'BE' : 'SL';
        const res = ExecutionHelpers.computeExitPriceAndCosts({
          side: 'BUY', orderType: pos.orderType, fillPrice: pos.fillPrice, targetExitPrice: pos.slPrice,
          sizeBtc: remBtc, holdMs, closeReason: reason, instCfg
        });
        await finalizeOrder(st, advisor, i, res.exitPrice, res.pnl, reason, tsMs);
        continue;
      }
      if (buyHigh >= tpTarget) {
        const res = ExecutionHelpers.computeExitPriceAndCosts({
          side: 'BUY', orderType: pos.orderType, fillPrice: pos.fillPrice, targetExitPrice: tpTarget,
          sizeBtc: remBtc, holdMs, closeReason: 'TP', instCfg
        });
        await finalizeOrder(st, advisor, i, res.exitPrice, res.pnl, 'TP', tsMs);
        continue;
      }
      if (CONFIG.BE_ENABLED && !pos.beMoved && buyHigh >= pos.fillPrice + pos.initialRisk * beTrig) {
        pos.slPrice = round2(pos.fillPrice + pos.initialRisk * beLock);
        pos.beMoved = true;
        await notifyLifecycle(advisor, 'BE_LOCKED', pos, null, null, st.balance);
      }
    } else {
      pos.mfeR = Math.max(pos.mfeR || 0, (pos.fillPrice - sellLow) / Math.max(10, pos.initialRisk));
      if (sellHigh >= pos.slPrice) {
        const reason = pos.beMoved ? 'BE' : 'SL';
        const res = ExecutionHelpers.computeExitPriceAndCosts({
          side: 'SELL', orderType: pos.orderType, fillPrice: pos.fillPrice, targetExitPrice: pos.slPrice,
          sizeBtc: remBtc, holdMs, closeReason: reason, instCfg
        });
        await finalizeOrder(st, advisor, i, res.exitPrice, res.pnl, reason, tsMs);
        continue;
      }
      if (sellLow <= tpTarget) {
        const res = ExecutionHelpers.computeExitPriceAndCosts({
          side: 'SELL', orderType: pos.orderType, fillPrice: pos.fillPrice, targetExitPrice: tpTarget,
          sizeBtc: remBtc, holdMs, closeReason: 'TP', instCfg
        });
        await finalizeOrder(st, advisor, i, res.exitPrice, res.pnl, 'TP', tsMs);
        continue;
      }
      if (CONFIG.BE_ENABLED && !pos.beMoved && sellLow <= pos.fillPrice - pos.initialRisk * beTrig) {
        pos.slPrice = round2(pos.fillPrice - pos.initialRisk * beLock);
        pos.beMoved = true;
        await notifyLifecycle(advisor, 'BE_LOCKED', pos, null, null, st.balance);
      }
    }
  }

  // 2. Pending LIMIT / STOP orders
  const expMs = instCfg.limitExpiryMs || 40 * 60 * 1000;
  for (let i = st.pendingOrders.length - 1; i >= 0; i--) {
    const ord = st.pendingOrders[i];
    if (tsMs - ord.createdAt > expMs) {
      st.pendingOrders.splice(i, 1);
      await sendTelegram(`⌛ <b>${ord.orderType} MUDDATI TUGADI (40 daq)</b>\n• Narx: <code>${ord.entryPrice}</code> ga yetmadi`);
      continue;
    }
    const ot = ord.orderType || '';
    const trig = ot === 'BUY STOP'
      ? (Number.isFinite(ask) ? ask : high + halfSpread) >= ord.entryPrice
      : ot === 'SELL STOP'
        ? (Number.isFinite(bid) ? bid : low - halfSpread) <= ord.entryPrice
        : ord.side === 'BUY'
          ? (Number.isFinite(ask) ? ask : low + halfSpread) <= ord.entryPrice
          : (Number.isFinite(bid) ? bid : high - halfSpread) >= ord.entryPrice;

    if (trig) {
      st.pendingOrders.splice(i, 1);
      ord.fillPrice = ExecutionHelpers.computeEntryFillPrice(ot, ord.side, ord.entryPrice, ord.spread || spreadUsd, instCfg);
      ord.activatedAt = tsMs;
      st.dailyTradeCount += 1;
      await notifyLifecycle(advisor, 'ACTIVATED', ord, ord.fillPrice, null, st.balance);

      const slSameBar =
        (ord.side === 'BUY' && buyLow <= ord.slPrice) ||
        (ord.side === 'SELL' && sellHigh >= ord.slPrice);
      if (slSameBar) {
        st.activeOrders.unshift(ord);
        const res = ExecutionHelpers.computeExitPriceAndCosts({
          side: ord.side, orderType: ord.orderType, fillPrice: ord.fillPrice, targetExitPrice: ord.slPrice,
          sizeBtc: ord.sizeOz, holdMs: 0, closeReason: 'SL', instCfg
        });
        await finalizeOrder(st, advisor, 0, res.exitPrice, res.pnl, 'SL', tsMs);
      } else {
        st.activeOrders.unshift(ord);
      }
    }
  }
}

function isRiskBlocked(st, tsMs, macro) {
  ensureDailyBucket(st, tsMs);
  if (CONFIG.WEEKEND_BLOCK_TRADING !== false && isWeekendUtc(tsMs)) return 'Shanba–Yakshanba (Weekend): Savdo yopilgan';
  if (!CONFIG.BACKTEST_PARITY_MODE && macro && macro.macroGuardActive) return macro.guardReason;
  const limitUsd = (st.dailyStartBalance || st.balance) * (CONFIG.DAILY_LOSS_LIMIT_PCT / 100);
  if (st.dailyPnl <= -limitUsd) return 'Kunlik 2% zarar limiti to‘ldi';
  if (st.dailyHalted) return `${CONFIG.CONSEC_SL_HALT || 2} ta ketma-ket SL — kunlik savdo to‘xtatilgan`;
  if (st.dailyTradeCount >= (CONFIG.MAX_DAILY_TRADES || 6)) return 'Kunlik savdo limiti tugadi';
  if (tsMs < (st.slCooldownUntil || 0)) return 'SL cooldown faol';
  return null;
}

async function runOnce() {
  const st = loadState();
  const advisor = new AiAdvisor();
  if (BOT_TOKEN && CHAT_ID) {
    advisor.saveSettings({ telegramToken: BOT_TOKEN, telegramChatId: CHAT_ID });
  }

  const [c5, c15, c1h, c4h, q, fm, macro, crypto, fundamental] = await Promise.all([
    fetchBinanceCandles('5m', 400),
    fetchBinanceCandles('15m', 300),
    fetchBinanceCandles('1h', 260),
    fetchBinanceCandles('4h', 260),
    fetchBtcQuote(),
    fetchFuturesMetrics(),
    fetchMacroNews().catch(() => null),
    fetchCryptoNews().catch(() => null),
    fetchFundamentalData().catch(() => null)
  ]);

  if (!c5.length || !c15.length || !c1h.length) throw new Error('Candles yuklanmadi');
  c5[c5.length - 1].isFinal = false;
  c15[c15.length - 1].isFinal = false;
  c1h[c1h.length - 1].isFinal = false;
  if (c4h.length) c4h[c4h.length - 1].isFinal = false;

  const closedBars5 = c5.slice(0, -1);
  const latestClosed5 = closedBars5[closedBars5.length - 1];

  // Replay any closed 5m bars since last run so TP/BE/SL/Activation are never missed between cron ticks
  if (st.lastBarTime && (st.activeOrders.length || st.pendingOrders.length)) {
    const unseen = closedBars5.filter((b) => b.time > st.lastBarTime).slice(-24);
    for (const b of unseen) {
      await evaluateBarOrQuote(st, advisor, { high: b.high, low: b.low, close: b.close, tsMs: b.time * 1000 });
    }
  }
  // Also evaluate live current quote against remaining open/pending orders
  if (st.activeOrders.length || st.pendingOrders.length) {
    await evaluateBarOrQuote(st, advisor, {
      high: q.last, low: q.last, close: q.last, bid: q.bid, ask: q.ask, tsMs: Date.now()
    });
  }
  if (latestClosed5) st.lastBarTime = latestClosed5.time;

  const nowMs = Date.now();
  const blockReason = isRiskBlocked(st, nowMs, macro);
  if (blockReason) {
    saveState(st);
    console.log(`[CLOUD] BTC ${q.last} | Blok: ${blockReason} | Active: ${st.activeOrders.length} | Pending: ${st.pendingOrders.length} | Balans: $${st.balance}`);
    return;
  }

  const instCfg = CONFIG.INSTRUMENTS.BTCUSDT;
  const ind5m = Indicators.analyzeIndicators(c5, { supertrendMult: CONFIG.SUPERTREND_MULT_LTF || 2.6 });
  const ind15m = Indicators.analyzeIndicators(c15, { supertrendMult: CONFIG.SUPERTREND_MULT_LTF || 2.6 });
  const ind1h = Indicators.analyzeIndicators(c1h, { supertrendMult: CONFIG.SUPERTREND_MULT_HTF || 2.8 });
  const ind4h = c4h.length ? Indicators.analyzeIndicators(c4h, { supertrendMult: CONFIG.SUPERTREND_MULT_HTF || 2.8 }) : null;
  const closed5 = ind5m.closedCandle || latestClosed5;
  const currentPrice = CONFIG.BACKTEST_PARITY_MODE ? closed5.close : (q.last || closed5.close);
  const spread = CONFIG.BACKTEST_PARITY_MODE
    ? currentPrice * (instCfg.spreadPct || 0.00002)
    : Math.max(0, (q.ask || currentPrice) - (q.bid || currentPrice));
  const halfSpread = spread * 0.5;
  const cluster = ClusterAnalysis.analyzeClusters(c5, c15, currentPrice, ind5m.atr);

  const { activeSignal, bestCandidate } = Signals.generateSignal({
    instrument: 'BTCUSDT',
    currentPrice,
    bid: CONFIG.BACKTEST_PARITY_MODE ? currentPrice - halfSpread : (q.bid || currentPrice - halfSpread),
    ask: CONFIG.BACKTEST_PARITY_MODE ? currentPrice + halfSpread : (q.ask || currentPrice + halfSpread),
    spread,
    cluster, candles5m: c5, candles15m: c15, candles1h: c1h, candles4h: c4h,
    ind5m, ind15m, ind1h, ind4h,
    smc5m: SMC.analyzeSMC(c5, ind5m.atr, 32),
    smc15m: SMC.analyzeSMC(c15, ind15m.atr, 32),
    smc1h: SMC.analyzeSMC(c1h, ind1h.atr, 24),
    smc4h: ind4h ? SMC.analyzeSMC(c4h, ind4h.atr, 24) : null,
    futuresMetrics: fm, macroNews: macro, cryptoNews: crypto, fundamental
  });

  if (activeSignal && !st.sentSignalIds.includes(activeSignal.id)) {
    const unprot = st.activeOrders.filter((o) => !o.beMoved).length;
    const sameZone = [...st.pendingOrders, ...st.activeOrders].some(
      (o) => o.side === activeSignal.side && Math.abs(o.entryPrice - activeSignal.entryPrice) <= (ind5m.atr || 120) * (CONFIG.ZONE_DEDUP_ATR_MULT || 0.9)
    );
    const safetyOk = !(st.consecutiveLosses >= (CONFIG.CONSEC_SL_SAFETY || 2) && activeSignal.score < (CONFIG.SAFETY_MIN_SCORE || 80));
    const concOk =
      st.pendingOrders.length < (CONFIG.MAX_PENDING_ORDERS || 1) &&
      unprot < (CONFIG.MAX_UNPROTECTED_TRADES || 2) &&
      (st.pendingOrders.length + st.activeOrders.length) < (CONFIG.MAX_OPEN_TRADES || 5) &&
      !sameZone &&
      safetyOk;

    if (concOk) {
      st.sentSignalIds.push(activeSignal.id);
      if (st.sentSignalIds.length > 200) st.sentSignalIds = st.sentSignalIds.slice(-200);

      const { sizeBtc } = ExecutionHelpers.computePositionSize({
        balance: st.balance,
        entryPrice: activeSignal.entryPrice,
        slPrice: activeSignal.slPrice,
        spread,
        orderType: activeSignal.orderType,
        riskPct: RISK_PCT,
        consecLosses: st.consecutiveLosses || 0,
        tsMs: nowMs,
        instCfg,
        maxLeverage: CONFIG.MAX_LEVERAGE
      });
      const isMkt = String(activeSignal.orderType || '').includes('MARKET');
      const isLimit = String(activeSignal.orderType || '').includes('LIMIT');
      const orderObj = {
        id: `BTC_CLOUD_${nowMs}`,
        instrument: 'BTCUSDT',
        setupType: activeSignal.setupType,
        signalId: activeSignal.id,
        side: activeSignal.side,
        orderType: activeSignal.orderType,
        feePct: isLimit ? CONFIG.MAKER_FEE_PCT : CONFIG.TAKER_FEE_PCT,
        entryPrice: activeSignal.entryPrice,
        slPrice: activeSignal.slPrice,
        initialSlPrice: activeSignal.slPrice,
        tpPrice: activeSignal.tpPrice,
        tp1Price: activeSignal.tpPrice,
        tp2Price: activeSignal.tpPrice,
        tp3Price: activeSignal.tpPrice,
        rr: activeSignal.rr,
        adaptiveBeTriggerR: activeSignal.adaptiveBeTriggerR || CONFIG.BE_TRIGGER_R,
        initialRisk: Math.max(10, Math.abs(activeSignal.entryPrice - activeSignal.slPrice)),
        atr: ind5m.atr,
        spread: round2(spread),
        sizeOz: sizeBtc,
        remainingOz: sizeBtc,
        beMoved: false,
        contextSnapshot: activeSignal.contextSnapshot,
        createdAt: nowMs
      };
      if (isMkt) {
        orderObj.fillPrice = ExecutionHelpers.computeEntryFillPrice(activeSignal.orderType, activeSignal.side, currentPrice, spread, instCfg);
        orderObj.entryPrice = orderObj.fillPrice;
        orderObj.activatedAt = nowMs;
        st.activeOrders.unshift(orderObj);
        st.dailyTradeCount += 1;
      } else {
        st.pendingOrders.unshift(orderObj);
      }

      await sendTelegram(advisor.formatTelegramSignal(activeSignal));
      console.log(`[CLOUD SIGNAL] Yuborildi: ${activeSignal.orderType} @ ${orderObj.entryPrice} | RR 1:${activeSignal.rr} | Size ${sizeBtc} BTC`);
    }
  } else {
    const cand = bestCandidate ? `${bestCandidate.side} ${bestCandidate.score}/100 (${(bestCandidate.failedGates || []).slice(0, 2).join('; ')})` : 'WAIT';
    console.log(`[CLOUD] BTC ${q.last} | Active: ${st.activeOrders.length} | Pending: ${st.pendingOrders.length} | Balans: $${st.balance} | ${cand}`);
  }

  saveState(st);
}

runOnce().catch((e) => {
  console.error('[CLOUD ERR]', e);
  process.exit(1);
});
