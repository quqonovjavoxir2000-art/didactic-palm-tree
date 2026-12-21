(function (global) {
  'use strict';

  const XauApp = (global.XauApp = global.XauApp || {});
  if (!XauApp.CONFIG && typeof require === 'function') {
    require('./config.js');
  }
  if (!XauApp.Fibonacci && typeof require === 'function') {
    require('./fibonacci.js');
  }
  if (!XauApp.ClusterAnalysis && typeof require === 'function') {
    require('./cluster.js');
  }
  const { CONFIG, Fibonacci, ClusterAnalysis } = XauApp;

  function roundPrice(val) {
    return Math.round(val * 100) / 100;
  }

  function getInstrumentConfig() {
    return (CONFIG.INSTRUMENTS && CONFIG.INSTRUMENTS.BTCUSDT) || {};
  }

  /**
   * BTCUSDT runs 24/7. Returns session label + weekend low-liquidity flag.
   */
  function getBtcSessionInfo(utcUnixSec) {
    const dt = utcUnixSec ? new Date(utcUnixSec * 1000) : new Date();
    const dow = dt.getUTCDay();
    const h = dt.getUTCHours();
    const isWeekend = dow === 0 || dow === 6;

    let name = 'NY Sessiyasi';
    if (isWeekend) name = CONFIG.WEEKEND_BLOCK_TRADING !== false ? 'Weekend (Shanba–Yakshanba • YOPILGAN)' : 'Weekend Low-Liquidity (50% Risk)';
    else if (h >= 0 && h < 8) name = 'Asia Sessiyasi';
    else if (h >= 8 && h < 13) name = 'London Sessiyasi';
    else if (h >= 13 && h < 21) name = 'New York Sessiyasi';
    else name = 'Kechki NY / Pre-Asia';

    const weekendOpen = CONFIG.WEEKEND_BLOCK_TRADING !== false ? !isWeekend : true;
    return { name, isWeekend, dow, hourUtc: h, active: weekendOpen };
  }

  function isInstrumentSessionOpen(utcUnixSec) {
    return getBtcSessionInfo(utcUnixSec).active;
  }

  function evaluateTimeframeTrend(ind, smc) {
    if (!ind || !ind.closedCandle) {
      return { direction: 'NEUTRAL', emaAligned: false, structureAligned: false, structureLabel: 'WAIT' };
    }
    const close = ind.closedCandle.close;
    const ms = smc && smc.marketStructure
      ? smc.marketStructure
      : { structureTrend: 'NEUTRAL', hasHH: false, hasHL: false, hasLH: false, hasLL: false };

    const emaBull = ind.ema50 !== null && ind.ema200 !== null && ind.ema50 > ind.ema200 && close > ind.ema200;
    const emaBear = ind.ema50 !== null && ind.ema200 !== null && ind.ema50 < ind.ema200 && close < ind.ema200;
    const stDir = ind.supertrendDir || 0;
    const stBull = stDir === 1 && ind.ema20 !== null && ind.ema50 !== null && ind.ema20 > ind.ema50 && close > ind.ema20;
    const stBear = stDir === -1 && ind.ema20 !== null && ind.ema50 !== null && ind.ema20 < ind.ema50 && close < ind.ema20;
    const structBull = ms.structureTrend === 'BULLISH' || (ms.hasHH && ms.hasHL);
    const structBear = ms.structureTrend === 'BEARISH' || (ms.hasLH && ms.hasLL);

    let direction = 'NEUTRAL';
    if (emaBull && !structBear) direction = 'BULLISH';
    else if (emaBear && !structBull) direction = 'BEARISH';
    else if (structBull && ind.ema50 !== null && ind.ema200 !== null && ind.ema50 > ind.ema200 && close >= ind.ema50) direction = 'BULLISH';
    else if (structBear && ind.ema50 !== null && ind.ema200 !== null && ind.ema50 < ind.ema200 && close <= ind.ema50) direction = 'BEARISH';

    return {
      direction,
      emaBull,
      emaBear,
      stDir,
      stBull,
      stBear,
      structBull,
      structBear,
      structureLabel: ms.label || direction,
      emaAligned: direction === 'BULLISH' ? emaBull : direction === 'BEARISH' ? emaBear : false,
      structureAligned: direction === 'BULLISH' ? structBull : direction === 'BEARISH' ? structBear : false
    };
  }

  function analyzeMultiTimeframeAlignment(ctx) {
    const t4h = evaluateTimeframeTrend(ctx.ind4h, ctx.smc4h);
    const t1h = evaluateTimeframeTrend(ctx.ind1h, ctx.smc1h);

    let allowedSide = null;
    let status = 'WAIT';
    let statusReason = '4H va 1H trend aniq emas — WAIT';
    let htfQuality = 0;

    if (t4h.direction === 'BULLISH' && t1h.direction === 'BULLISH') {
      allowedSide = 'BUY';
      status = 'BUY_ONLY';
      statusReason = '4H Bullish + 1H Bullish to‘liq tasdiqlandi — BUY';
      htfQuality = 1.0;
    } else if (t4h.direction === 'BEARISH' && t1h.direction === 'BEARISH') {
      allowedSide = 'SELL';
      status = 'SELL_ONLY';
      statusReason = '4H Bearish + 1H Bearish to‘liq tasdiqlandi — SELL';
      htfQuality = 1.0;
    } else if (
      (t4h.direction === 'BULLISH' && t1h.direction === 'BEARISH') ||
      (t4h.direction === 'BEARISH' && t1h.direction === 'BULLISH')
    ) {
      allowedSide = null;
      status = 'NO_TRADE';
      statusReason = `4H (${t4h.direction}) va 1H (${t1h.direction}) qarama-qarshi — NO TRADE`;
      htfQuality = 0;
    } else if (t4h.stBull && t1h.stBull) {
      allowedSide = 'BUY';
      status = 'BUY_ST_HTF';
      statusReason = '4H + 1H Supertrend(10, 2.8) + EMA20 Bullish — BUY';
      htfQuality = 0.92;
    } else if (t4h.stBear && t1h.stBear) {
      allowedSide = 'SELL';
      status = 'SELL_ST_HTF';
      statusReason = '4H + 1H Supertrend(10, 2.8) + EMA20 Bearish — SELL';
      htfQuality = 0.92;
    } else if (
      t4h.direction === 'BULLISH' &&
      t1h.direction === 'NEUTRAL' &&
      ctx.ind15m && ctx.ind15m.trend === 'BULLISH' &&
      ctx.ind1h && ctx.ind1h.closedCandle && ctx.ind1h.ema200 !== null && ctx.ind1h.closedCandle.close >= ctx.ind1h.ema200
    ) {
      allowedSide = 'BUY';
      status = 'BUY_4H_15M_CONT';
      statusReason = '4H Bullish + 15M Bullish (1H pauza) — BUY';
      htfQuality = 0.85;
    } else if (
      t4h.direction === 'BEARISH' &&
      t1h.direction === 'NEUTRAL' &&
      ctx.ind15m && ctx.ind15m.trend === 'BEARISH' &&
      ctx.ind1h && ctx.ind1h.closedCandle && ctx.ind1h.ema200 !== null && ctx.ind1h.closedCandle.close <= ctx.ind1h.ema200
    ) {
      allowedSide = 'SELL';
      status = 'SELL_4H_15M_CONT';
      statusReason = '4H Bearish + 15M Bearish (1H pauza) — SELL';
      htfQuality = 0.85;
    } else if (
      t4h.direction === 'NEUTRAL' &&
      t1h.direction === 'BULLISH' &&
      t1h.emaAligned &&
      t1h.structureAligned &&
      ctx.ind1h && ctx.ind1h.adx !== null && ctx.ind1h.adx >= 20 &&
      ctx.ind4h && ctx.ind4h.ema50 !== null && ctx.ind4h.ema200 !== null &&
      ctx.ind4h.ema50 > ctx.ind4h.ema200 &&
      ctx.ind4h.closedCandle && ctx.ind4h.closedCandle.close > ctx.ind4h.ema50
    ) {
      allowedSide = 'BUY';
      status = 'BUY_1H_IMPULSE';
      statusReason = '4H Macro Bullish + 1H kuchli Bullish (ADX>=20) — BUY';
      htfQuality = 0.82;
    } else if (
      t4h.direction === 'NEUTRAL' &&
      t1h.direction === 'BEARISH' &&
      t1h.emaAligned &&
      t1h.structureAligned &&
      ctx.ind1h && ctx.ind1h.adx !== null && ctx.ind1h.adx >= 20 &&
      ctx.ind4h && ctx.ind4h.ema50 !== null && ctx.ind4h.ema200 !== null &&
      ctx.ind4h.ema50 < ctx.ind4h.ema200 &&
      ctx.ind4h.closedCandle && ctx.ind4h.closedCandle.close < ctx.ind4h.ema50
    ) {
      allowedSide = 'SELL';
      status = 'SELL_1H_IMPULSE';
      statusReason = '4H Macro Bearish + 1H kuchli Bearish (ADX>=20) — SELL';
      htfQuality = 0.82;
    }

    return { t4h, t1h, allowedSide, status, statusReason, htfQuality };
  }

  function computeWeightedScore(ratios, customWeights) {
    const weights = { ...CONFIG.SCORE_WEIGHTS, ...(customWeights || {}) };
    let totalWeight = 0;
    let weightedSum = 0;
    const breakdown = {};

    for (const key of Object.keys(weights)) {
      const w = Math.max(0, Number(weights[key]) || 0);
      const r = Math.max(0, Math.min(1, Number(ratios[key]) || 0));
      totalWeight += w;
      weightedSum += w * r;
      breakdown[key] = { weight: w, ratio: r, points: Number((w * r).toFixed(2)) };
    }

    const score = totalWeight > 0 ? Math.round((weightedSum / totalWeight) * 100) : 0;
    return { score: Math.max(0, Math.min(100, score)), breakdown };
  }

  /**
   * 6-Order-Type Selection Engine (AUTO / LIMIT_ONLY / MARKET_ONLY / ALL):
   * 1. BUY LIMIT & SELL LIMIT -> Pullbacks to Fib OTE (0.618-0.786), OB or FVG
   * 2. BUY MARKET & SELL MARKET -> Immediate confirmation (5M CHOCH/BOS + Sweep + High RVOL + Delta)
   * 3. BUY STOP & SELL STOP -> Breakout above key S/R or Liquidity Equal Highs/Lows with strong RVOL
   */
  function selectOrderTypeAndEntry(side, ctx, instCfg, obZone, fvgZone, fib, orderMode = 'AUTO') {
    const { currentPrice, bid, ask, spread, candles5m, ind5m, smc5m, smc15m } = ctx;
    const atr = Math.max((ind5m && ind5m.atr) || (currentPrice * 0.001), 10);
    const fp = (ind5m && ind5m.footprint) || { deltaPct: 0, rvol: 0 };
    const st5 = (smc5m && smc5m.structure) || {};
    const closed5 = ind5m && ind5m.closedCandle ? ind5m.closedCandle : (candles5m && candles5m.length ? candles5m[candles5m.length - 1] : null);

    const defaultSpread = currentPrice * (instCfg.spreadPct || 0.00002);
    const maxSpread = currentPrice * (instCfg.maxSpreadPct || 0.0015);
    const effSpread = Number.isFinite(spread) ? spread : (Number.isFinite(bid) && Number.isFinite(ask) ? Math.max(0, ask - bid) : defaultSpread);
    const askPx = Number.isFinite(ask) ? ask : roundPrice(currentPrice + effSpread * 0.5);
    const bidPx = Number.isFinite(bid) ? bid : roundPrice(currentPrice - effSpread * 0.5);

    const bodyAtr = closed5 ? Math.abs(closed5.close - closed5.open) / atr : 0;
    const isOverextended = bodyAtr >= 1.3;
    const mode = String(orderMode || CONFIG.DEFAULT_ORDER_MODE || 'AUTO').toUpperCase();
    const isBuy = side === 'BUY';

    const dirDelta = isBuy ? fp.deltaPct : -fp.deltaPct;
    const sweepNow = isBuy ? Boolean(st5.sweptLow) : Boolean(st5.sweptHigh);
    const chochBosNow = isBuy ? Boolean(st5.chochBull || st5.bosBull) : Boolean(st5.chochBear || st5.bosBear);

    // Candidate 1: MARKET (instant execution on Sweep + CHOCH/BOS + strong flow)
    const canMarket = mode === 'MARKET_ONLY' || (
      mode !== 'LIMIT_ONLY' &&
      chochBosNow &&
      (sweepNow || (dirDelta >= 18 && fp.rvol >= 1.0)) &&
      !isOverextended &&
      effSpread <= maxSpread * 0.9
    );

    // Candidate 2: STOP breakout above Resistance/EQH (only enabled in ALL mode; pruned from AUTO due to low WR)
    let stopLevel = null;
    if (mode === 'ALL') {
      const breakPool = [];
      if (smc15m && smc15m.sr) {
        const srArr = isBuy ? (smc15m.sr.resistances || []) : (smc15m.sr.supports || []);
        srArr.forEach((l) => breakPool.push(l.price));
      }
      if (smc15m) {
        const eqArr = isBuy ? (smc15m.equalHighs || []) : (smc15m.equalLows || []);
        eqArr.forEach((e) => breakPool.push(e.price));
      }
      const validBreak = isBuy
        ? breakPool.filter((p) => p > askPx + atr * 0.2 && p <= askPx + atr * 1.45).sort((a, b) => a - b)[0]
        : breakPool.filter((p) => p < bidPx - atr * 0.2 && p >= bidPx - atr * 1.45).sort((a, b) => b - a)[0];
      if (validBreak && fp.rvol >= 1.25 && dirDelta >= 22) {
        stopLevel = roundPrice(isBuy ? validBreak + atr * 0.08 : validBreak - atr * 0.08);
      }
    }

    // Candidate 3: Deep Limit pullback into Fib OTE (0.618-0.786), OB, or FVG
    let limitLevel = null;
    const zoneRef = obZone || fvgZone;
    const limOff = atr * (instCfg.limitOffsetAtrMult || 0.55);
    if (isBuy) {
      if (fib && fib.valid && fib.goldenOteHigh <= askPx - limOff && fib.goldenOteHigh >= askPx - atr * 2.4) {
        limitLevel = roundPrice(fib.goldenOteHigh);
      } else if (zoneRef && zoneRef.high <= askPx - limOff && askPx - zoneRef.high <= atr * 2.2) {
        limitLevel = roundPrice(zoneRef.high);
      } else {
        limitLevel = roundPrice(askPx - limOff);
      }
    } else {
      if (fib && fib.valid && fib.goldenOteLow >= bidPx + limOff && fib.goldenOteLow <= bidPx + atr * 2.4) {
        limitLevel = roundPrice(fib.goldenOteLow);
      } else if (zoneRef && zoneRef.low >= bidPx + limOff && zoneRef.low - bidPx <= atr * 2.2) {
        limitLevel = roundPrice(zoneRef.low);
      } else {
        limitLevel = roundPrice(bidPx + limOff);
      }
    }

    if (mode === 'MARKET_ONLY') {
      return { orderType: isBuy ? 'BUY MARKET' : 'SELL MARKET', entryPrice: roundPrice(isBuy ? askPx : bidPx), effSpread };
    }
    if (mode === 'LIMIT_ONLY') {
      return { orderType: isBuy ? 'BUY LIMIT' : 'SELL LIMIT', entryPrice: limitLevel, effSpread };
    }
    if (canMarket) {
      return { orderType: isBuy ? 'BUY MARKET' : 'SELL MARKET', entryPrice: roundPrice(isBuy ? askPx : bidPx), effSpread };
    }
    if (stopLevel && (mode === 'ALL' || !fib || !fib.inOte)) {
      return { orderType: isBuy ? 'BUY STOP' : 'SELL STOP', entryPrice: stopLevel, effSpread };
    }
    if (limitLevel && ((isBuy && limitLevel < askPx) || (!isBuy && limitLevel > bidPx))) {
      return { orderType: isBuy ? 'BUY LIMIT' : 'SELL LIMIT', entryPrice: limitLevel, effSpread };
    }
    return { orderType: isBuy ? 'BUY MARKET' : 'SELL MARKET', entryPrice: roundPrice(isBuy ? askPx : bidPx), effSpread };
  }

  function buildStructuralLevels(side, entryPrice, ctx, instCfg, obZone, fib, options = {}) {
    const { ind5m, ind15m, smc5m, smc15m, smc1h, smc4h } = ctx;
    const atr5 = Math.max((ind5m && ind5m.atr) || (entryPrice * 0.0012), 10);
    const atr15 = Math.max((ind15m && ind15m.atr) || atr5 * 1.6, atr5);
    const st5 = (smc5m && smc5m.structure) || {};
    const st15 = (smc15m && smc15m.structure) || {};
    const targetMinRR = Math.max(CONFIG.MIN_RR || 2.0, Number(options.tpRR) || 2.0);
    const maxTargetRR = Math.max(2.45, targetMinRR + 0.45);

    const minRisk = Math.max(
      instCfg.minSlAbs || 180,
      entryPrice * (instCfg.minSlPct || 0.006),
      atr5 * (instCfg.slAtrMult || 2.2)
    );
    const maxRisk = Math.max(
      minRisk * 1.4,
      entryPrice * (instCfg.maxSlPct || 0.018),
      atr5 * (instCfg.maxSlAtrMult || 4.0),
      atr15 * 1.9
    );
    const slBuf = Math.max(atr5 * (instCfg.slAtrMult || 2.2), atr15 * 0.45);

    if (side === 'BUY') {
      const anchors = [];
      if (st5.sweptLow && st5.sweepLowPrice) anchors.push(st5.sweepLowPrice);
      if (st15.sweptLow && st15.sweepLowPrice) anchors.push(st15.sweepLowPrice);
      if (smc5m && smc5m.swingLows && smc5m.swingLows.length) {
        const validSLs = smc5m.swingLows.filter((s) => s.price < entryPrice);
        if (validSLs.length) anchors.push(validSLs[validSLs.length - 1].price);
      }
      if (obZone && obZone.low < entryPrice) anchors.push(obZone.low);
      if (!anchors.length && ind5m && ind5m.closedCandle) anchors.push(ind5m.closedCandle.low);

      const invalidation = anchors.length ? Math.min(...anchors) : entryPrice - slBuf;
      let slPrice = roundPrice(invalidation - slBuf * 0.4);
      let risk = entryPrice - slPrice;
      if (risk < minRisk) { slPrice = roundPrice(entryPrice - minRisk); risk = minRisk; }
      else if (risk > maxRisk) { slPrice = roundPrice(entryPrice - maxRisk); risk = maxRisk; }
      risk = roundPrice(entryPrice - slPrice);
      if (risk <= 10) return { valid: false, reason: 'SL masofasi juda kichik' };

      const pool = [];
      const pushTarget = (p, src) => {
        if (Number.isFinite(p) && p >= entryPrice + risk * targetMinRR) {
          pool.push({ price: roundPrice(p), src, rr: (p - entryPrice) / risk });
        }
      };
      if (smc15m) {
        (smc15m.equalHighs || []).forEach((e) => pushTarget(e.price, '15m EQH'));
        (smc15m.swingHighs || []).slice(-5).forEach((s) => pushTarget(s.price, '15m Swing High'));
        if (smc15m.sr && smc15m.sr.resistances) smc15m.sr.resistances.forEach((r) => pushTarget(r.price, '15m Res'));
      }
      if (smc1h) {
        (smc1h.equalHighs || []).forEach((e) => pushTarget(e.price, '1H EQH'));
        (smc1h.swingHighs || []).slice(-4).forEach((s) => pushTarget(s.price, '1H Swing High'));
      }
      if (fib && fib.valid) {
        pushTarget(fib.levels['0.000'], 'Fib 0.000');
        pushTarget(fib.ext1272, 'Fib 1.272');
      }

      pool.sort((a, b) => a.price - b.price);
      const validTpPool = pool.filter((t) => t.rr >= targetMinRR && t.rr <= maxTargetRR);
      const tpObj = validTpPool.length
        ? validTpPool[0]
        : { price: roundPrice(entryPrice + risk * targetMinRR), src: `Single TP (1:${targetMinRR.toFixed(1)})`, rr: targetMinRR };
      const rr = Math.max(targetMinRR, Number(((tpObj.price - entryPrice) / risk).toFixed(2)));
      const tpPrice = roundPrice(tpObj.price);
      return {
        valid: rr >= CONFIG.MIN_RR,
        slPrice,
        tpPrice,
        tp1Price: tpPrice,
        tp2Price: tpPrice,
        tp3Price: tpPrice,
        risk,
        rr,
        tpSource: tpObj.src,
        tpLevels: { tp: tpPrice }
      };
    }

    // SELL SIDE
    const anchors = [];
    if (st5.sweptHigh && st5.sweepHighPrice) anchors.push(st5.sweepHighPrice);
    if (st15.sweptHigh && st15.sweepHighPrice) anchors.push(st15.sweepHighPrice);
    if (smc5m && smc5m.swingHighs && smc5m.swingHighs.length) {
      const validSHs = smc5m.swingHighs.filter((s) => s.price > entryPrice);
      if (validSHs.length) anchors.push(validSHs[validSHs.length - 1].price);
    }
    if (obZone && obZone.high > entryPrice) anchors.push(obZone.high);
    if (!anchors.length && ind5m && ind5m.closedCandle) anchors.push(ind5m.closedCandle.high);

    const invalidation = anchors.length ? Math.max(...anchors) : entryPrice + slBuf;
    let slPrice = roundPrice(invalidation + slBuf * 0.4);
    let risk = slPrice - entryPrice;
    if (risk < minRisk) { slPrice = roundPrice(entryPrice + minRisk); risk = minRisk; }
    else if (risk > maxRisk) { slPrice = roundPrice(entryPrice + maxRisk); risk = maxRisk; }
    risk = roundPrice(slPrice - entryPrice);
    if (risk <= 10) return { valid: false, reason: 'SL masofasi juda kichik' };

    const pool = [];
    const pushTarget = (p, src) => {
      if (Number.isFinite(p) && p <= entryPrice - risk * targetMinRR) {
        pool.push({ price: roundPrice(p), src, rr: (entryPrice - p) / risk });
      }
    };
    if (smc15m) {
      (smc15m.equalLows || []).forEach((e) => pushTarget(e.price, '15m EQL'));
      (smc15m.swingLows || []).slice(-5).forEach((s) => pushTarget(s.price, '15m Swing Low'));
      if (smc15m.sr && smc15m.sr.supports) smc15m.sr.supports.forEach((s) => pushTarget(s.price, '15m Sup'));
    }
    if (smc1h) {
      (smc1h.equalLows || []).forEach((e) => pushTarget(e.price, '1H EQL'));
      (smc1h.swingLows || []).slice(-4).forEach((s) => pushTarget(s.price, '1H Swing Low'));
    }
    if (fib && fib.valid) {
      pushTarget(fib.levels['0.000'], 'Fib 0.000');
      pushTarget(fib.ext1272, 'Fib 1.272');
    }

    pool.sort((a, b) => b.price - a.price);
    const validTpPool = pool.filter((t) => t.rr >= targetMinRR && t.rr <= maxTargetRR);
    const tpObj = validTpPool.length
      ? validTpPool[0]
      : { price: roundPrice(entryPrice - risk * targetMinRR), src: `Single TP (1:${targetMinRR.toFixed(1)})`, rr: targetMinRR };
    const rr = Math.max(targetMinRR, Number(((entryPrice - tpObj.price) / risk).toFixed(2)));
    const tpPrice = roundPrice(tpObj.price);
    return {
      valid: rr >= CONFIG.MIN_RR,
      slPrice,
      tpPrice,
      tp1Price: tpPrice,
      tp2Price: tpPrice,
      tp3Price: tpPrice,
      risk,
      rr,
      tpSource: tpObj.src,
      tpLevels: { tp: tpPrice }
    };
  }

  /**
   * Computes Binance Futures Metrics score component (0..1) + directional bias note.
   */
  function scoreFuturesMetrics(side, fm) {
    if (!fm || !fm.available) return { ratio: 0.55, note: 'Futures metrika kutilyapti' };
    const isBuy = side === 'BUY';
    let r = 0.6;
    const notes = [];

    const fr = Number(fm.fundingRate || 0);
    if (fr >= CONFIG.FUNDING_EXTREME_HIGH) {
      if (isBuy) { r -= 0.35; notes.push(`Funding +${fm.fundingRatePct}% (Long squeeze xavfi)`); }
      else { r += 0.25; notes.push(`Funding +${fm.fundingRatePct}% (SELL afzalligi)`); }
    } else if (fr <= CONFIG.FUNDING_EXTREME_LOW) {
      if (!isBuy) { r -= 0.35; notes.push(`Funding ${fm.fundingRatePct}% (Short squeeze xavfi)`); }
      else { r += 0.25; notes.push(`Funding ${fm.fundingRatePct}% (BUY afzalligi)`); }
    }

    const oiChg = Number(fm.oiChangePct || 0);
    if (oiChg >= 0.15) {
      r += 0.2;
      notes.push(`OI +${oiChg.toFixed(2)}% (Trend tasdig‘i)`);
    } else if (oiChg <= -0.25) {
      r -= 0.1;
    }

    const longPct = Number(fm.longAccountPct || 50) / 100;
    if (longPct >= CONFIG.LS_CROWD_EXTREME) {
      if (isBuy) { r -= 0.25; notes.push(`L/S ${(longPct * 100).toFixed(0)}% Long (Olomon haddan tashqari)`); }
      else { r += 0.2; notes.push(`L/S ${(longPct * 100).toFixed(0)}% Long (Contrarian SELL)`); }
    } else if (longPct <= (1 - CONFIG.LS_CROWD_EXTREME)) {
      if (!isBuy) { r -= 0.25; notes.push(`L/S ${((1 - longPct) * 100).toFixed(0)}% Short (Olomon haddan tashqari)`); }
      else { r += 0.2; notes.push(`L/S ${((1 - longPct) * 100).toFixed(0)}% Short (Contrarian BUY)`); }
    }

    return { ratio: Math.max(0, Math.min(1, r)), note: notes.join(' • ') || 'Futures metrika neytral' };
  }

  function scoreNewsSentiment(side, newsObj) {
    if (!newsObj || !Number.isFinite(newsObj.sentimentScore)) {
      return { ratio: 0.5, score: 0, note: 'Yangiliklar sentiment: Neytral' };
    }
    const isBuy = side === 'BUY';
    const raw = Math.max(-10, Math.min(10, newsObj.sentimentScore));
    const aligned = isBuy ? raw : -raw;
    const ratio = Math.max(0, Math.min(1, 0.5 + aligned * 0.05));
    return {
      ratio,
      score: raw,
      note: `News Sentiment: ${raw >= 0 ? '+' : ''}${raw} (${newsObj.label || 'Neutral'})`
    };
  }

  function scoreFundamental(side, fund) {
    if (!fund || !Number.isFinite(Number(fund.fundamentalScore))) {
      return { ratio: 0.5, score: 0, note: 'Fundamental: Kutilyapti' };
    }
    const isBuy = side === 'BUY';
    const raw = Math.max(-10, Math.min(10, Number(fund.fundamentalScore) || 0));
    const aligned = isBuy ? raw : -raw;
    const ratio = Math.max(0, Math.min(1, 0.5 + aligned * 0.05));
    const fngTxt = Number.isFinite(fund.fngValue) ? `F&G ${fund.fngValue}` : 'F&G --';
    const domTxt = Number.isFinite(fund.btcDominancePct) ? `BTC.D ${Number(fund.btcDominancePct).toFixed(1)}%` : '';
    return {
      ratio,
      score: raw,
      note: `${fngTxt}${domTxt ? ' • ' + domTxt : ''} (${fund.bias || 'NEUTRAL'})`
    };
  }

  function evaluatePropSide(side, ctx, alignment, fib, options = {}) {
    const instCfg = getInstrumentConfig();
    const { currentPrice, candles5m, candles15m, ind5m, ind15m, ind1h, ind4h, smc5m, smc15m, smc1h, smc4h, spread } = ctx;
    const closed5 = ind5m && ind5m.closedCandle ? ind5m.closedCandle : (candles5m && candles5m.length ? candles5m[candles5m.length - 1] : null);
    const barTime = closed5 ? closed5.time : Math.floor(Date.now() / 1000);
    const sessionInfo = getBtcSessionInfo(barTime);
    const atr = Math.max((ind5m && ind5m.atr) || (currentPrice * 0.0012), 10);
    const fp = (ind5m && ind5m.footprint) || { rvol: 0, deltaPct: 0 };

    const parityMode = options.parityMode !== undefined ? Boolean(options.parityMode) : Boolean(CONFIG.BACKTEST_PARITY_MODE);
    // Macro High-Impact News (+/- 20 min) guard (disabled in strict Backtest Parity Mode)
    const macroBlocked = parityMode ? false : Boolean(ctx.macroNews && ctx.macroNews.macroGuardActive);
    const maxSpreadAllowed = currentPrice * (instCfg.maxSpreadPct || 0.0015);
    const effSpread = Number.isFinite(spread) ? spread : currentPrice * (instCfg.spreadPct || 0.00002);
    const spreadOk = effSpread <= maxSpreadAllowed;
    const atrOk = (atr / currentPrice) >= (instCfg.minAtrPct || 0.0005);

    // Pruned Sideways Chop: require BOTH 15m & 1H ADX + 1H ATR% >= 0.48%
    const minAdx15 = Number.isFinite(options.minAdx15) ? options.minAdx15 : (instCfg.minAdx15 || CONFIG.MIN_ADX_15M || 20);
    const minAdx1h = Number.isFinite(options.minAdx1h) ? options.minAdx1h : (instCfg.minAdx1h || CONFIG.MIN_ADX_1H || 21);
    const minAtr1hPct = Number.isFinite(options.minAtr1hPct) ? options.minAtr1hPct : (instCfg.minAtr1hPct || CONFIG.MIN_ATR_1H_PCT || 0.48);
    const adx15 = ind15m ? ind15m.adx : null;
    const adx1h = ind1h ? ind1h.adx : null;
    const atr1hPct = ind1h && ind1h.atr && currentPrice > 0 ? (ind1h.atr / currentPrice) * 100 : null;
    const adxOk = (adx15 === null || adx15 >= minAdx15) && (adx1h === null || adx1h >= minAdx1h);
    const atr1hOk = atr1hPct === null || atr1hPct >= minAtr1hPct;

    const isBuy = side === 'BUY';
    const trend4hOk = isBuy ? alignment.t4h.direction === 'BULLISH' : alignment.t4h.direction === 'BEARISH';
    const trend1hOk = isBuy ? alignment.t1h.direction === 'BULLISH' : alignment.t1h.direction === 'BEARISH';
    const htfAligned = alignment.allowedSide === side;

    // Fast 4H EMA20/50 + DI directional alignment (prevents counter-regime lag SLs)
    const ema4h20Aligned = ind4h && ind4h.ema20 !== null && ind4h.ema50 !== null
      ? (isBuy ? ind4h.ema20 > ind4h.ema50 && currentPrice > ind4h.ema20 : ind4h.ema20 < ind4h.ema50 && currentPrice < ind4h.ema20)
      : true;
    const di4hOk = ind4h && ind4h.plusDi !== null && ind4h.minusDi !== null
      ? (isBuy ? ind4h.plusDi > ind4h.minusDi : ind4h.minusDi > ind4h.plusDi)
      : true;
    const di1hOk = ind1h && ind1h.plusDi !== null && ind1h.minusDi !== null
      ? (isBuy ? ind1h.plusDi > ind1h.minusDi : ind1h.minusDi > ind1h.plusDi)
      : true;
    const trend15Aligned = ind15m ? (isBuy ? ind15m.trend === 'BULLISH' : ind15m.trend === 'BEARISH') : true;

    const ms15 = (smc15m && smc15m.marketStructure) || {};
    const ms1h = (smc1h && smc1h.marketStructure) || {};
    const ms4h = (smc4h && smc4h.marketStructure) || {};
    const structureOk = isBuy
      ? (ms4h.hasHH && ms4h.hasHL) || (ms1h.hasHH && ms1h.hasHL) || (ms15.hasHH && ms15.hasHL) || alignment.t1h.structBull || alignment.t4h.structBull
      : (ms4h.hasLH && ms4h.hasLL) || (ms1h.hasLH && ms1h.hasLL) || (ms15.hasLH && ms15.hasLL) || alignment.t1h.structBear || alignment.t4h.structBear;

    const pb15 = (smc15m && smc15m.pullback) || {};
    const pullback15Ok = isBuy ? Boolean(pb15.bullishPullback) : Boolean(pb15.bearishPullback);

    const st5 = (smc5m && smc5m.structure) || {};
    const st15 = (smc15m && smc15m.structure) || {};
    const choch5Ok = isBuy
      ? Boolean(st5.chochBull || st5.bosBull || (alignment.htfQuality >= 0.85 && st15.bosBull))
      : Boolean(st5.chochBear || st5.bosBear || (alignment.htfQuality >= 0.85 && st15.bosBear));
    const bos5Ok = isBuy ? Boolean(st5.bosBull || st15.bosBull) : Boolean(st5.bosBear || st15.bosBear);
    const sweepOk = isBuy ? Boolean(st5.sweptLow || st15.sweptLow) : Boolean(st5.sweptHigh || st15.sweptHigh);

    const obs5 = isBuy ? (smc5m && smc5m.bullishOBs) || [] : (smc5m && smc5m.bearishOBs) || [];
    const obs15 = isBuy ? (smc15m && smc15m.bullishOBs) || [] : (smc15m && smc15m.bearishOBs) || [];
    const obs1h = isBuy ? (smc1h && smc1h.bullishOBs) || [] : (smc1h && smc1h.bearishOBs) || [];
    const fvgs5 = isBuy ? (smc5m && smc5m.bullishFVGs) || [] : (smc5m && smc5m.bearishFVGs) || [];
    const fvgs15 = isBuy ? (smc15m && smc15m.bullishFVGs) || [] : (smc15m && smc15m.bearishFVGs) || [];
    const fvgs1h = isBuy ? (smc1h && smc1h.bullishFVGs) || [] : (smc1h && smc1h.bearishFVGs) || [];

    const nearZone = (z) => z && currentPrice >= z.low - atr * 3.5 && currentPrice <= z.high + atr * 3.5;
    const nearHtfZone = (z) => z && currentPrice >= z.low - atr * 5.0 && currentPrice <= z.high + atr * 5.0;
    const obZone = obs5.slice().reverse().find(nearZone) || obs15.slice().reverse().find(nearZone) || obs1h.slice().reverse().find(nearHtfZone) || obs5[obs5.length - 1] || obs15[obs15.length - 1] || null;
    const fvgZone = fvgs5.slice().reverse().find(nearZone) || fvgs15.slice().reverse().find(nearZone) || fvgs1h.slice().reverse().find(nearHtfZone) || fvgs5[fvgs5.length - 1] || fvgs15[fvgs15.length - 1] || null;

    const obConfirmed = Boolean(obs5.some(nearZone) || obs15.some(nearZone) || obs1h.some(nearHtfZone));
    const fvgConfirmed = Boolean(fvgs5.some(nearZone) || fvgs15.some(nearZone) || fvgs1h.some(nearHtfZone));
    const obOrFvgOk = obConfirmed || fvgConfirmed;

    const rsi5 = ind5m ? ind5m.rsi : null;
    const rsi15 = ind15m ? ind15m.rsi : null;
    const rsiOk = rsi5 === null
      ? false
      : isBuy
        ? rsi5 >= 38 && rsi5 <= 60 && (rsi15 === null || rsi15 <= 70)
        : rsi5 >= 35 && rsi5 <= 66 && (rsi15 === null || rsi15 >= 32);

    const minRvol = Number.isFinite(options.minRvol) ? options.minRvol : (instCfg.minRvol || CONFIG.MIN_RVOL_MANDATORY);
    const minDelta = Number.isFinite(options.minDelta) ? options.minDelta : (instCfg.minDelta || CONFIG.MIN_DELTA_MANDATORY);
    const rvolOk = fp.rvol >= minRvol;
    const deltaOk = isBuy ? fp.deltaPct >= minDelta : fp.deltaPct <= -minDelta;
    const flowOk = deltaOk && rvolOk;

    const ema15Aligned = ind15m && ind15m.ema50 !== null && ind15m.ema200 !== null
      ? (isBuy ? ind15m.ema50 > ind15m.ema200 : ind15m.ema50 < ind15m.ema200)
      : true;

    const orderMode = options.orderMode || CONFIG.DEFAULT_ORDER_MODE || 'AUTO';
    const { orderType, entryPrice } = selectOrderTypeAndEntry(side, ctx, instCfg, obZone, fvgZone, fib, orderMode);

    // Cluster Analysis: POC/VA positioning, Absorption, Imbalance & HVN Wall blocker
    const cluster = ctx.cluster || (ClusterAnalysis ? ClusterAnalysis.analyzeClusters(candles5m, candles15m, entryPrice, atr) : null);
    const hvnWallBlocked = cluster ? (isBuy ? Boolean(cluster.hvnWallAbove) : Boolean(cluster.hvnWallBelow)) : false;
    const clusterBiasRatio = cluster ? (isBuy ? cluster.bullScore : cluster.bearScore) : 0.55;
    const clusterAbsOrImb = cluster ? (isBuy ? (cluster.bullAbsorption || cluster.buyClusterImbalance) : (cluster.bearAbsorption || cluster.sellClusterImbalance)) : false;
    const clusterOk = !hvnWallBlocked;

    const fibInOte = Boolean((fib && fib.valid && fib.inOte) || (smc15m && (isBuy ? smc15m.ote.inDiscountOte : smc15m.ote.inPremiumOte)));
    const close5EmaAligned = closed5 && ind5m && ind5m.ema50 !== null
      ? (isBuy ? closed5.close >= ind5m.ema50 : closed5.close <= ind5m.ema50)
      : true;

    // Closed 5m previous candle for CVD Bounce confirmation
    let prev5 = null;
    if (candles5m && candles5m.length >= 2) {
      if (!closed5) prev5 = candles5m[candles5m.length - 2];
      else {
        for (let idx = candles5m.length - 1; idx >= 1; idx--) {
          if (candles5m[idx].time <= closed5.time) { prev5 = candles5m[idx - 1]; break; }
        }
      }
    }
    const dirDelta = isBuy ? fp.deltaPct : -fp.deltaPct;
    const dirSign = isBuy ? 1 : -1;
    const st15Dir = ind15m && ind15m.supertrendDir ? ind15m.supertrendDir : 0;
    const st1hDir = ind1h && ind1h.supertrendDir ? ind1h.supertrendDir : 0;
    const stAligned = st15Dir === dirSign && st1hDir === dirSign;
    const nearEma15 = ind15m && ind15m.ema20 && ind15m.atr ? Math.abs(currentPrice - ind15m.ema20) <= ind15m.atr * 1.2 : false;
    const nearVwap5 = ind5m && ind5m.vwap ? Math.abs(currentPrice - ind5m.vwap) / ind5m.vwap <= 0.0055 : false;
    const cvdBounce = Boolean(
      closed5 && prev5 &&
      (isBuy ? (closed5.close > prev5.high && (prev5.deltaPct || 0) < 14) : (closed5.close < prev5.low && (prev5.deltaPct || 0) > -14))
    );
    const rsiQuantOk = rsi5 === null
      ? false
      : isBuy
        ? rsi5 >= 40 && rsi5 <= 63 && (rsi15 === null || rsi15 <= 70)
        : rsi5 >= 37 && rsi5 <= 60 && (rsi15 === null || rsi15 >= 30);

    // Validated High-WR Setups + 3 Top Borrowed Quant Strategies (C2 Portfolio >=71% WR)
    const ema4hOk = ema4h20Aligned || (isBuy ? alignment.t4h.stBull : alignment.t4h.stBear);
    const regimeOk = htfAligned && trend15Aligned && ema4hOk && di4hOk && di1hOk && !hvnWallBlocked;
    const setupMtfSniper = regimeOk && ema15Aligned && close5EmaAligned && obConfirmed && pullback15Ok && choch5Ok && rsiOk && flowOk;
    const setupFibOteOb = regimeOk && ema15Aligned && fibInOte && obConfirmed && choch5Ok && rsiOk && flowOk;
    const setupClusterAbs = regimeOk && stAligned && clusterAbsOrImb && (adx15 !== null && adx15 >= 24) && obOrFvgOk && choch5Ok && flowOk;
    const setupStEmaPullback = regimeOk && stAligned && choch5Ok && nearEma15 && rsiQuantOk && rvolOk && dirDelta >= 12;
    const setupStVwapCvd = regimeOk && stAligned && nearVwap5 && cvdBounce && rsiQuantOk && rvolOk && dirDelta >= 14;
    const setupClusterPocCvd = regimeOk && stAligned && Boolean(
      cluster && ((isBuy && cluster.nearValOrPoc && cluster.bullScore >= 0.65) || (!isBuy && cluster.nearVahOrPoc && cluster.bearScore >= 0.65))
    ) && cvdBounce && rsiQuantOk && rvolOk;
    const setupBreakoutStop = orderMode === 'ALL' && regimeOk && String(orderType).includes('STOP') && (bos5Ok || choch5Ok) && flowOk && fp.rvol >= 1.15 && rsiOk;

    const enabledSetups = Array.isArray(options.enabledSetups) ? options.enabledSetups : null;
    const disabledSetups = Array.isArray(options.disabledSetups) ? options.disabledSetups : [];
    const allowSetup = (name) => (!enabledSetups || enabledSetups.includes(name)) && !disabledSetups.includes(name);

    const matchedSetups = [];
    if (allowSetup('MTF_SNIPER') && setupMtfSniper) matchedSetups.push('MTF_SNIPER');
    if (allowSetup('CLUSTER_POC_CVD') && setupClusterPocCvd) matchedSetups.push('CLUSTER_POC_CVD');
    if (allowSetup('ST_VWAP_CVD') && setupStVwapCvd) matchedSetups.push('ST_VWAP_CVD');
    if (allowSetup('ST_EMA_PULLBACK') && setupStEmaPullback) matchedSetups.push('ST_EMA_PULLBACK');
    if (enabledSetups && enabledSetups.includes('FIB_OTE_OB') && setupFibOteOb) matchedSetups.push('FIB_OTE_OB');
    if (allowSetup('CLUSTER_ABS') && setupClusterAbs) matchedSetups.push('CLUSTER_ABS');
    if (allowSetup('BREAKOUT_STOP') && setupBreakoutStop) matchedSetups.push('BREAKOUT_STOP');

    const primarySetup = matchedSetups[0] || null;
    const anySetupMatched = Boolean(primarySetup);

    const futEval = scoreFuturesMetrics(side, parityMode ? null : ctx.futuresMetrics);
    const newsEval = scoreNewsSentiment(side, parityMode ? null : ctx.cryptoNews);
    const fundEval = scoreFundamental(side, parityMode ? null : ctx.fundamental);

    const ratios = {
      trend4h: trend4hOk ? (alignment.t4h.emaAligned && alignment.t4h.structureAligned ? 1 : 0.88) : (alignment.t4h.stBull || alignment.t4h.stBear ? 0.85 : 0),
      trend1h: trend1hOk ? (alignment.t1h.emaAligned && alignment.t1h.structureAligned ? 1 : 0.88) : (alignment.t1h.stBull || alignment.t1h.stBear ? 0.85 : 0),
      setup15m: pullback15Ok && trend15Aligned ? 1 : (stAligned || fibInOte ? 0.78 : 0.3),
      entry5m: choch5Ok ? (bos5Ok ? 1 : 0.88) : (cvdBounce ? 0.86 : 0.25),
      fib: fib && fib.valid ? (fib.inZone618_705 ? 1 : fib.inZone50_618 ? 0.88 : fib.inOte ? 0.75 : 0.35) : 0.3,
      ote: fibInOte ? (fib && (fib.obConfluence || fib.fvgConfluence) ? 1 : 0.8) : 0.25,
      ob: obConfirmed ? 1 : (obZone ? 0.45 : 0.1),
      fvg: fvgConfirmed ? 1 : (fvgZone ? 0.45 : 0.1),
      chochBos: bos5Ok && choch5Ok ? 1 : choch5Ok ? 0.85 : (cvdBounce ? 0.75 : 0.2),
      cluster: clusterOk ? clusterBiasRatio : 0.05,
      deltaRvol: flowOk ? (Math.abs(fp.deltaPct) >= 28 && fp.rvol >= 1.05 ? 1 : 0.85) : 0.1,
      rsi: (rsiOk || rsiQuantOk) ? 1 : 0.2,
      futuresMetrics: futEval.ratio,
      newsSentiment: newsEval.ratio,
      fundamental: fundEval.ratio
    };

    const { score: rawScore, breakdown } = computeWeightedScore(ratios, options.scoreWeights);
    const confluenceBonus = matchedSetups.length >= 3 ? 6 : matchedSetups.length === 2 ? 3 : 0;
    const boostedScore = Math.min(100, rawScore + confluenceBonus);

    // Dynamic Trend-Strength TP scaling & Adaptive Smart BE (prevents premature BE on strong impulses)
    const adxMin = Math.min(adx15 !== null ? adx15 : 20, adx1h !== null ? adx1h : 20);
    const isSuperTrend = ((adxMin >= 27 && boostedScore >= 83) || boostedScore >= 89) && options.dynamicTp !== false;
    const isStrongTrend = (adxMin >= 25 && boostedScore >= 80) && options.dynamicTp !== false;
    const baseTpRR = Math.max(CONFIG.MIN_RR || 2.0, Number(options.tpRR) || 2.0);
    const dynTpRR = isSuperTrend ? Math.max(baseTpRR, 2.60) : isStrongTrend ? Math.max(baseTpRR, 2.25) : baseTpRR;
    const adaptiveBeTriggerR = isSuperTrend ? (CONFIG.BE_TRIGGER_SUPER_R || 0.96) : isStrongTrend ? 0.85 : (CONFIG.BE_TRIGGER_R || 0.78);
    const levels = buildStructuralLevels(side, entryPrice, ctx, instCfg, obZone, fib, { ...options, tpRR: dynTpRR });

    const blockWeekend = options.blockWeekend !== undefined ? Boolean(options.blockWeekend) : (CONFIG.WEEKEND_BLOCK_TRADING !== false);
    const weekendBlocked = blockWeekend && sessionInfo.isWeekend;
    const buyLimitMinScore = Number.isFinite(options.buyLimitMinScore) ? options.buyLimitMinScore : (CONFIG.BUY_LIMIT_MIN_SCORE || 80);
    const buyLimitGateOk = orderType !== 'BUY LIMIT' || boostedScore >= buyLimitMinScore;
    const clusterAbsScoreOk = primarySetup !== 'CLUSTER_ABS' || matchedSetups.length > 1 || boostedScore >= 80;

    const mandatoryOk =
      !weekendBlocked &&
      !macroBlocked &&
      spreadOk &&
      atrOk &&
      adxOk &&
      atr1hOk &&
      htfAligned &&
      clusterOk &&
      anySetupMatched &&
      buyLimitGateOk &&
      clusterAbsScoreOk &&
      levels.valid;

    const finalScore = mandatoryOk ? boostedScore : Math.min(68, boostedScore);
    const tier = finalScore >= CONFIG.STRONG_SIGNAL_SCORE ? 'STRONG' : finalScore >= CONFIG.MIN_SIGNAL_SCORE ? 'QUALITY' : 'NO_TRADE';
    const tierLabel = tier === 'STRONG' ? 'STRONG SIGNAL ★' : tier === 'QUALITY' ? 'QUALITY SIGNAL' : 'NO TRADE';

    const factors = [];
    if (primarySetup) factors.push(primarySetup);
    if (isSuperTrend) factors.push(`SuperTrend TP 1:${levels.rr}`);
    if (trend4hOk) factors.push(`4H ${alignment.t4h.direction}`);
    if (trend1hOk) factors.push(`1H ${alignment.t1h.direction}`);
    if (pullback15Ok) factors.push('15M Pullback');
    if (fibInOte) factors.push(`OTE (${fib && fib.valid ? fib.ratioPct + '%' : '15m'})`);
    if (obConfirmed) factors.push(isBuy ? 'Bull OB' : 'Bear OB');
    if (fvgConfirmed) factors.push(isBuy ? 'Bull FVG' : 'Bear FVG');
    if (choch5Ok) factors.push(bos5Ok ? '5M BOS+CHOCH' : '5M CHOCH');
    if (cluster) factors.push(`Klaster POC ${cluster.poc.toFixed(0)}${clusterAbsOrImb ? ' + Absorbsiya' : ''}`);
    if (adx15 !== null && adx1h !== null) factors.push(`ADX ${adx15.toFixed(0)}/${adx1h.toFixed(0)}`);
    if (rvolOk) factors.push(`RVOL ${fp.rvol.toFixed(1)}x`);
    if (ctx.futuresMetrics && ctx.futuresMetrics.available) factors.push(futEval.note);
    if (ctx.cryptoNews && Number.isFinite(ctx.cryptoNews.sentimentScore)) factors.push(newsEval.note);
    if (ctx.fundamental && Number.isFinite(Number(ctx.fundamental.fundamentalScore))) factors.push(fundEval.note);

    const failedGates = [];
    if (weekendBlocked) failedGates.push('Shanba–Yakshanba (Weekend): Savdo Yopilgan');
    if (macroBlocked) failedGates.push(ctx.macroNews.guardReason || 'Yangilik kutilmoqda (±20 daq)');
    if (!adxOk) failedGates.push(`ADX 15m/1h < ${minAdx15}/${minAdx1h} (Flet/Chop)`);
    if (!atr1hOk) failedGates.push(`1H Volatillik past (< ${minAtr1hPct}%)`);
    if (hvnWallBlocked) failedGates.push('Klaster HVN devori qarshisida');
    if (!spreadOk) failedGates.push(`Spred baland ($${effSpread.toFixed(2)})`);
    if (!htfAligned) failedGates.push(alignment.statusReason);
    if (htfAligned && (!ema4hOk || !di4hOk || !di1hOk || !trend15Aligned)) failedGates.push('4H/1H DI yoki 15M trend tasdig‘i kutilmoqda');
    if (!rvolOk) failedGates.push(`RVOL past (< ${minRvol}x)`);
    if (!anySetupMatched) failedGates.push('Setup shartlari (OB/Klaster/CHOCH) to‘liq emas');
    if (!buyLimitGateOk) failedGates.push(`BUY LIMIT uchun ball < ${buyLimitMinScore}%`);
    if (!clusterAbsScoreOk) failedGates.push('Klaster Absorbsiya ball < 80%');
    if (!levels.valid) failedGates.push(levels.reason || 'RR < 1:2');

    return {
      instrument: 'BTCUSDT',
      side,
      orderType,
      isWeekend: sessionInfo.isWeekend,
      weekendBlocked,
      sessionName: sessionInfo.name,
      setupType: primarySetup || 'NONE',
      matchedSetups,
      score: finalScore,
      rawScore,
      confidence: finalScore,
      tier,
      tierLabel,
      mandatoryOk,
      macroBlocked,
      adaptiveBeTriggerR,
      trendPower: isSuperTrend ? 'SUPER' : isStrongTrend ? 'STRONG' : 'NORMAL',
      adxOk,
      atr1hOk,
      clusterOk,
      spreadOk,
      htfAligned,
      structureOk,
      pullback15Ok,
      choch5Ok,
      bos5Ok,
      sweepOk,
      obConfirmed,
      fvgConfirmed,
      rsiOk,
      deltaOk,
      rvolOk,
      breakdown,
      factors,
      failedGates,
      entryPrice,
      slPrice: levels.valid ? levels.slPrice : roundPrice(isBuy ? entryPrice - atr * 2.2 : entryPrice + atr * 2.2),
      tpPrice: levels.valid ? levels.tpPrice : roundPrice(isBuy ? entryPrice + atr * 4.4 : entryPrice - atr * 4.4),
      tp1Price: levels.valid ? levels.tpPrice : roundPrice(isBuy ? entryPrice + atr * 4.4 : entryPrice - atr * 4.4),
      tp2Price: levels.valid ? levels.tpPrice : roundPrice(isBuy ? entryPrice + atr * 4.4 : entryPrice - atr * 4.4),
      tp3Price: levels.valid ? levels.tpPrice : roundPrice(isBuy ? entryPrice + atr * 4.4 : entryPrice - atr * 4.4),
      tpLevels: levels.tpLevels || {},
      tpSource: levels.tpSource || 'Structure',
      rr: levels.valid ? levels.rr : 2.0,
      reason: factors.join(' • '),
      footprint: fp,
      structure: st5,
      clusterSnapshot: cluster ? {
        poc: cluster.poc,
        vah: cluster.vah,
        val: cluster.val,
        bias: cluster.bias,
        bullAbsorption: cluster.bullAbsorption,
        bearAbsorption: cluster.bearAbsorption,
        buyClusterImbalance: cluster.buyClusterImbalance,
        sellClusterImbalance: cluster.sellClusterImbalance,
        hvnWallBlocked,
        summary: cluster.summary
      } : null,
      fibSnapshot: fib && fib.valid ? {
        anchorSource: fib.anchorSource,
        ratioPct: fib.ratioPct,
        inOte: fib.inOte,
        inZone618_705: fib.inZone618_705,
        nearestLevel: fib.nearestLevel ? fib.nearestLevel.label : '--',
        obConfluence: fib.obConfluence,
        fvgConfluence: fib.fvgConfluence
      } : null,
      contextSnapshot: {
        instrument: 'BTCUSDT',
        setupType: primarySetup || 'NONE',
        trend4h: alignment.t4h.direction,
        trend1h: alignment.t1h.direction,
        setup15m: pullback15Ok ? 'Pullback ✓' : 'No Pullback',
        entry5m: choch5Ok ? (bos5Ok ? 'BOS+CHOCH ✓' : 'CHOCH ✓') : 'Wait',
        rsi5: rsi5 !== null ? Number(rsi5.toFixed(1)) : null,
        rsi15: rsi15 !== null ? Number(rsi15.toFixed(1)) : null,
        adx15: adx15 !== null ? Number(adx15.toFixed(1)) : null,
        adx1h: adx1h !== null ? Number(adx1h.toFixed(1)) : null,
        atr1hPct: atr1hPct !== null ? Number(atr1hPct.toFixed(2)) : null,
        fibLevel: fib && fib.valid && fib.nearestLevel ? `${fib.nearestLevel.label} (${fib.ratioPct}%)` : '--',
        oteState: fib && fib.inZone618_705 ? 'Golden OTE (0.618-0.705)' : fibInOte ? 'OTE (0.382-0.786)' : 'Outside OTE',
        obFvg: obConfirmed && fvgConfirmed ? 'OB + FVG' : obConfirmed ? 'OB' : fvgConfirmed ? 'FVG' : 'None',
        chochBos: bos5Ok ? 'BOS + CHOCH' : choch5Ok ? 'CHOCH' : 'None',
        sweep: sweepOk ? 'Swept ✓' : 'No Sweep',
        clusterSummary: cluster ? cluster.summary : '--',
        deltaPct: Number(fp.deltaPct.toFixed(1)),
        rvol: Number(fp.rvol.toFixed(2)),
        spread: Number(effSpread.toFixed(2)),
        atr: Number(atr.toFixed(2)),
        fundingRatePct: ctx.futuresMetrics ? ctx.futuresMetrics.fundingRatePct : null,
        newsSentimentScore: ctx.cryptoNews ? ctx.cryptoNews.sentimentScore : 0,
        fundamentalBias: ctx.fundamental ? ctx.fundamental.bias : 'NEUTRAL',
        fngValue: ctx.fundamental ? ctx.fundamental.fngValue : null,
        btcDominancePct: ctx.fundamental ? ctx.fundamental.btcDominancePct : null,
        supertrendAligned: stAligned
      }
    };
  }

  function evaluateLegacySignal(ctx, options = {}) {
    const instCfg = getInstrumentConfig();
    const { currentPrice, candles5m, ind5m, ind15m, ind1h, smc5m, smc15m } = ctx;
    const n5 = candles5m ? candles5m.length : 0;
    const bar = n5 ? candles5m[n5 - 1] : null;
    const prevBar = n5 >= 2 ? candles5m[n5 - 2] : null;
    const barTime = bar ? bar.time : Math.floor(Date.now() / 1000);
    const atr = Math.max((ind5m && ind5m.atr) || (currentPrice * 0.0012), 10);
    const fp = (ind5m && ind5m.footprint) || { rvol: 0, deltaPct: 0 };
    const st = (smc5m && smc5m.structure) || {};
    const ote15 = smc15m ? smc15m.ote : null;
    const atrOk = (atr / currentPrice) >= 0.00025;
    const rvolOk = fp.rvol >= 0.95;

    const evalSide = (side) => {
      const isBuy = side === 'BUY';
      const trend15Ok = isBuy
        ? ind15m && ind15m.ema20 > ind15m.ema50 && ind15m.ema50Slope > 0 && currentPrice > ind15m.ema200
        : ind15m && ind15m.ema20 < ind15m.ema50 && ind15m.ema50Slope < 0 && currentPrice < ind15m.ema200;
      const chochOk = isBuy ? Boolean(st.chochBull) : Boolean(st.chochBear);
      const deltaOk = isBuy ? fp.deltaPct >= 35 : fp.deltaPct <= -35;
      let score = 0;
      if (trend15Ok) score += 26;
      if (chochOk) score += 18;
      if (isBuy ? st.sweptLow : st.sweptHigh) score += 18;
      if (ote15 && (isBuy ? ote15.inDiscountOte : ote15.inPremiumOte)) score += 12;
      if (ind1h && (isBuy ? ind1h.ema50 > ind1h.ema200 : ind1h.ema50 < ind1h.ema200)) score += 5;
      if (Math.abs(fp.deltaPct) >= 50) score += 10;
      if (fp.rvol >= 1.2) score += 8;
      const mandatoryOk = atrOk && trend15Ok && chochOk && deltaOk && rvolOk;
      if (!mandatoryOk) score = Math.min(60, score);

      const slAnchor = isBuy
        ? (st.sweptLow ? st.sweepLowPrice : Math.min(bar ? bar.low : currentPrice, prevBar ? prevBar.low : currentPrice))
        : (st.sweptHigh ? st.sweepHighPrice : Math.max(bar ? bar.high : currentPrice, prevBar ? prevBar.high : currentPrice));
      const slPrice = roundPrice(isBuy ? slAnchor - atr * 1.2 : slAnchor + atr * 1.2);
      const entryPrice = roundPrice(isBuy ? currentPrice - Math.max(5, (currentPrice - slAnchor) * 0.25) : currentPrice + Math.max(5, (slAnchor - currentPrice) * 0.25));
      const risk = Math.max(20, Math.abs(entryPrice - slPrice));
      const rr = score >= 76 ? 3.0 : 2.0;
      const tpPrice = roundPrice(isBuy ? entryPrice + risk * rr : entryPrice - risk * rr);

      return {
        instrument: 'BTCUSDT', side, setupType: 'LEGACY_15M', orderType: isBuy ? 'BUY LIMIT' : 'SELL LIMIT',
        score, confidence: score, mandatoryOk, entryPrice, slPrice, tpPrice, tp1Price: tpPrice, tp2Price: tpPrice, tp3Price: tpPrice, rr, reason: 'Legacy 15m+5m'
      };
    };

    const buy = evalSide('BUY');
    const sell = evalSide('SELL');
    const best = buy.score >= sell.score ? buy : sell;
    if (!best.mandatoryOk || best.score < 65) return { activeSignal: null, bestCandidate: best };
    return {
      activeSignal: { ...best, id: `LEG_${instCfg.id || 'BTCUSDT'}_${best.side}_${barTime}_${Math.round(best.entryPrice)}`, barTime },
      bestCandidate: best
    };
  }

  function generateSignal(ctx, options = {}) {
    if (!ctx || !ctx.currentPrice || !ctx.ind15m || !ctx.smc15m) {
      return { activeSignal: null, bestCandidate: null, alignment: null, fib: null };
    }
    if (options.strategyMode === 'legacy') {
      return evaluateLegacySignal(ctx, options);
    }

    const alignment = analyzeMultiTimeframeAlignment(ctx);
    const fibDir = alignment.allowedSide === 'SELL' ? 'BEARISH' : alignment.allowedSide === 'BUY' ? 'BULLISH' : (alignment.t4h.direction === 'BEARISH' ? 'BEARISH' : 'BULLISH');
    const fib = Fibonacci.analyzeFibonacci({
      candles4h: ctx.candles4h,
      candles1h: ctx.candles1h,
      candles15m: ctx.candles15m,
      trendDirection: fibDir,
      currentPrice: ctx.currentPrice,
      smc15m: ctx.smc15m,
      atr: (ctx.ind1h && ctx.ind1h.atr) || (ctx.ind15m && ctx.ind15m.atr) || 50
    });

    const minScore = options.minScore || CONFIG.MIN_SIGNAL_SCORE;
    const maxScore = options.maxScore || 100;

    let buyEval = null;
    let sellEval = null;
    if (alignment.allowedSide === 'BUY') {
      buyEval = evaluatePropSide('BUY', ctx, alignment, fib, options);
    } else if (alignment.allowedSide === 'SELL') {
      sellEval = evaluatePropSide('SELL', ctx, alignment, fib, options);
    } else {
      buyEval = evaluatePropSide('BUY', ctx, alignment, fib, options);
      sellEval = evaluatePropSide('SELL', ctx, alignment, fib, options);
    }

    const bestCandidate = buyEval && (!sellEval || buyEval.score >= sellEval.score) ? buyEval : sellEval;
    if (!alignment.allowedSide || !bestCandidate || !bestCandidate.mandatoryOk || bestCandidate.score < minScore || bestCandidate.score > maxScore) {
      return { activeSignal: null, bestCandidate, alignment, fib };
    }

    const closed5 = ctx.ind5m && ctx.ind5m.closedCandle ? ctx.ind5m.closedCandle : null;
    const barTime = closed5 ? closed5.time : Math.floor(Date.now() / 1000);
    const atr = Math.max((ctx.ind5m && ctx.ind5m.atr) || (ctx.currentPrice * 0.001), 10);
    const zoneBucket = Math.round(bestCandidate.entryPrice / atr);
    const setupKey = `BTCUSDT_${bestCandidate.side}_${bestCandidate.setupType}_${zoneBucket}`;

    return {
      activeSignal: {
        ...bestCandidate,
        id: `BTCUSDT_${bestCandidate.side}_${bestCandidate.orderType.replace(/\s+/g, '')}_${barTime}_${zoneBucket}`,
        setupKey,
        barTime,
        timestamp: Date.now()
      },
      bestCandidate,
      alignment,
      fib
    };
  }

  XauApp.Signals = {
    generateSignal,
    evaluateLegacySignal,
    analyzeMultiTimeframeAlignment,
    getInstrumentConfig,
    getBtcSessionInfo,
    isInstrumentSessionOpen
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = XauApp.Signals;
  }
})(typeof window !== 'undefined' ? window : globalThis);
