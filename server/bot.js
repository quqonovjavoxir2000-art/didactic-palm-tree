'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

for (const envPath of [path.join(__dirname, '..', '.env'), path.join(__dirname, '.env')]) {
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        const key = trimmed.slice(0, eq).trim();
        const val = trimmed.slice(eq + 1).trim();
        if (!process.env[key]) process.env[key] = val;
      }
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
const HTTP_PORT = Number(process.env.PORT || 8088);
const RISK_PCT = Math.min(2.0, Math.max(0.1, Number(process.env.RISK_PCT || CONFIG.DEFAULT_RISK_PCT)));
const STATE_FILE = path.join(__dirname, 'state.json');

const state = loadState();
const aiAdvisor = new AiAdvisor();
let lastQuote = null;
let lastFuturesMetrics = null;
let lastMacroNews = null;
let lastCryptoNews = null;
let lastFundamental = null;
let lastNewsFetchAt = 0;
let feedConnected = false;
let orderSeq = 0;

function utcDayKey() { return new Date().toISOString().slice(0, 10); }
function round2(v) { return Math.round(v * 100) / 100; }
function isWeekendUtc(ms = Date.now()) { const d = new Date(ms).getUTCDay(); return d === 0 || d === 6; }

function loadState() {
  const initBal = Number(process.env.INITIAL_BALANCE || CONFIG.INITIAL_BALANCE);
  try {
    if (fs.existsSync(STATE_FILE)) {
      return {
        balance: initBal, dailyDay: utcDayKey(), dailyStartBalance: initBal, dailyPnl: 0,
        dailyTradeCount: 0, consecutiveLosses: 0, dailyHalted: false, slCooldownUntil: 0,
        pendingOrders: [], activeOrders: [], history: [], sentSignalIds: [], sentSetupKeys: [],
        ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
      };
    }
  } catch (_) {}
  return {
    balance: initBal, dailyDay: utcDayKey(), dailyStartBalance: initBal, dailyPnl: 0,
    dailyTradeCount: 0, consecutiveLosses: 0, dailyHalted: false, slCooldownUntil: 0,
    pendingOrders: [], activeOrders: [], history: [], sentSignalIds: [], sentSetupKeys: []
  };
}

function saveState() {
  try { fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2)); } catch (_) {}
}

function ensureDailyBucket() {
  const today = utcDayKey();
  if (state.dailyDay !== today) {
    state.dailyDay = today; state.dailyStartBalance = state.balance; state.dailyPnl = 0;
    state.dailyTradeCount = 0; state.dailyHalted = false; state.consecutiveLosses = 0; saveState();
  }
}

function getUztTime(ms = Date.now()) {
  return new Date(ms).toLocaleString('uz-UZ', { timeZone: 'Asia/Tashkent', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

async function sendTelegram(text, targetChat = CHAT_ID) {
  if (!BOT_TOKEN || !targetChat) return;
  try {
    await fetch(`https://api.telegram.org/bot${encodeURIComponent(BOT_TOKEN)}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: targetChat, text, parse_mode: 'HTML' })
    });
  } catch (_) {}
}

function isServerRiskBlocked() {
  ensureDailyBucket();
  if (CONFIG.WEEKEND_BLOCK_TRADING !== false && isWeekendUtc()) return 'Shanba–Yakshanba (Weekend): Savdo yopilgan';
  if (!CONFIG.BACKTEST_PARITY_MODE && lastMacroNews && lastMacroNews.macroGuardActive) return lastMacroNews.guardReason;
  const limitUsd = (state.dailyStartBalance || state.balance) * (CONFIG.DAILY_LOSS_LIMIT_PCT / 100);
  if (state.dailyPnl <= -limitUsd) return 'Kunlik 2% zarar limiti to‘ldi';
  if (state.dailyHalted) return `${CONFIG.CONSEC_SL_HALT || 2} ta ketma-ket SL — kunlik savdo to‘xtatilgan`;
  if (state.dailyTradeCount >= (CONFIG.MAX_DAILY_TRADES || 6)) return 'Kunlik savdo limiti tugadi';
  if (Date.now() < (state.slCooldownUntil || 0)) return 'SL cooldown faol';
  return null;
}

async function closeOrder(idx, exitPrice, netPnl, reason) {
  const [pos] = state.activeOrders.splice(idx, 1);
  state.balance = round2(state.balance + netPnl);
  state.dailyPnl = round2(state.dailyPnl + netPnl);
  if (netPnl < 0) {
    state.consecutiveLosses = (state.consecutiveLosses || 0) + 1;
    if (reason === 'SL') {
      const isMultiSl = state.consecutiveLosses >= (CONFIG.CONSEC_SL_SAFETY || 2);
      state.slCooldownUntil = Date.now() + (isMultiSl ? (CONFIG.SL2_COOLDOWN_MS || 2 * 60 * 60 * 1000) : CONFIG.SL_COOLDOWN_MS);
      if (state.consecutiveLosses >= (CONFIG.CONSEC_SL_HALT || 2)) state.dailyHalted = true;
    }
  } else if (netPnl >= 0) {
    state.consecutiveLosses = 0;
  }
  const limitUsd = (state.dailyStartBalance || state.balance) * (CONFIG.DAILY_LOSS_LIMIT_PCT / 100);
  if (state.dailyPnl <= -limitUsd) state.dailyHalted = true;
  const closed = { ...pos, exitPrice: round2(exitPrice), closeReason: reason, pnl: round2(netPnl), closedAt: Date.now() };
  state.history.unshift(closed);
  if (state.history.length > 200) state.history = state.history.slice(0, 200);
  saveState();
  await aiAdvisor.notifyOrderLifecycle(reason, closed, exitPrice, closed.pnl);
}

async function processLiveQuote(quote) {
  ensureDailyBucket();
  const buyPrice = quote.ask || quote.last;
  const sellPrice = quote.bid || quote.last;
  const instCfg = CONFIG.INSTRUMENTS.BTCUSDT;
  const nowMs = Date.now();
  let changed = false;

  for (let i = state.activeOrders.length - 1; i >= 0; i--) {
    const pos = state.activeOrders[i];
    const mark = pos.side === 'BUY' ? sellPrice : buyPrice;
    const remBtc = pos.remainingOz !== undefined ? pos.remainingOz : pos.sizeOz;
    const tpTarget = pos.tpPrice;
    const beTrig = Math.max(CONFIG.BE_TRIGGER_R || 0.78, pos.adaptiveBeTriggerR || CONFIG.BE_TRIGGER_R || 0.78);
    const beLock = CONFIG.BE_LOCK_R || 0.25;
    const holdMs = Math.max(0, nowMs - (pos.activatedAt || pos.createdAt || nowMs));

    if (pos.side === 'BUY') {
      if (mark <= pos.slPrice) {
        const reason = pos.beMoved ? 'BE' : 'SL';
        const res = ExecutionHelpers.computeExitPriceAndCosts({
          side: 'BUY', orderType: pos.orderType, fillPrice: pos.fillPrice, targetExitPrice: pos.slPrice,
          sizeBtc: remBtc, holdMs, closeReason: reason, instCfg
        });
        await closeOrder(i, res.exitPrice, res.pnl, reason);
        changed = true; continue;
      }
      if (mark >= tpTarget) {
        const res = ExecutionHelpers.computeExitPriceAndCosts({
          side: 'BUY', orderType: pos.orderType, fillPrice: pos.fillPrice, targetExitPrice: tpTarget,
          sizeBtc: remBtc, holdMs, closeReason: 'TP', instCfg
        });
        await closeOrder(i, res.exitPrice, res.pnl, 'TP');
        changed = true; continue;
      }
      if (CONFIG.BE_ENABLED && !pos.beMoved && mark >= pos.fillPrice + pos.initialRisk * beTrig) {
        pos.slPrice = round2(pos.fillPrice + pos.initialRisk * beLock);
        pos.beMoved = true; changed = true;
        await aiAdvisor.notifyOrderLifecycle('BE_LOCKED', pos);
      }
    } else {
      if (mark >= pos.slPrice) {
        const reason = pos.beMoved ? 'BE' : 'SL';
        const res = ExecutionHelpers.computeExitPriceAndCosts({
          side: 'SELL', orderType: pos.orderType, fillPrice: pos.fillPrice, targetExitPrice: pos.slPrice,
          sizeBtc: remBtc, holdMs, closeReason: reason, instCfg
        });
        await closeOrder(i, res.exitPrice, res.pnl, reason);
        changed = true; continue;
      }
      if (mark <= tpTarget) {
        const res = ExecutionHelpers.computeExitPriceAndCosts({
          side: 'SELL', orderType: pos.orderType, fillPrice: pos.fillPrice, targetExitPrice: tpTarget,
          sizeBtc: remBtc, holdMs, closeReason: 'TP', instCfg
        });
        await closeOrder(i, res.exitPrice, res.pnl, 'TP');
        changed = true; continue;
      }
      if (CONFIG.BE_ENABLED && !pos.beMoved && mark <= pos.fillPrice - pos.initialRisk * beTrig) {
        pos.slPrice = round2(pos.fillPrice - pos.initialRisk * beLock);
        pos.beMoved = true; changed = true;
        await aiAdvisor.notifyOrderLifecycle('BE_LOCKED', pos);
      }
    }
  }

  const expMs = instCfg.limitExpiryMs || 40 * 60 * 1000;
  for (let i = state.pendingOrders.length - 1; i >= 0; i--) {
    const ord = state.pendingOrders[i];
    if (nowMs - ord.createdAt > expMs) {
      state.pendingOrders.splice(i, 1); changed = true;
      await sendTelegram(`⌛ <b>${ord.orderType} MUDDATI TUGADI (40 daq)</b>\n• Narx: <code>${ord.entryPrice}</code> ga yetmadi`);
      continue;
    }
    const ot = ord.orderType || '';
    const trig = ot === 'BUY STOP' ? buyPrice >= ord.entryPrice : ot === 'SELL STOP' ? sellPrice <= ord.entryPrice : ord.side === 'BUY' ? buyPrice <= ord.entryPrice : sellPrice >= ord.entryPrice;
    if (trig) {
      state.pendingOrders.splice(i, 1);
      ord.fillPrice = ExecutionHelpers.computeEntryFillPrice(ot, ord.side, ord.entryPrice, ord.spread || 0, instCfg);
      ord.activatedAt = nowMs;
      state.activeOrders.unshift(ord); state.dailyTradeCount += 1; changed = true;
      await sendTelegram(`🔵 <b>${ord.orderType} FAOLLASHDI (24/7 Cloud)</b>\n• Kirish: <code>${ord.fillPrice}</code>\n• SL: <code>${ord.slPrice}</code> | TP: <code>${ord.tpPrice}</code>`);
    }
  }
  if (changed) saveState();
}

async function refreshNewsCacheIfNeeded() {
  if (Date.now() - lastNewsFetchAt < 180000 && lastFundamental) return;
  const [m, c, f] = await Promise.allSettled([fetchMacroNews(), fetchCryptoNews(), fetchFundamentalData()]);
  if (m.status === 'fulfilled') lastMacroNews = m.value;
  if (c.status === 'fulfilled') lastCryptoNews = c.value;
  if (f.status === 'fulfilled') lastFundamental = f.value;
  lastNewsFetchAt = Date.now();
}

async function refreshCandlesAndEvaluate() {
  try {
    ensureDailyBucket();
    if (!feedConnected) return;
    await refreshNewsCacheIfNeeded();

    const [c5, c15, c1h, c4h, fm] = await Promise.all([
      fetchBinanceCandles('5m', 400),
      fetchBinanceCandles('15m', 300),
      fetchBinanceCandles('1h', 260),
      fetchBinanceCandles('4h', 260),
      fetchFuturesMetrics()
    ]);
    if (!c5.length || !c15.length || !c1h.length || !c4h.length) return;
    c5[c5.length - 1].isFinal = false; c15[c15.length - 1].isFinal = false;
    c1h[c1h.length - 1].isFinal = false; c4h[c4h.length - 1].isFinal = false;
    lastFuturesMetrics = fm;

    const instCfg = CONFIG.INSTRUMENTS.BTCUSDT;
    const ind5m = Indicators.analyzeIndicators(c5, { supertrendMult: CONFIG.SUPERTREND_MULT_LTF || 2.6 });
    const ind15m = Indicators.analyzeIndicators(c15, { supertrendMult: CONFIG.SUPERTREND_MULT_LTF || 2.6 });
    const ind1h = Indicators.analyzeIndicators(c1h, { supertrendMult: CONFIG.SUPERTREND_MULT_HTF || 2.8 });
    const ind4h = Indicators.analyzeIndicators(c4h, { supertrendMult: CONFIG.SUPERTREND_MULT_HTF || 2.8 });
    const closed5 = ind5m.closedCandle || c5[c5.length - 1];
    const q = lastQuote;
    const currentPrice = CONFIG.BACKTEST_PARITY_MODE ? closed5.close : (q ? q.last : closed5.close);
    const spread = CONFIG.BACKTEST_PARITY_MODE
      ? currentPrice * (instCfg.spreadPct || 0.00002)
      : (q ? Math.max(0, q.ask - q.bid) : currentPrice * (instCfg.spreadPct || 0.00002));
    const halfSpread = spread * 0.5;
    const cluster = ClusterAnalysis.analyzeClusters(c5, c15, currentPrice, ind5m.atr);

    const { activeSignal } = Signals.generateSignal({
      instrument: 'BTCUSDT',
      currentPrice,
      bid: CONFIG.BACKTEST_PARITY_MODE ? currentPrice - halfSpread : (q ? q.bid : currentPrice - halfSpread),
      ask: CONFIG.BACKTEST_PARITY_MODE ? currentPrice + halfSpread : (q ? q.ask : currentPrice + halfSpread),
      spread,
      cluster, candles5m: c5, candles15m: c15, candles1h: c1h, candles4h: c4h,
      ind5m, ind15m, ind1h, ind4h,
      smc5m: SMC.analyzeSMC(c5, ind5m.atr, 32),
      smc15m: SMC.analyzeSMC(c15, ind15m.atr, 32),
      smc1h: SMC.analyzeSMC(c1h, ind1h.atr, 24),
      smc4h: SMC.analyzeSMC(c4h, ind4h.atr, 24),
      futuresMetrics: lastFuturesMetrics,
      macroNews: lastMacroNews,
      cryptoNews: lastCryptoNews,
      fundamental: lastFundamental
    });

    if (activeSignal && !isServerRiskBlocked() && !state.sentSignalIds.includes(activeSignal.id)) {
      const unprot = state.activeOrders.filter((o) => !o.beMoved).length;
      const sameZone = [...state.pendingOrders, ...state.activeOrders].some(
        (o) => o.side === activeSignal.side && Math.abs(o.entryPrice - activeSignal.entryPrice) <= (ind5m.atr || 120) * (CONFIG.ZONE_DEDUP_ATR_MULT || 0.9)
      );
      if (state.pendingOrders.length >= (CONFIG.MAX_PENDING_ORDERS || 1) || unprot >= (CONFIG.MAX_UNPROTECTED_TRADES || 2) || (state.pendingOrders.length + state.activeOrders.length) >= (CONFIG.MAX_OPEN_TRADES || 5) || sameZone) return;
      if (state.consecutiveLosses >= (CONFIG.CONSEC_SL_SAFETY || 2) && activeSignal.score < (CONFIG.SAFETY_MIN_SCORE || 80)) return;

      state.sentSignalIds.push(activeSignal.id);
      if (state.sentSignalIds.length > 200) state.sentSignalIds = state.sentSignalIds.slice(-200);

      const isLimit = String(activeSignal.orderType || '').includes('LIMIT');
      const feePct = isLimit ? CONFIG.MAKER_FEE_PCT : CONFIG.TAKER_FEE_PCT;
      const riskDist = Math.max(10, Math.abs(activeSignal.entryPrice - activeSignal.slPrice));
      const { sizeBtc } = ExecutionHelpers.computePositionSize({
        balance: state.balance,
        entryPrice: activeSignal.entryPrice,
        slPrice: activeSignal.slPrice,
        spread,
        orderType: activeSignal.orderType,
        riskPct: RISK_PCT,
        consecLosses: state.consecutiveLosses || 0,
        tsMs: Date.now(),
        instCfg,
        maxLeverage: CONFIG.MAX_LEVERAGE
      });
      const sizeOz = sizeBtc;
      const isMkt = String(activeSignal.orderType || '').includes('MARKET');
      const nowMs = Date.now();

      const orderObj = {
        id: `BTC_CLOUD_${nowMs}_${++orderSeq}`, instrument: 'BTCUSDT', setupType: activeSignal.setupType,
        signalId: activeSignal.id, setupKey: activeSignal.setupKey, side: activeSignal.side, orderType: activeSignal.orderType,
        feePct, entryPrice: activeSignal.entryPrice, slPrice: activeSignal.slPrice, initialSlPrice: activeSignal.slPrice,
        tpPrice: activeSignal.tpPrice, tp1Price: activeSignal.tpPrice, tp2Price: activeSignal.tpPrice, tp3Price: activeSignal.tpPrice,
        rr: activeSignal.rr, adaptiveBeTriggerR: activeSignal.adaptiveBeTriggerR || CONFIG.BE_TRIGGER_R,
        initialRisk: riskDist, atr: ind5m.atr, spread: round2(spread), sizeOz, remainingOz: sizeOz, partialRealizedPnl: 0,
        beMoved: false, contextSnapshot: activeSignal.contextSnapshot, createdAt: nowMs
      };
      if (isMkt) {
        orderObj.fillPrice = ExecutionHelpers.computeEntryFillPrice(activeSignal.orderType, activeSignal.side, currentPrice, spread, instCfg);
        orderObj.entryPrice = orderObj.fillPrice;
        orderObj.activatedAt = nowMs;
        state.activeOrders.unshift(orderObj);
        state.dailyTradeCount += 1;
      } else {
        state.pendingOrders.unshift(orderObj);
      }
      saveState();
      await sendTelegram(aiAdvisor.formatTelegramSignal(activeSignal));
      console.log(`[SIGNAL SENT] ${activeSignal.orderType} @ ${activeSignal.entryPrice} | RR 1:${activeSignal.rr} | Score ${activeSignal.score}%`);
    }
  } catch (err) {
    console.error('[BTC EVAL ERR]', err.message);
  }
}

function startHttpServer() {
  if (!HTTP_PORT) return;
  const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, `http://localhost:${HTTP_PORT}`);
    const p = parsedUrl.pathname;
    const sendJson = (obj, code = 200) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify(obj));
    };
    try {
      if (p === '/api/btc/candles' || p === '/api/forex/candles') {
        const iv = parsedUrl.searchParams.get('interval') || '5m';
        const lim = Math.min(55000, Math.max(10, Number(parsedUrl.searchParams.get('limit') || 1000)));
        return sendJson(await fetchBinanceCandles(iv, lim));
      }
      if (p === '/api/btc/quote' || p === '/api/forex/quote') return sendJson(await fetchBtcQuote());
      if (p === '/api/btc/futures-metrics') return sendJson(await fetchFuturesMetrics());
      if (p === '/api/news/macro') return sendJson(await fetchMacroNews());
      if (p === '/api/news/crypto') return sendJson(await fetchCryptoNews());
      if (p === '/api/news/fundamental') return sendJson(await fetchFundamentalData());
      if (p === '/api/status') return sendJson({ ok: true, connected: feedConnected, weekendBlocked: isWeekendUtc(), active: state.activeOrders.length, pending: state.pendingOrders.length, balance: state.balance });
    } catch (err) {
      return sendJson({ error: err.message }, 502);
    }

    const rel = p === '/' ? '/index.html' : p;
    const filePath = path.join(rootDir, rel);
    if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404); res.end('Not found'); return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  server.listen(HTTP_PORT, () => {
    console.log(`[HTTP] BTC/USDT Binance Futures Prop AI Terminal: http://0.0.0.0:${HTTP_PORT}/`);
  });
}

async function main() {
  if (BOT_TOKEN) aiAdvisor.saveSettings({ telegramToken: BOT_TOKEN, telegramChatId: CHAT_ID });
  console.log(`[BOT] BTC/USDT AI Prop Cloud Server boshlandi (${getUztTime()} UZT)`);
  startHttpServer();
  try {
    lastQuote = await fetchBtcQuote();
    feedConnected = true;
    console.log(`[QUOTE] BTC/USDT: ${lastQuote.last}`);
  } catch (err) {
    feedConnected = false;
    console.error('[QUOTE INIT ERR]', err.message);
  }
  await refreshCandlesAndEvaluate();
  setInterval(async () => {
    try { lastQuote = await fetchBtcQuote(); await processLiveQuote(lastQuote); feedConnected = true; }
    catch (_) { feedConnected = false; }
  }, 3000);
  setInterval(refreshCandlesAndEvaluate, 15000);
}

main();
