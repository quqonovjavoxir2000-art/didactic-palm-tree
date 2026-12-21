(function (global) {
  'use strict';

  const XauApp = (global.XauApp = global.XauApp || {});
  if (!XauApp.CONFIG && typeof require === 'function') {
    require('./config.js');
  }

  /**
   * Returns only finalized/closed candles when the latest bar is explicitly marked unclosed (isFinal === false).
   */
  function getClosedCandles(candles) {
    if (!Array.isArray(candles) || candles.length === 0) return [];
    const last = candles[candles.length - 1];
    if (last && last.isFinal === false && candles.length > 1) {
      return candles.slice(0, -1);
    }
    return candles;
  }

  function calculateEMA(candles, period) {
    if (!Array.isArray(candles) || candles.length < period) return [];
    const k = 2 / (period + 1);
    const result = [];
    let sum = 0;
    for (let i = 0; i < period; i++) sum += candles[i].close;
    let ema = sum / period;
    result.push({ time: candles[period - 1].time, value: ema });
    for (let i = period; i < candles.length; i++) {
      ema = candles[i].close * k + ema * (1 - k);
      result.push({ time: candles[i].time, value: ema });
    }
    return result;
  }

  function calculateRSI(candles, period = 14) {
    if (!Array.isArray(candles) || candles.length <= period) return [];
    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
      const diff = candles[i].close - candles[i - 1].close;
      if (diff >= 0) gainSum += diff;
      else lossSum += Math.abs(diff);
    }
    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;
    const result = [];
    const firstRs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    result.push({ time: candles[period].time, value: avgLoss === 0 ? 100 : 100 - 100 / (1 + firstRs) });

    for (let i = period + 1; i < candles.length; i++) {
      const diff = candles[i].close - candles[i - 1].close;
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? Math.abs(diff) : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;

      let rsi;
      if (avgLoss === 0 && avgGain === 0) rsi = 50;
      else if (avgLoss === 0) rsi = 100;
      else rsi = 100 - 100 / (1 + avgGain / avgLoss);

      result.push({ time: candles[i].time, value: rsi });
    }
    return result;
  }

  function calculateStochRSI(rsiSeries, period = 14) {
    if (!Array.isArray(rsiSeries) || rsiSeries.length < period) return [];
    const kRaw = [];
    for (let i = period - 1; i < rsiSeries.length; i++) {
      let lo = 100;
      let hi = 0;
      for (let j = i - period + 1; j <= i; j++) {
        if (rsiSeries[j].value < lo) lo = rsiSeries[j].value;
        if (rsiSeries[j].value > hi) hi = rsiSeries[j].value;
      }
      const k = hi - lo > 0.001 ? ((rsiSeries[i].value - lo) / (hi - lo)) * 100 : 50;
      kRaw.push({ time: rsiSeries[i].time, value: k });
    }
    const out = [];
    for (let i = 0; i < kRaw.length; i++) {
      const d =
        i >= 2
          ? (kRaw[i].value + kRaw[i - 1].value + kRaw[i - 2].value) / 3
          : kRaw[i].value;
      out.push({ time: kRaw[i].time, value: kRaw[i].value, d });
    }
    return out;
  }

  function calculateATR(candles, period = 14) {
    if (!Array.isArray(candles) || candles.length <= period) return { series: [], latest: 0 };
    const trs = [];
    for (let i = 1; i < candles.length; i++) {
      const h = candles[i].high;
      const l = candles[i].low;
      const prevC = candles[i - 1].close;
      trs.push({ time: candles[i].time, tr: Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC)) });
    }
    let sum = 0;
    for (let i = 0; i < period; i++) sum += trs[i].tr;
    let atr = sum / period;
    const series = [{ time: trs[period - 1].time, value: atr }];
    for (let i = period; i < trs.length; i++) {
      atr = (atr * (period - 1) + trs[i].tr) / period;
      series.push({ time: trs[i].time, value: atr });
    }
    return { series, latest: series.length ? series[series.length - 1].value : 0 };
  }

  function calculateADX(candles, period = 14) {
    if (!Array.isArray(candles) || candles.length <= period * 2) {
      return { series: [], latest: null };
    }
    let trS = 0;
    let pdmS = 0;
    let mdmS = 0;
    for (let i = 1; i <= period; i++) {
      const tr = Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - candles[i - 1].close),
        Math.abs(candles[i].low - candles[i - 1].close)
      );
      const up = candles[i].high - candles[i - 1].high;
      const dn = candles[i - 1].low - candles[i].low;
      trS += tr;
      pdmS += up > dn && up > 0 ? up : 0;
      mdmS += dn > up && dn > 0 ? dn : 0;
    }

    const dxRows = [];
    for (let i = period; i < candles.length; i++) {
      if (i > period) {
        const tr = Math.max(
          candles[i].high - candles[i].low,
          Math.abs(candles[i].high - candles[i - 1].close),
          Math.abs(candles[i].low - candles[i - 1].close)
        );
        const up = candles[i].high - candles[i - 1].high;
        const dn = candles[i - 1].low - candles[i].low;
        const pdm = up > dn && up > 0 ? up : 0;
        const mdm = dn > up && dn > 0 ? dn : 0;
        trS = trS - trS / period + tr;
        pdmS = pdmS - pdmS / period + pdm;
        mdmS = mdmS - mdmS / period + mdm;
      }
      const pdi = trS > 0 ? (100 * pdmS) / trS : 0;
      const mdi = trS > 0 ? (100 * mdmS) / trS : 0;
      const dx = pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
      dxRows.push({ time: candles[i].time, pdi, mdi, dx });
    }

    let dxSum = 0;
    for (let i = 0; i < period; i++) dxSum += dxRows[i].dx;
    let adx = dxSum / period;
    const series = [{ time: dxRows[period - 1].time, value: adx, pdi: dxRows[period - 1].pdi, mdi: dxRows[period - 1].mdi }];

    for (let i = period; i < dxRows.length; i++) {
      adx = (adx * (period - 1) + dxRows[i].dx) / period;
      series.push({ time: dxRows[i].time, value: adx, pdi: dxRows[i].pdi, mdi: dxRows[i].mdi });
    }

    return { series, latest: series.length ? series[series.length - 1] : null };
  }

  /**
   * Intraday VWAP (resets daily at 00:00 UTC).
   */
  function calculateVWAP(candles) {
    if (!Array.isArray(candles) || !candles.length) return [];
    const series = [];
    let curDay = -1;
    let pv = 0;
    let vv = 0;

    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const day = Math.floor(c.time / 86400);
      if (day !== curDay) {
        curDay = day;
        pv = 0;
        vv = 0;
      }
      const tp = (c.high + c.low + c.close) / 3;
      const vol = c.volume || 0;
      pv += tp * vol;
      vv += vol;
      series.push({ time: c.time, value: vv > 0 ? pv / vv : tp });
    }
    return series;
  }

  function analyzeFootprint(candles) {
    const closed = getClosedCandles(candles);
    const src = closed.length >= 21 ? closed : candles;
    if (!Array.isArray(src) || src.length < 21) {
      return {
        avgVolume: 0,
        lastVolume: 0,
        rvol: 0,
        delta: 0,
        deltaPct: 0,
        cvd3: 0,
        isTickExact: false
      };
    }

    const n = src.length;
    const last = src[n - 1];
    let volSum = 0;
    for (let i = n - 21; i < n - 1; i++) volSum += src[i].volume || 0;
    const avgVolume = volSum / 20;
    const lastVolume = last.volume || 0;
    const rvol = avgVolume > 0 ? lastVolume / avgVolume : 0;

    let deltaPct = Number.isFinite(last.deltaPct) ? last.deltaPct : 0;
    let delta = Number.isFinite(last.delta) ? last.delta : 0;

    if (!Number.isFinite(last.deltaPct)) {
      const rng = Math.max(0.01, last.high - last.low);
      const pos = (last.close - last.low) / rng;
      const bodyRatio = (last.close - last.open) / rng;
      const buyFrac = Math.max(0.05, Math.min(0.95, 0.5 + (pos - 0.5) * 0.75 + bodyRatio * 0.25));
      deltaPct = (buyFrac - (1 - buyFrac)) * 100;
      delta = lastVolume * (buyFrac - (1 - buyFrac));
    }

    let cvd3 = 0;
    for (let i = Math.max(0, n - 3); i < n; i++) cvd3 += src[i].delta || 0;

    return {
      avgVolume,
      lastVolume,
      rvol,
      delta,
      deltaPct,
      cvd3,
      isTickExact: Boolean(last.isTickExact)
    };
  }

  function calculateSupertrend(candles, period = 10, mult = 2.8) {
    if (!candles || candles.length < period + 2) return [];
    const atrData = calculateATR(candles, period);
    const atrMap = new Map();
    for (const a of atrData.series) atrMap.set(a.time, a.value);

    const out = [];
    let finalUpper = 0;
    let finalLower = 0;
    let dir = 1;
    let prevClose = candles[0].close;

    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const atr = atrMap.get(c.time);
      if (atr === undefined || atr <= 0) {
        prevClose = c.close;
        continue;
      }
      const hl2 = (c.high + c.low) / 2;
      const basicUpper = hl2 + mult * atr;
      const basicLower = hl2 - mult * atr;

      if (!out.length) {
        finalUpper = basicUpper;
        finalLower = basicLower;
        dir = c.close >= hl2 ? 1 : -1;
      } else {
        finalUpper = (basicUpper < finalUpper || prevClose > finalUpper) ? basicUpper : finalUpper;
        finalLower = (basicLower > finalLower || prevClose < finalLower) ? basicLower : finalLower;
        if (dir === 1 && c.close < finalLower) dir = -1;
        else if (dir === -1 && c.close > finalUpper) dir = 1;
      }

      const stopLine = dir === 1 ? finalLower : finalUpper;
      out.push({ time: c.time, dir, stopLine, value: stopLine });
      prevClose = c.close;
    }
    return out;
  }

  /**
   * Analyzes indicators on full series for chart rendering AND derives all decision
   * metrics strictly from the latest CLOSED candle to prevent unclosed-bar repainting.
   */
  function analyzeIndicators(candles, opts = {}) {
    const ema20Series = calculateEMA(candles, XauApp.CONFIG.EMA_MICRO);
    const ema50Series = calculateEMA(candles, XauApp.CONFIG.EMA_FAST);
    const ema200Series = calculateEMA(candles, XauApp.CONFIG.EMA_SLOW);
    const rsiSeries = calculateRSI(candles, XauApp.CONFIG.RSI_PERIOD);
    const stochRsiSeries = calculateStochRSI(rsiSeries, XauApp.CONFIG.STOCH_RSI_PERIOD);
    const atrData = calculateATR(candles, XauApp.CONFIG.ATR_PERIOD);
    const adxData = calculateADX(candles, XauApp.CONFIG.ADX_PERIOD);
    const vwapSeries = calculateVWAP(candles);
    const stMult = Number.isFinite(opts.supertrendMult) ? opts.supertrendMult : (XauApp.CONFIG.SUPERTREND_MULT_HTF || 2.8);
    const supertrendSeries = calculateSupertrend(candles, XauApp.CONFIG.SUPERTREND_PERIOD || 10, stMult);

    const closed = getClosedCandles(candles);
    const closedCount = closed.length;
    const closedCandle = closedCount ? closed[closedCount - 1] : null;
    const closedTime = closedCandle ? closedCandle.time : null;
    const footprint = analyzeFootprint(closed);

    const atClosed = (series) => {
      if (!series.length) return null;
      if (closedTime === null) return series[series.length - 1];
      for (let i = series.length - 1; i >= 0; i--) {
        if (series[i].time <= closedTime) return series[i];
      }
      return null;
    };

    const atClosedOffset = (series, back) => {
      if (!series.length) return null;
      let idx = series.length - 1;
      if (closedTime !== null) {
        while (idx >= 0 && series[idx].time > closedTime) idx--;
      }
      const target = idx - back;
      return target >= 0 ? series[target] : null;
    };

    const e20 = atClosed(ema20Series);
    const e50 = atClosed(ema50Series);
    const e50Prev = atClosedOffset(ema50Series, 3) || e50;
    const e200 = atClosed(ema200Series);
    const r0 = atClosed(rsiSeries);
    const r1 = atClosedOffset(rsiSeries, 1);
    const st0 = atClosed(stochRsiSeries);
    const vw0 = atClosed(vwapSeries);
    const adx0 = atClosed(adxData.series);
    const atr0 = atClosed(atrData.series);
    const super0 = atClosed(supertrendSeries);

    const ema20 = e20 ? e20.value : null;
    const ema50 = e50 ? e50.value : null;
    const ema50Prev = e50Prev ? e50Prev.value : ema50;
    const ema200 = e200 ? e200.value : null;
    const rsi = r0 ? r0.value : null;
    const prevRsi = r1 ? r1.value : null;
    const stochRsi = st0 ? st0.value : null;
    const stochRsiD = st0 ? st0.d : null;
    const vwap = vw0 ? vw0.value : null;
    const atr = atr0 ? atr0.value : atrData.latest;
    const ema50Slope = ema50 !== null && ema50Prev !== null ? ema50 - ema50Prev : 0;

    // Closed-candle EMA trend: EMA50/200 alignment with price & slope confirmation
    let trend = 'NEUTRAL';
    if (closedCandle && ema50 !== null && ema200 !== null) {
      if (ema50 > ema200 && closedCandle.close > ema50 && ema50Slope >= 0) trend = 'BULLISH';
      else if (ema50 < ema200 && closedCandle.close < ema50 && ema50Slope <= 0) trend = 'BEARISH';
      else if (ema50 > ema200 && closedCandle.close > ema200 && ema50Slope > 0) trend = 'BULLISH';
      else if (ema50 < ema200 && closedCandle.close < ema200 && ema50Slope < 0) trend = 'BEARISH';
    }

    let rsiZone = 'NEUTRAL';
    if (rsi !== null) {
      if (rsi >= XauApp.CONFIG.RSI_OVERBOUGHT) rsiZone = 'OVERBOUGHT';
      else if (rsi <= XauApp.CONFIG.RSI_OVERSOLD) rsiZone = 'OVERSOLD';
      else if (rsi > 50) rsiZone = 'BULLISH_ZONE';
      else rsiZone = 'BEARISH_ZONE';
    }

    return {
      ema20Series,
      ema50Series,
      ema200Series,
      rsiSeries,
      stochRsiSeries,
      atrSeries: atrData.series,
      adxSeries: adxData.series,
      vwapSeries,
      supertrendSeries,
      closedCandle,
      ema20,
      ema50,
      ema50Slope,
      ema200,
      ema50Above200: ema50 !== null && ema200 !== null ? ema50 > ema200 : null,
      rsi,
      prevRsi,
      rsiZone,
      stochRsi,
      stochRsiD,
      vwap,
      adx: adx0 ? adx0.value : null,
      plusDi: adx0 ? adx0.pdi : null,
      minusDi: adx0 ? adx0.mdi : null,
      atr,
      supertrendDir: super0 ? super0.dir : 0,
      supertrendStop: super0 ? super0.stopLine : null,
      footprint,
      trend
    };
  }

  XauApp.Indicators = {
    getClosedCandles,
    calculateEMA,
    calculateRSI,
    calculateStochRSI,
    calculateATR,
    calculateADX,
    calculateVWAP,
    calculateSupertrend,
    analyzeFootprint,
    analyzeIndicators
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = XauApp.Indicators;
  }
})(typeof window !== 'undefined' ? window : globalThis);
