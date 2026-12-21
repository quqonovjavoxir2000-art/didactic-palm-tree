(function (global) {
  'use strict';

  const XauApp = (global.XauApp = global.XauApp || {});
  if (!XauApp.CONFIG && typeof require === 'function') {
    require('./config.js');
  }
  if (!XauApp.ClusterAnalysis && typeof require === 'function') {
    require('./cluster.js');
  }
  if (!XauApp.ExecutionHelpers && typeof require === 'function') {
    require('./trading.js');
  }
  const { CONFIG, Indicators, SMC, Signals, ClusterAnalysis, ExecutionHelpers } = XauApp;

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  /**
   * 100% BTC/USDT Binance Futures Zero-Lookahead Backtest Engine.
   * - Closed-candle alignment across 4H, 1H, 15M, 5M.
   * - Models Maker (0.02% LIMIT) vs Taker (0.05% MARKET/STOP) commission, Slippage, & Funding.
   * - Models Weekend (Sat/Sun) 50% Risk reduction + all 6 Order Types.
   */
  class BacktestEngine {
    constructor(feed) {
      this.feed = feed;
    }

    async fetchExtendedHistory(bars5m = 52000) {
      const [candles4h, candles1h, candles15m, candles5m] = await Promise.all([
        this.feed.loadCandles('4h', 1200),
        this.feed.loadCandles('1h', 4500),
        this.feed.loadCandles('15m', 18000),
        this.feed.loadCandles('5m', Math.max(5000, bars5m))
      ]);
      return { candles5m, candles15m, candles1h, candles4h, instrument: 'BTCUSDT' };
    }

    findIndexAtOrBefore(series, time) {
      let lo = 0;
      let hi = series.length - 1;
      let ans = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (series[mid].time <= time) {
          ans = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return ans;
    }

    sliceIndicatorState(fullCandles, precomp, endIdx) {
      if (endIdx < 20 || !fullCandles.length) return null;
      const endTime = fullCandles[endIdx].time;
      const getVal = (s) => {
        const idx = this.findIndexAtOrBefore(s, endTime);
        return idx >= 0 ? s[idx].value : null;
      };

      const ema20 = getVal(precomp.ema20Series);
      const ema50Idx = this.findIndexAtOrBefore(precomp.ema50Series, endTime);
      const ema50 = ema50Idx >= 0 ? precomp.ema50Series[ema50Idx].value : null;
      const ema50Prev = ema50Idx >= 3 ? precomp.ema50Series[ema50Idx - 3].value : ema50;
      const ema50Slope = ema50 !== null && ema50Prev !== null ? ema50 - ema50Prev : 0;
      const ema200 = getVal(precomp.ema200Series);
      const rsi = getVal(precomp.rsiSeries);
      const stochLatest = this.findIndexAtOrBefore(precomp.stochRsiSeries, endTime);
      const stochRsi = stochLatest >= 0 ? precomp.stochRsiSeries[stochLatest].value : null;
      const stochRsiD = stochLatest >= 0 ? precomp.stochRsiSeries[stochLatest].d : null;
      const vwap = getVal(precomp.vwapSeries);
      const atr = getVal(precomp.atrSeries) || 50;
      const adxIdx = this.findIndexAtOrBefore(precomp.adxSeries, endTime);
      const adxObj = adxIdx >= 0 ? precomp.adxSeries[adxIdx] : null;
      const stIdx = precomp.supertrendSeries ? this.findIndexAtOrBefore(precomp.supertrendSeries, endTime) : -1;
      const stObj = stIdx >= 0 ? precomp.supertrendSeries[stIdx] : null;

      let volSum = 0;
      const fpStart = Math.max(0, endIdx - 20);
      const fpCount = endIdx - fpStart;
      for (let k = fpStart; k < endIdx; k++) volSum += fullCandles[k].volume || 0;
      const avgVolume = fpCount > 0 ? volSum / fpCount : 0;
      const lastBar = fullCandles[endIdx];
      const lastVolume = lastBar.volume || 0;
      const rvol = avgVolume > 0 ? lastVolume / avgVolume : 0;
      const deltaPct = Number.isFinite(lastBar.deltaPct) ? lastBar.deltaPct : 0;
      const delta = Number.isFinite(lastBar.delta) ? lastBar.delta : 0;
      const footprint = { avgVolume, lastVolume, rvol, delta, deltaPct, cvd3: delta, isTickExact: Boolean(lastBar.isTickExact) };

      const closedCandle = fullCandles[endIdx];
      let trend = 'NEUTRAL';
      if (closedCandle && ema50 !== null && ema200 !== null) {
        if (ema50 > ema200 && closedCandle.close > ema50 && ema50Slope >= 0) trend = 'BULLISH';
        else if (ema50 < ema200 && closedCandle.close < ema50 && ema50Slope <= 0) trend = 'BEARISH';
        else if (ema50 > ema200 && closedCandle.close > ema200 && ema50Slope > 0) trend = 'BULLISH';
        else if (ema50 < ema200 && closedCandle.close < ema200 && ema50Slope < 0) trend = 'BEARISH';
      }

      return {
        closedCandle,
        ema20,
        ema50,
        ema50Slope,
        ema200,
        ema50Above200: ema50 !== null && ema200 !== null ? ema50 > ema200 : null,
        rsi,
        stochRsi,
        stochRsiD,
        vwap,
        adx: adxObj ? adxObj.value : null,
        plusDi: adxObj ? adxObj.pdi : null,
        minusDi: adxObj ? adxObj.mdi : null,
        atr,
        supertrendDir: stObj ? stObj.dir : 0,
        supertrendStop: stObj ? stObj.stopLine : null,
        footprint,
        trend
      };
    }

    precomputeAll(candles5m, candles15m, candles1h, candles4h) {
      return {
        pre5: Indicators.analyzeIndicators(candles5m, { supertrendMult: CONFIG.SUPERTREND_MULT_LTF || 2.6 }),
        pre15: Indicators.analyzeIndicators(candles15m, { supertrendMult: CONFIG.SUPERTREND_MULT_LTF || 2.6 }),
        pre1h: Indicators.analyzeIndicators(candles1h, { supertrendMult: CONFIG.SUPERTREND_MULT_HTF || 2.8 }),
        pre4h: candles4h && candles4h.length ? Indicators.analyzeIndicators(candles4h, { supertrendMult: CONFIG.SUPERTREND_MULT_HTF || 2.8 }) : null
      };
    }

    classifySlReason(trade) {
      const ctx = trade.contextSnapshot || {};
      const barsHeld = (trade.closedBarIdx || 0) - (trade.activatedBarIdx || 0);
      if (ctx.trend4h === 'NEUTRAL' || (trade.side === 'BUY' && ctx.trend4h === 'BEARISH') || (trade.side === 'SELL' && ctx.trend4h === 'BULLISH')) {
        if (!ctx.supertrendAligned) return 'HTF trendga qarshi / noaniq';
      }
      if (barsHeld <= 2) return 'Juda erta entry (darhol SL)';
      if (Number.isFinite(ctx.adx15) && ctx.adx15 < (CONFIG.MIN_ADX_15M || 19)) return `15M Flet / ADX < ${CONFIG.MIN_ADX_15M || 19}`;
      if (Number.isFinite(ctx.atr1hPct) && ctx.atr1hPct < (CONFIG.MIN_ATR_1H_PCT || 0.42)) return '1H Past volatillik (Chop)';
      if (Number.isFinite(ctx.rvol) && ctx.rvol < (CONFIG.MIN_RVOL_MANDATORY || 0.72)) return 'Kuchsiz RVOL';
      if (Number.isFinite(trade.mfeR) && trade.mfeR >= 0.65) return `BE ga yetmasdan qaytish (MFE ${trade.mfeR.toFixed(2)}R)`;
      if (ctx.obFvg === 'None') return 'Order Block / FVG xato';
      if (barsHeld <= 5) return 'Stop Loss yaqin / Impuls qaytishi';
      return 'Bozor strukturasi almashuvi';
    }

    computeCosts(instCfg, fillPrice, exitPrice, sizeBtc, holdMs, entryOrderType = 'BUY MARKET', exitIsLimit = false) {
      const isEntryLimit = String(entryOrderType).toUpperCase().includes('LIMIT');
      const entryFeePct = isEntryLimit ? (instCfg.makerFeePct || 0.0002) : (instCfg.takerFeePct || 0.0005);
      const exitFeePct = exitIsLimit ? (instCfg.makerFeePct || 0.0002) : (instCfg.takerFeePct || 0.0005);
      const comm = fillPrice * sizeBtc * entryFeePct + exitPrice * sizeBtc * exitFeePct;
      const fundingRateDaily = instCfg.fundingDailyPct || 0.0003;
      const daysHeld = Math.max(0, holdMs) / 86400000;
      const funding = fillPrice * sizeBtc * fundingRateDaily * daysHeld;
      return comm + funding;
    }

    summarizeTrades(trades, initialBalance, finalBalance, maxDrawdownPct, equityCurve, periodStart, periodEnd, barsTested, activeDaysCount) {
      const totalTrades = trades.length;
      const wins = trades.filter((t) => t.pnl > 0);
      const losses = trades.filter((t) => t.pnl < 0);
      const slTrades = trades.filter((t) => t.closeReason === 'SL');
      const beTrades = trades.filter((t) => t.closeReason === 'BE');
      const tpTrades = trades.filter((t) => t.closeReason === 'TP' || t.closeReason === 'TP2+TRAIL');

      const buyTrades = trades.filter((t) => t.side === 'BUY');
      const sellTrades = trades.filter((t) => t.side === 'SELL');
      const buyWins = buyTrades.filter((t) => t.pnl > 0);
      const sellWins = sellTrades.filter((t) => t.pnl > 0);
      const buyNetPnl = round2(buyTrades.reduce((s, t) => s + t.pnl, 0));
      const sellNetPnl = round2(sellTrades.reduce((s, t) => s + t.pnl, 0));

      const grossProfit = wins.reduce((s, t) => s + t.pnl, 0);
      const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
      const netPnl = round2(finalBalance - initialBalance);
      const returnPct = (netPnl / initialBalance) * 100;
      const winRate = totalTrades > 0 ? (wins.length / totalTrades) * 100 : 0;
      const tpPct = totalTrades > 0 ? (tpTrades.length / totalTrades) * 100 : 0;
      const slPct = totalTrades > 0 ? (slTrades.length / totalTrades) * 100 : 0;
      const bePct = totalTrades > 0 ? (beTrades.length / totalTrades) * 100 : 0;
      const buyWinRate = buyTrades.length > 0 ? (buyWins.length / buyTrades.length) * 100 : 0;
      const sellWinRate = sellTrades.length > 0 ? (sellWins.length / sellTrades.length) * 100 : 0;
      const avgWin = wins.length > 0 ? grossProfit / wins.length : 0;
      const avgLoss = losses.length > 0 ? grossLoss / losses.length : 0;
      const expectancy = totalTrades > 0 ? netPnl / totalTrades : 0;
      const avgRR = trades.length > 0 ? trades.reduce((s, t) => s + (t.rr || 2), 0) / trades.length : 0;
      const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0;
      const avgDailyTrades = activeDaysCount > 0 ? totalTrades / activeDaysCount : 0;

      let maxConsecLosses = 0, maxConsecWins = 0, curL = 0, curW = 0;
      for (const t of trades) {
        if (t.pnl < 0) { curL++; curW = 0; if (curL > maxConsecLosses) maxConsecLosses = curL; }
        else if (t.pnl > 0) { curW++; curL = 0; if (curW > maxConsecWins) maxConsecWins = curW; }
      }

      const setupMap = {};
      const orderTypeMap = {};
      for (const t of trades) {
        const sk = t.setupType || 'UNKNOWN';
        if (!setupMap[sk]) setupMap[sk] = { setup: sk, trades: 0, wins: 0, sl: 0, be: 0, pnl: 0 };
        setupMap[sk].trades++;
        if (t.pnl > 0) setupMap[sk].wins++;
        if (t.closeReason === 'SL') setupMap[sk].sl++;
        if (t.closeReason === 'BE') setupMap[sk].be++;
        setupMap[sk].pnl = round2(setupMap[sk].pnl + t.pnl);

        const ok = t.orderType || 'UNKNOWN';
        if (!orderTypeMap[ok]) orderTypeMap[ok] = { orderType: ok, trades: 0, wins: 0, sl: 0, pnl: 0 };
        orderTypeMap[ok].trades++;
        if (t.pnl > 0) orderTypeMap[ok].wins++;
        if (t.closeReason === 'SL') orderTypeMap[ok].sl++;
        orderTypeMap[ok].pnl = round2(orderTypeMap[ok].pnl + t.pnl);
      }

      const setupBreakdown = Object.values(setupMap)
        .map((s) => ({ ...s, winRate: s.trades > 0 ? (s.wins / s.trades) * 100 : 0, expectancy: s.trades > 0 ? s.pnl / s.trades : 0 }))
        .sort((a, b) => b.pnl - a.pnl);

      const orderTypeBreakdown = Object.values(orderTypeMap)
        .map((o) => ({ ...o, winRate: o.trades > 0 ? (o.wins / o.trades) * 100 : 0 }))
        .sort((a, b) => b.trades - a.trades);

      const slCauseMap = {};
      for (const t of slTrades) {
        const c = this.classifySlReason(t);
        slCauseMap[c] = (slCauseMap[c] || 0) + 1;
      }

      const avgSlMfeR = slTrades.length ? round2(slTrades.reduce((s, t) => s + (t.mfeR || 0), 0) / slTrades.length) : 0;
      const slNearBeCount = slTrades.filter((t) => (t.mfeR || 0) >= 0.70).length;
      const avgTpMaeR = tpTrades.length ? round2(tpTrades.reduce((s, t) => s + (t.maeR || 0), 0) / tpTrades.length) : 0;
      const avgBeMfeR = beTrades.length ? round2(beTrades.reduce((s, t) => s + (t.mfeR || 0), 0) / beTrades.length) : 0;
      const beReached18RCount = beTrades.filter((t) => (t.mfeR || 0) >= 1.8).length;
      const mfeStats = { avgSlMfeR, slNearBeCount, avgTpMaeR, avgBeMfeR, beReached18RCount };

      const monthMap = {};
      for (const t of trades) {
        const ym = new Date(t.closedAt).toISOString().slice(0, 7);
        if (!monthMap[ym]) {
          monthMap[ym] = {
            month: ym, trades: 0, wins: 0, tpCount: 0, beCount: 0, sl: 0,
            buyTrades: 0, sellTrades: 0, grossWin: 0, grossLoss: 0, rrSum: 0, pnl: 0, slCauses: {}
          };
        }
        const mm = monthMap[ym];
        mm.trades++;
        mm.rrSum += t.rr || 2;
        if (t.side === 'BUY') mm.buyTrades++; else mm.sellTrades++;
        if (t.pnl > 0) { mm.wins++; mm.grossWin += t.pnl; } else { mm.grossLoss += Math.abs(t.pnl); }
        if (t.closeReason === 'TP') mm.tpCount++;
        else if (t.closeReason === 'BE') mm.beCount++;
        else if (t.closeReason === 'SL') {
          mm.sl++;
          const cause = this.classifySlReason(t);
          mm.slCauses[cause] = (mm.slCauses[cause] || 0) + 1;
        }
        mm.pnl = round2(mm.pnl + t.pnl);
      }

      const diagnoseMonth = (m) => {
        const causes = Object.entries(m.slCauses).sort((a, b) => b[1] - a[1]);
        const topSlCause = causes.length ? `${causes[0][0]} (${causes[0][1]}x)` : 'SL yo‘q';
        if (m.sl === 0) {
          return {
            topSlCause,
            aiMonthDiagnosis: `${m.month}: 0 SL — barcha ${m.trades} savdo muvaffaqiyatli yopildi.`,
            aiMonthFix: 'Joriy parametrlar optimal (o‘zgartirish shart emas)',
            aiPatch: null
          };
        }
        const rawTop = causes[0][0];
        let aiMonthFix = 'ADX 15m/1h chegarasini +1 oshirish va Limit pullback (0.70x ATR) ishlatish';
        let aiPatch = { minAdx15: 21, minAdx1h: 22, minScore: 74 };
        if (rawTop.includes('Chop') || rawTop.includes('Flet')) {
          aiMonthFix = '1H ATR% ≥ 0.52% va ADX 15m ≥ 22 chop himoyasini kuchaytirish';
          aiPatch = { minAtr1hPct: 0.52, minAdx15: 22, minAdx1h: 22 };
        } else if (rawTop.includes('RVOL')) {
          aiMonthFix = 'Minimal RVOL ni 0.85x ga ko‘tarish (sust hajmli kirishlarni kesish)';
          aiPatch = { minRvol: 0.85 };
        } else if (rawTop.includes('erta') || rawTop.includes('yaqin')) {
          aiMonthFix = 'Faqat LIMIT orderlar (Maker 0.02%) va BE trigger 0.88R ga sozlash';
          aiPatch = { orderMode: 'LIMIT_ONLY', beTriggerR: 0.88 };
        } else if (rawTop.includes('trend') || rawTop.includes('strukturasi')) {
          aiMonthFix = 'Smart BE (0.85R) va 4H+1H+Klaster birlashgan signallarni (76%+) tanlash';
          aiPatch = { minScore: 76, beTriggerR: 0.85 };
        }
        const wr = m.trades > 0 ? ((m.wins / m.trades) * 100).toFixed(1) : '0.0';
        return {
          topSlCause,
          aiMonthDiagnosis: `${m.month}: ${m.trades} savdo (WR ${wr}%), ${m.sl} ta SL. Asosiy sabab: ${topSlCause}.`,
          aiMonthFix,
          aiPatch
        };
      };

      const monthly = Object.values(monthMap)
        .sort((a, b) => a.month.localeCompare(b.month))
        .map((m) => {
          const diag = diagnoseMonth(m);
          const pf = m.grossLoss > 0 ? round2(m.grossWin / m.grossLoss) : (m.grossWin > 0 ? 99 : 0);
          return {
            month: m.month,
            trades: m.trades,
            wins: m.wins,
            tpCount: m.tpCount,
            beCount: m.beCount,
            sl: m.sl,
            buyTrades: m.buyTrades,
            sellTrades: m.sellTrades,
            winRate: m.trades > 0 ? (m.wins / m.trades) * 100 : 0,
            slPct: m.trades > 0 ? (m.sl / m.trades) * 100 : 0,
            avgRR: m.trades > 0 ? round2(m.rrSum / m.trades) : 2.0,
            profitFactor: pf,
            pnl: m.pnl,
            returnPct: (m.pnl / initialBalance) * 100,
            slCauses: m.slCauses,
            ...diag
          };
        });

      return {
        instrument: 'BTCUSDT',
        periodStart,
        periodEnd,
        barsTested,
        activeDays: activeDaysCount,
        initialBalance,
        finalBalance,
        netPnl,
        returnPct,
        totalTrades,
        winsCount: wins.length,
        lossesCount: losses.length,
        slCount: slTrades.length,
        beCount: beTrades.length,
        tpCount: tpTrades.length,
        winRate,
        tpPct,
        slPct,
        bePct,
        buyTradesCount: buyTrades.length,
        buyWinRate,
        buyNetPnl,
        sellTradesCount: sellTrades.length,
        sellWinRate,
        sellNetPnl,
        avgWin,
        avgLoss,
        expectancy,
        avgRR,
        avgDailyTrades,
        profitFactor,
        maxDrawdownPct,
        maxConsecutiveLosses: maxConsecLosses,
        maxConsecutiveWins: maxConsecWins,
        setupBreakdown,
        orderTypeBreakdown,
        bestSetup: setupBreakdown[0] || null,
        worstSetup: setupBreakdown.length ? setupBreakdown[setupBreakdown.length - 1] : null,
        slCauses: slCauseMap,
        mfeStats,
        monthly,
        trades: trades.slice().reverse(),
        chronologicalTrades: trades,
        equityCurve
      };
    }

    run(candles5m, candles15m, candles1h, candles4hOrOpts, maybeOpts = {}, precomputed = null) {
      let candles4h = [];
      let options = {};
      if (Array.isArray(candles4hOrOpts)) {
        candles4h = candles4hOrOpts;
        options = maybeOpts || {};
      } else {
        options = candles4hOrOpts || {};
        precomputed = maybeOpts || null;
      }

      const instCfg = Signals.getInstrumentConfig();
      const strategyMode = options.strategyMode || 'prop';
      const initialBalance = options.initialBalance || CONFIG.INITIAL_BALANCE;
      const riskPct = options.riskPct || (strategyMode === 'legacy' ? 1.0 : CONFIG.DEFAULT_RISK_PCT);
      const minScore = options.minScore || (strategyMode === 'legacy' ? 65 : CONFIG.MIN_SIGNAL_SCORE);
      const maxScore = options.maxScore || 100;
      const orderMode = options.orderMode || CONFIG.DEFAULT_ORDER_MODE || 'AUTO';
      const beEnabled = options.beEnabled !== undefined ? options.beEnabled : (CONFIG.BE_ENABLED !== undefined ? CONFIG.BE_ENABLED : true);
      const beTriggerR = options.beTriggerR || CONFIG.BE_TRIGGER_R || 0.78;
      const beLockR = options.beLockR !== undefined ? options.beLockR : (CONFIG.BE_LOCK_R || 0.25);
      const pendingExpiryBars = options.pendingExpiryBars || instCfg.limitExpiryBars || 8;
      const cooldownBars = Number.isFinite(options.cooldownBars) ? options.cooldownBars : (instCfg.cooldownBars || 1);
      const slCooldownBars = Number.isFinite(options.slCooldownBars) ? options.slCooldownBars : (CONFIG.SL_COOLDOWN_BARS || 3);
      const sl2CooldownBars = Number.isFinite(options.sl2CooldownBars) ? options.sl2CooldownBars : (CONFIG.SL2_COOLDOWN_BARS || 24);
      const haltOn3Sl = options.haltOn3Sl !== undefined ? Boolean(options.haltOn3Sl) : (CONFIG.HALT_ON_3_SL !== false);
      const consecSlHalt = haltOn3Sl ? (Number.isFinite(options.consecSlHalt) ? options.consecSlHalt : (CONFIG.CONSEC_SL_HALT || 2)) : 999;
      const blockWeekend = options.blockWeekend !== undefined ? Boolean(options.blockWeekend) : (CONFIG.WEEKEND_BLOCK_TRADING !== false);
      const splitMode = options.splitMode || 'ALL';
      const maxDailyTrades = strategyMode === 'legacy' ? 99 : (options.maxDailyTrades || CONFIG.MAX_DAILY_TRADES || 6);
      const dailyLossLimitPct = strategyMode === 'legacy' ? 3.0 : (options.dailyLossLimitPct || CONFIG.DAILY_LOSS_LIMIT_PCT);
      const maxOpenTrades = options.maxOpenTrades || CONFIG.MAX_OPEN_TRADES || 5;
      const maxPendingOrders = CONFIG.MAX_PENDING_ORDERS || 1;
      const maxUnprotTrades = options.maxUnprotectedTrades || CONFIG.MAX_UNPROTECTED_TRADES || 2;

      if (candles5m.length < 150 || candles15m.length < 100 || candles1h.length < 60) {
        throw new Error('BTCUSDT backtest uchun yetarli shamchalar mavjud emas.');
      }

      const pre = precomputed || this.precomputeAll(candles5m, candles15m, candles1h, candles4h);

      let balance = initialBalance;
      let peakBalance = initialBalance;
      let maxDrawdownPct = 0;

      let curDay = '', dayStartBalance = initialBalance, dayPnl = 0, dayTrades = 0, consecSl = 0, dayHalted = false;
      const pendingOrders = [];
      const activeOrders = [];
      const trades = [];
      const equityCurve = [];
      let lastSignalBar = -100, slCooldownUntilBar = -100;

      let h4Ptr = 0, hPtr = 0, m15Ptr = 0;
      let last15mSmcIdx = -1, last1hSmcIdx = -1, last4hSmcIdx = -1;
      let cachedSmc15m = null, cachedSmc1h = null, cachedSmc4h = null;

      let baseStart = 120;
      const min15Time = candles15m[Math.min(205, candles15m.length - 1)].time;
      while (baseStart < candles5m.length - 1 && candles5m[baseStart].time < min15Time) baseStart++;
      const span = Math.max(1, candles5m.length - baseStart);
      const isEnd = baseStart + Math.floor(span * 0.5);
      const oosEnd = baseStart + Math.floor(span * 0.8);

      let startIdx = baseStart, endIdx = candles5m.length;
      if (splitMode === 'IS') { startIdx = baseStart; endIdx = isEnd; }
      else if (splitMode === 'OOS') { startIdx = isEnd; endIdx = oosEnd; }
      else if (splitMode === 'FWD') { startIdx = oosEnd; endIdx = candles5m.length; }

      const activeDays = new Set();
      const precMult = Math.pow(10, instCfg.qtyPrecision || 3);
      const roundQty = (q) => Math.floor(q * precMult) / precMult;

      for (let i = startIdx; i < endIdx; i++) {
        const bar = candles5m[i];
        const barCloseTime = bar.time + 300;
        const barDate = new Date(bar.time * 1000);
        const barDay = barDate.toISOString().slice(0, 10);
        const isWeekend = barDate.getUTCDay() === 0 || barDate.getUTCDay() === 6;
        activeDays.add(barDay);

        if (barDay !== curDay) {
          curDay = barDay; dayStartBalance = balance; dayPnl = 0; dayTrades = 0; dayHalted = false; consecSl = 0;
        }

        while (m15Ptr + 1 < candles15m.length && candles15m[m15Ptr + 1].time + 900 <= barCloseTime) m15Ptr++;
        while (hPtr + 1 < candles1h.length && candles1h[hPtr + 1].time + 3600 <= barCloseTime) hPtr++;
        while (candles4h.length && h4Ptr + 1 < candles4h.length && candles4h[h4Ptr + 1].time + 14400 <= barCloseTime) h4Ptr++;

        const spreadUsd = bar.close * (instCfg.spreadPct || 0.00002);
        const halfSpread = spreadUsd * 0.5;

        // 1. Manage active orders: 1 Single TP (>= 1:2 RR) + Smart Breakeven + MFE/MAE Tracking
        for (let a = activeOrders.length - 1; a >= 0; a--) {
          const pos = activeOrders[a];
          let closedReason = null;
          let targetExitPrice = null;

          if (pos.side === 'BUY') {
            const favR = ((bar.high - halfSpread) - pos.fillPrice) / pos.risk;
            const advR = (pos.fillPrice - (bar.low - halfSpread)) / pos.risk;
            pos.mfeR = Math.max(pos.mfeR || 0, Number.isFinite(favR) ? favR : 0);
            pos.maeR = Math.max(pos.maeR || 0, Number.isFinite(advR) ? advR : 0);
            const posBeTrig = Math.max(beTriggerR, pos.adaptiveBeTriggerR || beTriggerR);
            if (bar.low - halfSpread <= pos.slPrice) {
              closedReason = pos.beMoved ? 'BE' : 'SL';
              targetExitPrice = pos.slPrice;
            } else if (bar.high - halfSpread >= pos.tpPrice) {
              closedReason = 'TP';
              targetExitPrice = pos.tpPrice;
            } else if (strategyMode === 'prop' && beEnabled && !pos.beMoved && bar.high - halfSpread >= pos.fillPrice + pos.risk * posBeTrig) {
              pos.slPrice = round2(pos.fillPrice + pos.risk * beLockR);
              pos.beMoved = true;
            } else if (strategyMode !== 'prop' && !pos.beMoved && bar.high >= pos.fillPrice + pos.risk * 1.2) {
              pos.slPrice = round2(pos.fillPrice + pos.risk * 0.15);
              pos.beMoved = true;
            }
          } else {
            const favR = (pos.fillPrice - (bar.low + halfSpread)) / pos.risk;
            const advR = ((bar.high + halfSpread) - pos.fillPrice) / pos.risk;
            pos.mfeR = Math.max(pos.mfeR || 0, Number.isFinite(favR) ? favR : 0);
            pos.maeR = Math.max(pos.maeR || 0, Number.isFinite(advR) ? advR : 0);
            const posBeTrig = Math.max(beTriggerR, pos.adaptiveBeTriggerR || beTriggerR);
            if (bar.high + halfSpread >= pos.slPrice) {
              closedReason = pos.beMoved ? 'BE' : 'SL';
              targetExitPrice = pos.slPrice;
            } else if (bar.low + halfSpread <= pos.tpPrice) {
              closedReason = 'TP';
              targetExitPrice = pos.tpPrice;
            } else if (strategyMode === 'prop' && beEnabled && !pos.beMoved && bar.low + halfSpread <= pos.fillPrice - pos.risk * posBeTrig) {
              pos.slPrice = round2(pos.fillPrice - pos.risk * beLockR);
              pos.beMoved = true;
            } else if (strategyMode !== 'prop' && !pos.beMoved && bar.low <= pos.fillPrice - pos.risk * 1.2) {
              pos.slPrice = round2(pos.fillPrice - pos.risk * 0.15);
              pos.beMoved = true;
            }
          }

          if (closedReason) {
            activeOrders.splice(a, 1);
            const remOz = pos.sizeOz;
            const holdMs = bar.time * 1000 - pos.activatedAt;
            const exitCalc = ExecutionHelpers.computeExitPriceAndCosts({
              side: pos.side,
              orderType: pos.orderType,
              fillPrice: pos.fillPrice,
              targetExitPrice,
              sizeBtc: remOz,
              holdMs,
              closeReason: closedReason,
              instCfg
            });
            const exitPrice = exitCalc.exitPrice;
            const pnl = exitCalc.pnl;

            balance = round2(balance + pnl);
            dayPnl = round2(dayPnl + pnl);
            if (balance > peakBalance) peakBalance = balance;
            const dd = peakBalance > 0 ? ((peakBalance - balance) / peakBalance) * 100 : 0;
            if (dd > maxDrawdownPct) maxDrawdownPct = dd;

            if (closedReason === 'SL' && pnl < 0) {
              consecSl++;
              slCooldownUntilBar = i + (consecSl >= (CONFIG.CONSEC_SL_SAFETY || 2) ? sl2CooldownBars : slCooldownBars);
              if (strategyMode === 'prop' && consecSl >= consecSlHalt) dayHalted = true;
            } else if (pnl >= 0) consecSl = 0;

            if (dayPnl <= -(dayStartBalance * (dailyLossLimitPct / 100))) dayHalted = true;
            trades.push({
              ...pos,
              mfeR: round2(pos.mfeR || 0),
              maeR: round2(pos.maeR || 0),
              exitPrice,
              closedAt: bar.time * 1000,
              closedBarIdx: i,
              closeReason: closedReason,
              pnl
            });
          }
        }

        // 2. Check PENDING LIMIT / STOP orders
        for (let p = pendingOrders.length - 1; p >= 0; p--) {
          const ord = pendingOrders[p];
          if (i - ord.createdBarIdx > pendingExpiryBars) {
            pendingOrders.splice(p, 1);
            continue;
          }
          const ot = ord.orderType || '';
          let trig = false;
          if (ot === 'BUY STOP') trig = bar.high + halfSpread >= ord.entryPrice;
          else if (ot === 'SELL STOP') trig = bar.low - halfSpread <= ord.entryPrice;
          else if (ord.side === 'BUY') trig = bar.low + halfSpread <= ord.entryPrice;
          else if (ord.side === 'SELL') trig = bar.high - halfSpread >= ord.entryPrice;

          if (trig) {
            pendingOrders.splice(p, 1);
            dayTrades++;
            const fillPrice = ExecutionHelpers.computeEntryFillPrice(ot, ord.side, ord.entryPrice, spreadUsd, instCfg);
            const activePos = {
              ...ord, fillPrice, remainingOz: ord.sizeOz, partialPnl: 0, tp1Hit: false, tp2Hit: false,
              activatedAt: bar.time * 1000, activatedBarIdx: i, beMoved: false, mfeR: 0, maeR: 0
            };
            const slSameBar =
              (activePos.side === 'BUY' && bar.low - halfSpread <= activePos.slPrice) ||
              (activePos.side === 'SELL' && bar.high + halfSpread >= activePos.slPrice);

            if (slSameBar) {
              const exitCalc = ExecutionHelpers.computeExitPriceAndCosts({
                side: activePos.side,
                orderType: activePos.orderType,
                fillPrice,
                targetExitPrice: activePos.slPrice,
                sizeBtc: activePos.sizeOz,
                holdMs: 0,
                closeReason: 'SL',
                instCfg
              });
              const pnl = exitCalc.pnl;
              balance = round2(balance + pnl); dayPnl = round2(dayPnl + pnl);
              consecSl++;
              slCooldownUntilBar = i + (consecSl >= (CONFIG.CONSEC_SL_SAFETY || 2) ? sl2CooldownBars : slCooldownBars);
              if (strategyMode === 'prop' && consecSl >= consecSlHalt) dayHalted = true;
              if (dayPnl <= -(dayStartBalance * (dailyLossLimitPct / 100))) dayHalted = true;
              if (balance > peakBalance) peakBalance = balance;
              const dd = peakBalance > 0 ? ((peakBalance - balance) / peakBalance) * 100 : 0;
              if (dd > maxDrawdownPct) maxDrawdownPct = dd;
              trades.push({ ...activePos, exitPrice: exitCalc.exitPrice, closedAt: bar.time * 1000, closedBarIdx: i, closeReason: 'SL', pnl });
            } else {
              activeOrders.push(activePos);
            }
          }
        }

        const curDd = peakBalance > 0 ? ((peakBalance - balance) / peakBalance) * 100 : 0;
        const sampleEvery = endIdx - startIdx > 10000 ? 36 : 6;
        if (i % sampleEvery === 0 || i === endIdx - 1) {
          equityCurve.push({ time: bar.time, equity: balance, drawdownPct: curDd });
        }

        if (strategyMode === 'prop' && blockWeekend && isWeekend) continue;
        const unprotCount = activeOrders.filter((o) => !o.beMoved).length;
        const blockedConcurrency = strategyMode === 'legacy'
          ? (pendingOrders.length > 0 || unprotCount > 0 || activeOrders.length >= 2)
          : (pendingOrders.length >= maxPendingOrders || unprotCount >= maxUnprotTrades || activeOrders.length >= maxOpenTrades);
        if (blockedConcurrency) continue;
        if (i - lastSignalBar < cooldownBars || i < slCooldownUntilBar) continue;
        if (dayHalted || dayTrades >= maxDailyTrades) continue;

        const ind5m = this.sliceIndicatorState(candles5m, pre.pre5, i);
        if (!ind5m) continue;

        const ind15m = this.sliceIndicatorState(candles15m, pre.pre15, m15Ptr);
        const ind1h = this.sliceIndicatorState(candles1h, pre.pre1h, hPtr);
        const ind4h = pre.pre4h && h4Ptr >= 20 ? this.sliceIndicatorState(candles4h, pre.pre4h, h4Ptr) : null;
        if (!ind15m || !ind1h) continue;

        if (strategyMode === 'prop') {
          const effMinRvol = Number.isFinite(options.minRvol) ? options.minRvol : (instCfg.minRvol || CONFIG.MIN_RVOL_MANDATORY);
          const effMinAdx15 = Number.isFinite(options.minAdx15) ? options.minAdx15 : (instCfg.minAdx15 || CONFIG.MIN_ADX_15M || 19);
          const effMinAdx1h = Number.isFinite(options.minAdx1h) ? options.minAdx1h : (instCfg.minAdx1h || CONFIG.MIN_ADX_1H || 20);
          const effMinAtr1hPct = Number.isFinite(options.minAtr1hPct) ? options.minAtr1hPct : (instCfg.minAtr1hPct || CONFIG.MIN_ATR_1H_PCT || 0.42);
          const atr1hPctVal = ind1h.atr && bar.close > 0 ? (ind1h.atr / bar.close) * 100 : null;
          if (ind5m.footprint.rvol < effMinRvol) continue;
          if ((ind15m.adx !== null && ind15m.adx < effMinAdx15) || (ind1h.adx !== null && ind1h.adx < effMinAdx1h)) continue;
          if (atr1hPctVal !== null && atr1hPctVal < effMinAtr1hPct) continue;
          if (ind15m.trend === 'NEUTRAL') continue;
        }

        const smcWin = CONFIG.SMC_WINDOW_BARS || 80;
        const win5m = candles5m.slice(Math.max(0, i - (smcWin - 1)), i + 1);
        const win15m = candles15m.slice(Math.max(0, m15Ptr - (smcWin - 1)), m15Ptr + 1);
        const smc5m = SMC.analyzeSMC(win5m, ind5m.atr, 32);
        const cluster = ClusterAnalysis ? ClusterAnalysis.analyzeClusters(win5m, win15m, bar.close, ind5m.atr) : null;
        if (m15Ptr !== last15mSmcIdx || !cachedSmc15m) {
          cachedSmc15m = SMC.analyzeSMC(win15m, ind15m.atr, 32);
          last15mSmcIdx = m15Ptr;
        }
        if (hPtr !== last1hSmcIdx || !cachedSmc1h) {
          cachedSmc1h = SMC.analyzeSMC(candles1h.slice(Math.max(0, hPtr - (smcWin - 1)), hPtr + 1), ind1h.atr, 24);
          last1hSmcIdx = hPtr;
        }
        if (candles4h.length && h4Ptr >= 40 && (h4Ptr !== last4hSmcIdx || !cachedSmc4h)) {
          cachedSmc4h = SMC.analyzeSMC(candles4h.slice(Math.max(0, h4Ptr - (smcWin - 1)), h4Ptr + 1), ind4h ? ind4h.atr : 100, 24);
          last4hSmcIdx = h4Ptr;
        }

        const { activeSignal } = Signals.generateSignal(
          {
            instrument: 'BTCUSDT',
            currentPrice: bar.close,
            bid: bar.close - halfSpread,
            ask: bar.close + halfSpread,
            spread: spreadUsd,
            cluster,
            candles5m: win5m,
            candles15m: candles15m.slice(Math.max(0, m15Ptr - 50), m15Ptr + 1),
            candles1h: candles1h.slice(Math.max(0, hPtr - 96), hPtr + 1),
            candles4h: candles4h.length ? candles4h.slice(Math.max(0, h4Ptr - 80), h4Ptr + 1) : [],
            ind5m, ind15m, ind1h, ind4h,
            smc5m, smc15m: cachedSmc15m, smc1h: cachedSmc1h, smc4h: cachedSmc4h
          },
          {
            instrument: 'BTCUSDT',
            strategyMode,
            minScore,
            maxScore,
            orderMode,
            enabledSetups: options.enabledSetups,
            disabledSetups: options.disabledSetups,
            tpRR: options.tpRR,
            minAdx15: options.minAdx15,
            minAdx1h: options.minAdx1h,
            minAtr1hPct: options.minAtr1hPct,
            minRvol: options.minRvol,
            minDelta: options.minDelta,
            scoreWeights: options.scoreWeights
          }
        );

        const sameZoneActive = activeSignal && [...pendingOrders, ...activeOrders].some(
          (o) => o.side === activeSignal.side && Math.abs(o.entryPrice - activeSignal.entryPrice) <= ind5m.atr * (CONFIG.ZONE_DEDUP_ATR_MULT || 0.9)
        );
        const consecMinOk = !(strategyMode === 'prop' && consecSl >= (CONFIG.CONSEC_SL_SAFETY || 2) && activeSignal && activeSignal.score < (CONFIG.SAFETY_MIN_SCORE || 80));

        if (activeSignal && !sameZoneActive && consecMinOk) {
          const stopDist = Math.abs(activeSignal.entryPrice - activeSignal.slPrice);
          if (stopDist > 10) {
            const { sizeBtc } = ExecutionHelpers.computePositionSize({
              balance,
              entryPrice: activeSignal.entryPrice,
              slPrice: activeSignal.slPrice,
              spread: spreadUsd,
              orderType: activeSignal.orderType,
              riskPct,
              consecLosses: strategyMode === 'prop' ? consecSl : 0,
              tsMs: bar.time * 1000,
              instCfg,
              maxLeverage: CONFIG.MAX_LEVERAGE
            });
            const isMkt = String(activeSignal.orderType || '').includes('MARKET');

            lastSignalBar = i;
            if (isMkt) {
              dayTrades++;
              const fillPrice = ExecutionHelpers.computeEntryFillPrice(activeSignal.orderType, activeSignal.side, bar.close, spreadUsd, instCfg);
              activeOrders.push({
                signalId: activeSignal.id, instrument: 'BTCUSDT', side: activeSignal.side,
                setupType: activeSignal.setupType, orderType: activeSignal.orderType, tier: activeSignal.tier,
                entryPrice: fillPrice, fillPrice, tpPrice: activeSignal.tpPrice,
                tp1Price: activeSignal.tp1Price, tp2Price: activeSignal.tp2Price, tp3Price: activeSignal.tp3Price,
                slPrice: activeSignal.slPrice, risk: stopDist, atr: ind5m.atr, rr: activeSignal.rr,
                adaptiveBeTriggerR: activeSignal.adaptiveBeTriggerR || beTriggerR,
                sizeOz: sizeBtc, remainingOz: sizeBtc, partialPnl: 0, tp1Hit: false, tp2Hit: false, beMoved: false, mfeR: 0, maeR: 0,
                confidence: activeSignal.confidence, reason: activeSignal.reason, contextSnapshot: activeSignal.contextSnapshot,
                createdAt: bar.time * 1000, activatedAt: bar.time * 1000, createdBarIdx: i, activatedBarIdx: i
              });
            } else {
              pendingOrders.push({
                signalId: activeSignal.id, instrument: 'BTCUSDT', side: activeSignal.side,
                setupType: activeSignal.setupType, orderType: activeSignal.orderType, tier: activeSignal.tier,
                entryPrice: activeSignal.entryPrice, tpPrice: activeSignal.tpPrice,
                tp1Price: activeSignal.tp1Price, tp2Price: activeSignal.tp2Price, tp3Price: activeSignal.tp3Price,
                slPrice: activeSignal.slPrice, risk: stopDist, atr: ind5m.atr, rr: activeSignal.rr,
                adaptiveBeTriggerR: activeSignal.adaptiveBeTriggerR || beTriggerR,
                sizeOz: sizeBtc, confidence: activeSignal.confidence, reason: activeSignal.reason, contextSnapshot: activeSignal.contextSnapshot,
                createdAt: bar.time * 1000, createdBarIdx: i
              });
            }
          }
        }
      }

      return this.summarizeTrades(
        trades, initialBalance, balance, maxDrawdownPct, equityCurve,
        candles5m[startIdx].time * 1000, candles5m[endIdx - 1].time * 1000,
        endIdx - startIdx, activeDays.size
      );
    }

    runComparativeSuite(candles5m, candles15m, candles1h, candles4hOrOpts = [], maybeOpts = {}) {
      let candles4h = [];
      let options = {};
      if (Array.isArray(candles4hOrOpts)) {
        candles4h = candles4hOrOpts;
        options = maybeOpts || {};
      } else {
        options = candles4hOrOpts || {};
      }

      const pre = this.precomputeAll(candles5m, candles15m, candles1h, candles4h);
      const baseOpts = { ...options, instrument: 'BTCUSDT' };

      const propMain = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', minScore: baseOpts.minScore || CONFIG.MIN_SIGNAL_SCORE }, pre);
      const propLimit = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', orderMode: 'LIMIT_ONLY' }, pre);
      const propMkt = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', orderMode: 'MARKET_ONLY' }, pre);
      const propStrong = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', minScore: 85 }, pre);
      const oldLegacy = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'legacy', minScore: 65 }, pre);

      const setupMtf = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', enabledSetups: ['MTF_SNIPER'] }, pre);
      const setupFib = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', enabledSetups: ['FIB_OTE_OB'] }, pre);
      const setupClusterPoc = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', enabledSetups: ['CLUSTER_POC_CVD'] }, pre);
      const setupStVwap = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', enabledSetups: ['ST_VWAP_CVD'] }, pre);
      const setupStEma = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', enabledSetups: ['ST_EMA_PULLBACK'] }, pre);
      const setupCluster = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', enabledSetups: ['CLUSTER_ABS'] }, pre);

      const inSample = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', splitMode: 'IS' }, pre);
      const outOfSample = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', splitMode: 'OOS' }, pre);
      const forwardTest = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, strategyMode: 'prop', splitMode: 'FWD' }, pre);

      const newPf = propMain.profitFactor === Infinity ? 99 : propMain.profitFactor;
      const oldPf = oldLegacy.profitFactor === Infinity ? 99 : oldLegacy.profitFactor;
      const promotionApproved = propMain.totalTrades === 0 || (newPf >= oldPf && propMain.netPnl >= oldLegacy.netPnl);

      return {
        main: propMain,
        oldLegacy,
        promotionApproved,
        comparisons: [
          { label: `★ YANGI (BTCUSDT Quant + Klaster + Supertrend)`, r: propMain },
          { label: `📌 Order Mode: Faqat LIMIT (Maker 0.02%)`, r: propLimit },
          { label: `⚡ Order Mode: Faqat MARKET (Taker 0.05%)`, r: propMkt },
          { label: `🔥 YANGI (Strong Tier 85%+)`, r: propStrong },
          { label: `ESKI (BTCUSDT Legacy 15m+5m)`, r: oldLegacy },
          { label: `Setup 1: 4H+1H+15M+5M (MTF Sniper)`, r: setupMtf },
          { label: `Setup 2: Fib OTE + Order Block`, r: setupFib },
          { label: `Setup 3: Klaster POC/VA + CVD Bounce`, r: setupClusterPoc },
          { label: `Setup 4: Supertrend + 5M VWAP + CVD`, r: setupStVwap },
          { label: `Setup 5: Supertrend + 15M EMA20 Pullback`, r: setupStEma },
          { label: `Setup 6: Klaster Absorbsiya + OB/FVG`, r: setupCluster },
          { label: `In-Sample (Birinchi 50% davr)`, r: inSample },
          { label: `Out-of-Sample (Keyingi 30% davr)`, r: outOfSample },
          { label: `Forward Test (Oxirgi 20% davr)`, r: forwardTest }
        ]
      };
    }

    autoOptimizeParameters(candles5m, candles15m, candles1h, candles4h, currentOptions = {}, precomputed = null) {
      const pre = precomputed || this.precomputeAll(candles5m, candles15m, candles1h, candles4h);
      const baseOpts = { strategyMode: 'prop', ...currentOptions };
      const baseline = this.run(candles5m, candles15m, candles1h, candles4h, baseOpts, pre);

      // Identify weak setups (< 58% WR or net negative with >= 4 trades)
      const disabledSetups = (baseline.setupBreakdown || [])
        .filter((s) => s.trades >= 4 && (s.pnl < 0 || s.winRate < 58))
        .map((s) => s.setup);

      const mfe = baseline.mfeStats || { avgSlMfeR: 0, slNearBeCount: 0, beReached18RCount: 0 };
      const suggestedBe = mfe.slNearBeCount >= 4 ? 0.74 : 0.78;
      const candidateGrid = [
        { label: 'Joriy + Zararli setupni o‘chirish', patch: { disabledSetups, beTriggerR: baseOpts.beTriggerR || CONFIG.BE_TRIGGER_R || 0.78, tpRR: baseOpts.tpRR || 2.0, minScore: baseOpts.minScore || 70 } },
        { label: 'TP 1:2.0 + Smart BE (MFE)', patch: { disabledSetups, beTriggerR: suggestedBe, tpRR: 2.0, minScore: 70 } },
        { label: 'TP 1:2.25 + Smart BE 0.80R', patch: { disabledSetups, beTriggerR: 0.80, tpRR: 2.25, minScore: 70 } },
        { label: 'Yuqori Sifat 72% + TP 1:2.1', patch: { disabledSetups, beTriggerR: 0.78, tpRR: 2.1, minScore: 72 } }
      ];

      const tested = candidateGrid.map((c) => {
        const res = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, ...c.patch }, pre);
        const fwd = this.run(candles5m, candles15m, candles1h, candles4h, { ...baseOpts, ...c.patch, splitMode: 'FWD' }, pre);
        const pf = res.profitFactor === Infinity ? 10 : res.profitFactor;
        const wrBonus = res.winRate >= 70 ? 1.25 : 0.65;
        const util = pf * Math.sqrt(Math.max(1, res.totalTrades)) * wrBonus - res.maxDrawdownPct;
        return { label: c.label, patch: c.patch, result: res, forward: fwd, utility: round2(util) };
      });

      const validPool = tested.filter((t) => t.result.winRate >= 75 && t.result.totalTrades >= Math.max(20, baseline.totalTrades * 0.8));
      const fallbackPool = tested.filter((t) => t.result.winRate >= 70 && t.result.totalTrades >= Math.max(20, baseline.totalTrades * 0.8));
      const ranked = (validPool.length ? validPool : fallbackPool.length ? fallbackPool : tested).slice().sort((a, b) => b.utility - a.utility);
      const best = ranked[0];
      const improved = Boolean(best && (best.utility >= (baseline.profitFactor * Math.sqrt(Math.max(1, baseline.totalTrades)) * (baseline.winRate >= 70 ? 1.25 : 0.65) - baseline.maxDrawdownPct) || disabledSetups.length > 0));

      return {
        baseline,
        bestCandidate: best,
        recommendedPatch: best ? best.patch : {},
        candidates: tested,
        disabledSetups,
        improved,
        diagnostics: `SL avg MFE: ${mfe.avgSlMfeR}R | BE ga yetmay qaytgan SL: ${mfe.slNearBeCount} ta | Optimal TP RR: 1:${best ? best.patch.tpRR : 2.0} | BE Trigger: ${best ? best.patch.beTriggerR : 0.78}R`
      };
    }

    testAiPatch(candles5m, candles15m, candles1h, candles4h, patchOptions = {}, currentOptions = {}) {
      const pre = this.precomputeAll(candles5m, candles15m, candles1h, candles4h);
      const currentRes = this.run(candles5m, candles15m, candles1h, candles4h, { strategyMode: 'prop', ...currentOptions }, pre);
      const patchedRes = this.run(candles5m, candles15m, candles1h, candles4h, { strategyMode: 'prop', ...currentOptions, ...patchOptions }, pre);
      const improved = patchedRes.slPct <= currentRes.slPct && (patchedRes.profitFactor >= currentRes.profitFactor || patchedRes.winRate >= currentRes.winRate);
      return { currentRes, patchedRes, improved };
    }
  }

  XauApp.BacktestEngine = BacktestEngine;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = BacktestEngine;
  }
})(typeof window !== 'undefined' ? window : globalThis);
