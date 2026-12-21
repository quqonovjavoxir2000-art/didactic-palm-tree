(function (global) {
  'use strict';

  const XauApp = (global.XauApp = global.XauApp || {});
  if (!XauApp.CONFIG && typeof require === 'function') {
    require('./config.js');
  }
  const { CONFIG } = XauApp;

  const FIB_RATIOS = CONFIG.FIB_LEVELS || [0.0, 0.236, 0.382, 0.5, 0.618, 0.65, 0.705, 0.786, 1.0, 1.272, 1.618];

  function roundPrice(v) {
    return Math.round(v * 100) / 100;
  }

  function findMajorSwingPair(candles, lookback = 4, maxBars = 120) {
    if (!Array.isArray(candles) || candles.length < 20) return null;
    const slice = candles.slice(-maxBars);
    const highs = [];
    const lows = [];

    for (let i = lookback; i < slice.length - lookback; i++) {
      let isH = true;
      let isL = true;
      for (let j = i - lookback; j <= i + lookback; j++) {
        if (j === i) continue;
        if (slice[j].high >= slice[i].high) isH = false;
        if (slice[j].low <= slice[i].low) isL = false;
        if (!isH && !isL) break;
      }
      if (isH) highs.push({ index: i, time: slice[i].time, price: slice[i].high });
      if (isL) lows.push({ index: i, time: slice[i].time, price: slice[i].low });
    }

    let sh = null;
    let sl = null;
    if (highs.length) {
      sh = highs.reduce((best, cur) => (cur.price > best.price ? cur : best), highs[0]);
    }
    if (lows.length) {
      sl = lows.reduce((best, cur) => (cur.price < best.price ? cur : best), lows[0]);
    }

    if (!sh || !sl) {
      let hi = -Infinity;
      let lo = Infinity;
      let hiTime = slice[0].time;
      let loTime = slice[0].time;
      for (let i = 0; i < slice.length; i++) {
        if (slice[i].high > hi) { hi = slice[i].high; hiTime = slice[i].time; }
        if (slice[i].low < lo) { lo = slice[i].low; loTime = slice[i].time; }
      }
      sh = { time: hiTime, price: hi };
      sl = { time: loTime, price: lo };
    }

    return { swingHigh: sh, swingLow: sl, range: Math.max(0.5, sh.price - sl.price) };
  }

  /**
   * Computes directional Fibonacci Retracement & Extension levels from 4H/1H major swings.
   * - BUY: drawn Swing Low (1.000) -> Swing High (0.000), Extensions 1.272 / 1.618 above Swing High.
   * - SELL: drawn Swing High (1.000) -> Swing Low (0.000), Extensions 1.272 / 1.618 below Swing Low.
   */
  function analyzeFibonacci({ candles4h, candles1h, candles15m, trendDirection, currentPrice, smc15m, atr }) {
    const dir = trendDirection === 'BEARISH' ? 'BEARISH' : 'BULLISH';
    const getClosed = (arr) => {
      if (!Array.isArray(arr) || !arr.length) return arr;
      return arr[arr.length - 1].isFinal === false && arr.length > 1 ? arr.slice(0, -1) : arr;
    };
    const closed4h = getClosed(candles4h);
    const closed1h = getClosed(candles1h);
    const closed15m = getClosed(candles15m);
    const pair1h = findMajorSwingPair(closed1h, 3, 96);
    const pair4h = findMajorSwingPair(closed4h, 3, 80);

    let anchorSource = '1H';
    let swing = pair1h;
    const minSwingRange = Math.max((atr || 2) * 5, 6.0);
    if ((!pair1h || pair1h.range < minSwingRange) && pair4h) {
      swing = pair4h;
      anchorSource = '4H';
    } else if (!pair1h && closed15m && closed15m.length >= 20) {
      swing = findMajorSwingPair(closed15m, 3, 96);
      anchorSource = '15M';
    }

    if (!swing) {
      return {
        valid: false,
        direction: dir,
        anchorSource: '--',
        levels: {},
        levelsList: [],
        ratio: 0,
        inZone50_618: false,
        inZone618_705: false,
        inOte: false,
        oteLow: 0,
        oteHigh: 0,
        nearestLevel: null,
        obConfluence: false,
        fvgConfluence: false
      };
    }

    const high = swing.swingHigh.price;
    const low = swing.swingLow.price;
    const range = Math.max(0.5, high - low);

    const levels = {};
    const levelsList = [];
    for (const r of FIB_RATIOS) {
      let price;
      if (dir === 'BULLISH') {
        price = r <= 1.0 ? high - range * r : low + range * r;
      } else {
        price = r <= 1.0 ? low + range * r : high - range * r;
      }
      const rounded = roundPrice(price);
      const key = r.toFixed(3);
      levels[key] = rounded;
      levelsList.push({ ratio: r, key, label: key, price: rounded, isExtension: r > 1.0 });
    }

    const price = Number.isFinite(currentPrice) ? currentPrice : (candles15m && candles15m.length ? candles15m[candles15m.length - 1].close : (high + low) / 2);
    const ratio = dir === 'BULLISH' ? (high - price) / range : (price - low) / range;

    const inZone50_618 = ratio >= 0.5 && ratio <= 0.618;
    const inZone618_705 = ratio >= 0.618 && ratio <= 0.705;
    const inOte = ratio >= CONFIG.OTE_MIN && ratio <= CONFIG.OTE_MAX;

    const p500 = levels['0.500'];
    const p618 = levels['0.618'];
    const p705 = levels['0.705'];
    const p786 = levels['0.786'];
    const oteLow = Math.min(p500, p786);
    const oteHigh = Math.max(p500, p786);
    const goldenOteLow = Math.min(p618, p705);
    const goldenOteHigh = Math.max(p618, p705);

    let nearestLevel = levelsList[0];
    let minDiff = Infinity;
    for (const lvl of levelsList) {
      const diff = Math.abs(lvl.price - price);
      if (diff < minDiff) {
        minDiff = diff;
        nearestLevel = lvl;
      }
    }

    // Check confluence between OTE band (0.50-0.786) and 15M Order Blocks / FVGs
    let obConfluence = false;
    let fvgConfluence = false;
    if (smc15m) {
      const obs = dir === 'BULLISH' ? (smc15m.bullishOBs || []) : (smc15m.bearishOBs || []);
      const fvgs = dir === 'BULLISH' ? (smc15m.bullishFVGs || []) : (smc15m.bearishFVGs || []);
      obConfluence = obs.some((z) => z.high >= oteLow && z.low <= oteHigh);
      fvgConfluence = fvgs.some((z) => z.high >= oteLow && z.low <= oteHigh);
    }

    return {
      valid: true,
      direction: dir,
      anchorSource,
      swingHigh: swing.swingHigh,
      swingLow: swing.swingLow,
      high,
      low,
      range,
      levels,
      levelsList,
      ratio,
      ratioPct: Math.max(0, Math.min(100, Math.round(ratio * 100))),
      inZone50_618,
      inZone618_705,
      inOte,
      oteLow,
      oteHigh,
      goldenOteLow,
      goldenOteHigh,
      ext1272: levels['1.272'],
      ext1618: levels['1.618'],
      nearestLevel,
      obConfluence,
      fvgConfluence
    };
  }

  XauApp.Fibonacci = {
    FIB_RATIOS,
    findMajorSwingPair,
    analyzeFibonacci
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = XauApp.Fibonacci;
  }
})(typeof window !== 'undefined' ? window : globalThis);
