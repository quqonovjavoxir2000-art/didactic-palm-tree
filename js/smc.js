(function (global) {
  'use strict';

  const XauApp = (global.XauApp = global.XauApp || {});
  if (!XauApp.CONFIG && typeof require === 'function') {
    require('./config.js');
  }
  if (!XauApp.Indicators && typeof require === 'function') {
    require('./indicators.js');
  }
  const { CONFIG, Indicators } = XauApp;

  function findSwings(candles, lookback = CONFIG.SWING_LOOKBACK) {
    const swingHighs = [];
    const swingLows = [];

    for (let i = lookback; i < candles.length - lookback; i++) {
      let isHigh = true;
      let isLow = true;
      for (let j = i - lookback; j <= i + lookback; j++) {
        if (j === i) continue;
        if (candles[j].high >= candles[i].high) isHigh = false;
        if (candles[j].low <= candles[i].low) isLow = false;
        if (!isHigh && !isLow) break;
      }
      if (isHigh) swingHighs.push({ index: i, time: candles[i].time, price: candles[i].high });
      if (isLow) swingLows.push({ index: i, time: candles[i].time, price: candles[i].low });
    }

    return { swingHighs, swingLows };
  }

  /**
   * Detects HH/HL (Bullish Market Structure) vs LH/LL (Bearish Market Structure).
   */
  function analyzeMarketStructure(swingHighs, swingLows, closedCandles) {
    const nH = swingHighs.length;
    const nL = swingLows.length;
    const lastClose = closedCandles.length ? closedCandles[closedCandles.length - 1].close : 0;

    const latestSH = nH >= 1 ? swingHighs[nH - 1] : null;
    const prevSH = nH >= 2 ? swingHighs[nH - 2] : null;
    const latestSL = nL >= 1 ? swingLows[nL - 1] : null;
    const prevSL = nL >= 2 ? swingLows[nL - 2] : null;

    const hasHH = Boolean(latestSH && prevSH && latestSH.price > prevSH.price);
    const hasHL = Boolean(latestSL && prevSL && latestSL.price > prevSL.price);
    const hasLH = Boolean(latestSH && prevSH && latestSH.price < prevSH.price);
    const hasLL = Boolean(latestSL && prevSL && latestSL.price < prevSL.price);

    let structureTrend = 'NEUTRAL';
    if (hasHH && hasHL) structureTrend = 'BULLISH';
    else if (hasLH && hasLL) structureTrend = 'BEARISH';
    else if (latestSH && lastClose > latestSH.price && (!latestSL || !prevSL || latestSL.price >= prevSL.price)) {
      structureTrend = 'BULLISH';
    } else if (latestSL && lastClose < latestSL.price && (!latestSH || !prevSH || latestSH.price <= prevSH.price)) {
      structureTrend = 'BEARISH';
    }

    return {
      hasHH,
      hasHL,
      hasLH,
      hasLL,
      latestSH,
      prevSH,
      latestSL,
      prevSL,
      structureTrend,
      label: hasHH && hasHL ? 'HH + HL' : hasLH && hasLL ? 'LH + LL' : structureTrend
    };
  }

  /**
   * Detects Equal Highs (EQH) and Equal Lows (EQL) resting liquidity pools.
   */
  function detectEqualLiquidity(swingHighs, swingLows, atr) {
    const tol = Math.max((atr || 1) * 0.25, 0.35);
    const equalHighs = [];
    const equalLows = [];

    const recentH = swingHighs.slice(-12);
    for (let i = 0; i < recentH.length; i++) {
      for (let j = i + 1; j < recentH.length; j++) {
        if (Math.abs(recentH[i].price - recentH[j].price) <= tol && recentH[j].index - recentH[i].index >= 3) {
          equalHighs.push({
            type: 'EQH',
            price: (recentH[i].price + recentH[j].price) / 2,
            time1: recentH[i].time,
            time2: recentH[j].time
          });
        }
      }
    }

    const recentL = swingLows.slice(-12);
    for (let i = 0; i < recentL.length; i++) {
      for (let j = i + 1; j < recentL.length; j++) {
        if (Math.abs(recentL[i].price - recentL[j].price) <= tol && recentL[j].index - recentL[i].index >= 3) {
          equalLows.push({
            type: 'EQL',
            price: (recentL[i].price + recentL[j].price) / 2,
            time1: recentL[i].time,
            time2: recentL[j].time
          });
        }
      }
    }

    return {
      equalHighs: equalHighs.slice(-4),
      equalLows: equalLows.slice(-4)
    };
  }

  function detectSupportResistance(swingHighs, swingLows, currentPrice, atr) {
    const tol = Math.max(atr * 0.55, 1.0);
    function cluster(points, type) {
      const out = [];
      for (const pt of points.slice(-30)) {
        let m = null;
        for (const cl of out) {
          if (Math.abs(cl.price - pt.price) <= tol) { m = cl; break; }
        }
        if (m) {
          m.touches += 1;
          m.price = (m.price * (m.touches - 1) + pt.price) / m.touches;
          m.lastTime = Math.max(m.lastTime, pt.time);
        } else {
          out.push({ type, price: pt.price, touches: 1, lastTime: pt.time });
        }
      }
      return out.sort((a, b) => b.touches - a.touches || b.lastTime - a.lastTime).slice(0, CONFIG.SR_MAX_LEVELS);
    }

    const supports = cluster(swingLows.filter((s) => s.price <= currentPrice + atr), 'SUPPORT');
    const resistances = cluster(swingHighs.filter((s) => s.price >= currentPrice - atr), 'RESISTANCE');
    return {
      supports,
      resistances,
      nearestSupport: supports[0] || null,
      nearestResistance: resistances[0] || null
    };
  }

  /**
   * OTE (Optimal Trade Entry: 50% - 78.6% Discount/Premium) Calculator.
   */
  function analyzeOteZone(candles, lookbackBars = 32) {
    const n = candles.length;
    if (n < 10) {
      return { high: 0, low: 0, range: 0, discountPct: 0, premiumPct: 0, discountPctDisplay: 0, premiumPctDisplay: 0, inDiscountOte: false, inPremiumOte: false, ote50: 0, ote786Bull: 0, ote786Bear: 0 };
    }
    const start = Math.max(0, n - 1 - lookbackBars);
    let high = -Infinity;
    let low = Infinity;
    for (let i = start; i < n; i++) {
      if (candles[i].high > high) high = candles[i].high;
      if (candles[i].low < low) low = candles[i].low;
    }
    const lastClose = candles[n - 1].close;
    const range = Math.max(0.5, high - low);
    const discountPct = (high - lastClose) / range;
    const premiumPct = (lastClose - low) / range;

    return {
      high,
      low,
      range,
      discountPct,
      premiumPct,
      discountPctDisplay: Math.max(0, Math.min(100, Math.round(discountPct * 100))),
      premiumPctDisplay: Math.max(0, Math.min(100, Math.round(premiumPct * 100))),
      inDiscountOte: discountPct >= CONFIG.OTE_MIN && discountPct <= CONFIG.OTE_MAX,
      inPremiumOte: premiumPct >= CONFIG.OTE_MIN && premiumPct <= CONFIG.OTE_MAX,
      ote50: high - range * 0.5,
      ote786Bull: high - range * 0.786,
      ote786Bear: low + range * 0.786
    };
  }

  /**
   * Liquidity Sweep + CHOCH / BOS Detector strictly on CLOSED candles.
   */
  function detectSweepAndChoch(candles, swingHighs = [], swingLows = []) {
    const n = candles.length;
    if (n < 40) {
      return {
        sweptLow: false,
        sweptHigh: false,
        sweepLowPrice: null,
        sweepHighPrice: null,
        sweepLowTime: null,
        sweepHighTime: null,
        priorSwingLow: null,
        priorSwingHigh: null,
        chochBull: false,
        chochBear: false,
        bosBull: false,
        bosBear: false
      };
    }

    let priorSwingLow = Infinity;
    let priorSwingHigh = -Infinity;
    for (let k = n - 37; k <= n - 6; k++) {
      if (candles[k].low < priorSwingLow) priorSwingLow = candles[k].low;
      if (candles[k].high > priorSwingHigh) priorSwingHigh = candles[k].high;
    }

    let sweepLowPrice = Infinity;
    let sweepHighPrice = -Infinity;
    let sweepLowTime = null;
    let sweepHighTime = null;
    let lowReclaimed = false;
    let highReclaimed = false;

    for (let k = n - 6; k < n; k++) {
      const c = candles[k];
      if (c.low < sweepLowPrice) {
        sweepLowPrice = c.low;
        sweepLowTime = c.time;
      }
      if (c.high > sweepHighPrice) {
        sweepHighPrice = c.high;
        sweepHighTime = c.time;
      }
      if (c.low < priorSwingLow && c.close > priorSwingLow) lowReclaimed = true;
      if (c.high > priorSwingHigh && c.close < priorSwingHigh) highReclaimed = true;
    }

    const last = candles[n - 1];
    const sweptLow = sweepLowPrice < priorSwingLow && (lowReclaimed || last.close > priorSwingLow);
    const sweptHigh = sweepHighPrice > priorSwingHigh && (highReclaimed || last.close < priorSwingHigh);

    const prev2High = Math.max(candles[n - 2].high, candles[n - 3].high);
    const prev2Low = Math.min(candles[n - 2].low, candles[n - 3].low);

    // True BOS against latest confirmed swing high / low
    const validSH = swingHighs.filter((s) => s.index <= n - 3);
    const validSL = swingLows.filter((s) => s.index <= n - 3);
    const recentSH = validSH.length ? validSH[validSH.length - 1] : null;
    const recentSL = validSL.length ? validSL[validSL.length - 1] : null;

    const bosBull = Boolean(recentSH && last.close > recentSH.price && candles[n - 2].close <= recentSH.price);
    const bosBear = Boolean(recentSL && last.close < recentSL.price && candles[n - 2].close >= recentSL.price);

    const chochBull = last.close > prev2High || bosBull;
    const chochBear = last.close < prev2Low || bosBear;

    return {
      sweptLow,
      sweptHigh,
      sweepLowPrice: sweptLow ? sweepLowPrice : null,
      sweepHighPrice: sweptHigh ? sweepHighPrice : null,
      sweepLowTime: sweptLow ? sweepLowTime : null,
      sweepHighTime: sweptHigh ? sweepHighTime : null,
      priorSwingLow,
      priorSwingHigh,
      chochBull,
      chochBear,
      bosBull,
      bosBear
    };
  }

  function detectOrderBlocks(candles, swingHighs, swingLows, atr) {
    const bullOBs = [];
    const bearOBs = [];
    const minDisplacement = Math.max(atr * 1.1, 0.35);

    let avgVol = 0;
    const volStart = Math.max(0, candles.length - 50);
    for (let v = volStart; v < candles.length; v++) avgVol += candles[v].volume || 0;
    avgVol /= Math.max(1, candles.length - volStart);

    let shPtr = 0;
    let slPtr = 0;
    let activeSH = null;
    let activeSL = null;
    let lastBullIdx = -1;
    let lastBearIdx = -1;
    const lastClose = candles[candles.length - 1].close;

    for (let i = 4; i < candles.length - 1; i++) {
      while (shPtr < swingHighs.length && swingHighs[shPtr].index < i) { activeSH = swingHighs[shPtr]; shPtr++; }
      while (slPtr < swingLows.length && swingLows[slPtr].index < i) { activeSL = swingLows[slPtr]; slPtr++; }

      const c = candles[i];
      const nextC = candles[i + 1];
      const body = Math.abs(c.close - c.open);
      const brokeHigh = activeSH && c.close > activeSH.price && candles[i - 1].close <= activeSH.price;
      const brokeLow = activeSL && c.close < activeSL.price && candles[i - 1].close >= activeSL.price;

      if (brokeHigh || (c.close > c.open && body >= minDisplacement)) {
        for (let k = i - 1; k >= Math.max(0, i - 6); k--) {
          if (candles[k].close < candles[k].open && k !== lastBullIdx) {
            const obC = candles[k];
            let inv = false;
            for (let m = k + 1; m < candles.length - 1; m++) {
              if (candles[m].close < obC.low) { inv = true; break; }
            }
            if (!inv) {
              lastBullIdx = k;
              const volScore = avgVol > 0 ? Math.min(35, ((c.volume || 0) / avgVol) * 20) : 15;
              const bosScore = brokeHigh ? 35 : 15;
              const fvgScore = nextC && nextC.low > candles[Math.max(0, i - 1)].high ? 20 : 10;
              const proxScore = Math.max(0, 10 - Math.abs(lastClose - obC.high) / Math.max(0.5, atr));
              bullOBs.push({
                type: 'BULLISH_OB',
                index: k,
                time: obC.time,
                high: obC.high,
                low: obC.low,
                mid: (obC.high + obC.low) / 2,
                bosConfirmed: Boolean(brokeHigh),
                quality: Math.min(99, Math.round(volScore + bosScore + fvgScore + proxScore))
              });
            }
            break;
          }
        }
      }

      if (brokeLow || (c.close < c.open && body >= minDisplacement)) {
        for (let k = i - 1; k >= Math.max(0, i - 6); k--) {
          if (candles[k].close > candles[k].open && k !== lastBearIdx) {
            const obC = candles[k];
            let inv = false;
            for (let m = k + 1; m < candles.length - 1; m++) {
              if (candles[m].close > obC.high) { inv = true; break; }
            }
            if (!inv) {
              lastBearIdx = k;
              const volScore = avgVol > 0 ? Math.min(35, ((c.volume || 0) / avgVol) * 20) : 15;
              const bosScore = brokeLow ? 35 : 15;
              const fvgScore = nextC && nextC.high < candles[Math.max(0, i - 1)].low ? 20 : 10;
              const proxScore = Math.max(0, 10 - Math.abs(lastClose - obC.low) / Math.max(0.5, atr));
              bearOBs.push({
                type: 'BEARISH_OB',
                index: k,
                time: obC.time,
                high: obC.high,
                low: obC.low,
                mid: (obC.high + obC.low) / 2,
                bosConfirmed: Boolean(brokeLow),
                quality: Math.min(99, Math.round(volScore + bosScore + fvgScore + proxScore))
              });
            }
            break;
          }
        }
      }
    }

    const recentBull = bullOBs.slice(-CONFIG.OB_MAX_ACTIVE);
    const recentBear = bearOBs.slice(-CONFIG.OB_MAX_ACTIVE);
    const idealBullOB = recentBull.length ? recentBull.slice().sort((a, b) => b.quality - a.quality || b.index - a.index)[0] : null;
    const idealBearOB = recentBear.length ? recentBear.slice().sort((a, b) => b.quality - a.quality || b.index - a.index)[0] : null;
    if (idealBullOB) idealBullOB.isIdeal = true;
    if (idealBearOB) idealBearOB.isIdeal = true;

    return { bullishOBs: recentBull, bearishOBs: recentBear, idealBullOB, idealBearOB };
  }

  function detectFVGs(candles, atr) {
    const bullFVGs = [];
    const bearFVGs = [];
    const minGap = Math.max(atr * 0.12, 0.1);

    for (let i = 2; i < candles.length - 1; i++) {
      const c0 = candles[i - 2];
      const c1 = candles[i - 1];
      const c2 = candles[i];

      if (c2.low > c0.high && c1.close > c1.open && c2.low - c0.high >= minGap) {
        let low = c0.high;
        let high = c2.low;
        let filled = false;
        for (let m = i + 1; m < candles.length - 1; m++) {
          if (candles[m].low <= low) { filled = true; break; }
          if (candles[m].low < high) high = Math.max(low, candles[m].low);
        }
        if (!filled && high - low >= minGap * 0.5) {
          bullFVGs.push({ type: 'BULLISH_FVG', index: i - 1, time: c1.time, low, high, mid: (low + high) / 2 });
        }
      }

      if (c2.high < c0.low && c1.close < c1.open && c0.low - c2.high >= minGap) {
        let low = c2.high;
        let high = c0.low;
        let filled = false;
        for (let m = i + 1; m < candles.length - 1; m++) {
          if (candles[m].high >= high) { filled = true; break; }
          if (candles[m].high > low) low = Math.min(high, candles[m].high);
        }
        if (!filled && high - low >= minGap * 0.5) {
          bearFVGs.push({ type: 'BEARISH_FVG', index: i - 1, time: c1.time, low, high, mid: (low + high) / 2 });
        }
      }
    }

    return {
      bullishFVGs: bullFVGs.slice(-CONFIG.FVG_MAX_ACTIVE),
      bearishFVGs: bearFVGs.slice(-CONFIG.FVG_MAX_ACTIVE)
    };
  }

  function analyzeSMC(candles, atr, oteLookback = 32) {
    const rawClosed = Indicators ? Indicators.getClosedCandles(candles) : candles;
    const maxWin = CONFIG.SMC_WINDOW_BARS || 80;
    const closed = Array.isArray(rawClosed) && rawClosed.length > maxWin ? rawClosed.slice(-maxWin) : rawClosed;
    if (!Array.isArray(closed) || closed.length < 40) {
      return {
        swingHighs: [],
        swingLows: [],
        marketStructure: { hasHH: false, hasHL: false, hasLH: false, hasLL: false, structureTrend: 'NEUTRAL', label: 'NEUTRAL' },
        equalHighs: [],
        equalLows: [],
        bullishOBs: [],
        bearishOBs: [],
        idealBullOB: null,
        idealBearOB: null,
        bullishFVGs: [],
        bearishFVGs: [],
        sr: { supports: [], resistances: [], nearestSupport: null, nearestResistance: null },
        ote: analyzeOteZone([]),
        structure: detectSweepAndChoch([]),
        pullback: { bullishPullback: false, bearishPullback: false },
        nextBuyLiquidity: null,
        nextSellLiquidity: null,
        bosDirection: 'NEUTRAL'
      };
    }

    const currentPrice = closed[closed.length - 1].close;
    const { swingHighs, swingLows } = findSwings(closed, CONFIG.SWING_LOOKBACK);
    const marketStructure = analyzeMarketStructure(swingHighs, swingLows, closed);
    const { equalHighs, equalLows } = detectEqualLiquidity(swingHighs, swingLows, atr || 1);
    const { bullishOBs, bearishOBs, idealBullOB, idealBearOB } = detectOrderBlocks(closed, swingHighs, swingLows, atr || 1);
    const { bullishFVGs, bearishFVGs } = detectFVGs(closed, atr || 1);
    const sr = detectSupportResistance(swingHighs, swingLows, currentPrice, atr || 1);
    const ote = analyzeOteZone(closed, oteLookback);
    const structure = detectSweepAndChoch(closed, swingHighs, swingLows);

    // Pullback check (price pulled back from local high/low toward value without invalidating HL/LH)
    const lastBar = closed[closed.length - 1];
    const recentHigh = swingHighs.length ? swingHighs[swingHighs.length - 1].price : ote.high;
    const recentLow = swingLows.length ? swingLows[swingLows.length - 1].price : ote.low;
    const inBullObOrFvg =
      bullishOBs.some((z) => lastBar.low <= z.high + (atr || 1) * 0.5 && lastBar.close >= z.low) ||
      bullishFVGs.some((z) => lastBar.low <= z.high + (atr || 1) * 0.5 && lastBar.close >= z.low);
    const inBearObOrFvg =
      bearishOBs.some((z) => lastBar.high >= z.low - (atr || 1) * 0.5 && lastBar.close <= z.high) ||
      bearishFVGs.some((z) => lastBar.high >= z.low - (atr || 1) * 0.5 && lastBar.close <= z.high);

    const bullishPullback =
      (ote.discountPct >= 0.25 && ote.discountPct <= 0.85 && lastBar.close > recentLow) ||
      inBullObOrFvg;
    const bearishPullback =
      (ote.premiumPct >= 0.25 && ote.premiumPct <= 0.85 && lastBar.close < recentHigh) ||
      inBearObOrFvg;

    // Next Liquidity levels above/below current price
    const aboveTargets = [
      ...equalHighs.map((e) => e.price),
      ...swingHighs.map((s) => s.price),
      ...(sr.resistances || []).map((r) => r.price)
    ].filter((p) => p > currentPrice + (atr || 1) * 0.4).sort((a, b) => a - b);

    const belowTargets = [
      ...equalLows.map((e) => e.price),
      ...swingLows.map((s) => s.price),
      ...(sr.supports || []).map((s) => s.price)
    ].filter((p) => p < currentPrice - (atr || 1) * 0.4).sort((a, b) => b - a);

    let bosDirection = marketStructure.structureTrend;
    if (bosDirection === 'NEUTRAL') {
      const latestSH = swingHighs.length ? swingHighs[swingHighs.length - 1] : null;
      const latestSL = swingLows.length ? swingLows[swingLows.length - 1] : null;
      if (latestSH && currentPrice > latestSH.price) bosDirection = 'BULLISH';
      else if (latestSL && currentPrice < latestSL.price) bosDirection = 'BEARISH';
    }

    return {
      swingHighs,
      swingLows,
      marketStructure,
      equalHighs,
      equalLows,
      bullishOBs,
      bearishOBs,
      idealBullOB,
      idealBearOB,
      bullishFVGs,
      bearishFVGs,
      sr,
      ote,
      structure,
      pullback: { bullishPullback, bearishPullback, inBullObOrFvg, inBearObOrFvg },
      nextBuyLiquidity: aboveTargets.length ? aboveTargets[0] : null,
      nextSellLiquidity: belowTargets.length ? belowTargets[0] : null,
      bosDirection
    };
  }

  XauApp.SMC = {
    analyzeSMC,
    findSwings,
    analyzeMarketStructure
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = XauApp.SMC;
  }
})(typeof window !== 'undefined' ? window : globalThis);
