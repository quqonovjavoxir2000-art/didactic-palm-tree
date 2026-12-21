(function (global) {
  'use strict';

  const XauApp = (global.XauApp = global.XauApp || {});

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  /**
   * Builds a Volume & Delta Price-Level Cluster Profile over a window of closed candles.
   */
  function buildVolumeClusters(candles, binSize, minIdx = 0) {
    if (!candles || candles.length < 10) return null;
    const start = Math.max(0, minIdx);
    const slice = candles.slice(start);
    if (!slice.length) return null;

    const step = Math.max(5, binSize || 25);
    const bins = new Map();
    let totalVol = 0;

    for (let i = 0; i < slice.length; i++) {
      const c = slice[i];
      const vol = Math.max(0, Number(c.volume) || 0);
      if (vol <= 0) continue;
      const buyVol = Number.isFinite(Number(c.buyVolume)) ? Number(c.buyVolume) : vol * (c.close >= c.open ? 0.65 : 0.35);
      const sellVol = Math.max(0, vol - buyVol);

      const lowBin = Math.floor(c.low / step) * step;
      const highBin = Math.floor(c.high / step) * step;
      const bodyLow = Math.min(c.open, c.close);
      const bodyHigh = Math.max(c.open, c.close);

      // Weight body buckets slightly higher than wicks (true volume concentration)
      const bucketWeights = [];
      let wSum = 0;
      for (let b = lowBin; b <= highBin + 1e-6; b += step) {
        const mid = b + step * 0.5;
        const inBody = mid >= bodyLow && mid <= bodyHigh;
        const w = inBody ? 1.8 : 0.8;
        bucketWeights.push({ b: round2(b), w });
        wSum += w;
      }

      for (const bw of bucketWeights) {
        const frac = bw.w / (wSum || 1);
        const key = bw.b;
        let cur = bins.get(key);
        if (!cur) {
          cur = { price: round2(key + step * 0.5), low: key, high: round2(key + step), vol: 0, buyVol: 0, sellVol: 0, delta: 0, deltaPct: 0 };
          bins.set(key, cur);
        }
        cur.vol += vol * frac;
        cur.buyVol += buyVol * frac;
        cur.sellVol += sellVol * frac;
        cur.delta = cur.buyVol - cur.sellVol;
        cur.deltaPct = cur.vol > 0 ? (cur.delta / cur.vol) * 100 : 0;
      }
      totalVol += vol;
    }

    const list = Array.from(bins.values()).sort((a, b) => a.price - b.price);
    if (!list.length || totalVol <= 0) return null;

    let pocIdx = 0;
    for (let i = 1; i < list.length; i++) {
      if (list[i].vol > list[pocIdx].vol) pocIdx = i;
    }
    const poc = list[pocIdx];
    const meanVol = totalVol / list.length;

    // 70% Value Area expansion around POC
    const targetVaVol = totalVol * 0.7;
    let vaVol = poc.vol;
    let loIdx = pocIdx;
    let hiIdx = pocIdx;
    while (vaVol < targetVaVol && (loIdx > 0 || hiIdx < list.length - 1)) {
      const leftVol = loIdx > 0 ? list[loIdx - 1].vol : -1;
      const rightVol = hiIdx < list.length - 1 ? list[hiIdx + 1].vol : -1;
      if (leftVol >= rightVol && leftVol >= 0) {
        loIdx--;
        vaVol += leftVol;
      } else if (rightVol >= 0) {
        hiIdx++;
        vaVol += rightVol;
      } else break;
    }

    const val = list[loIdx].low;
    const vah = list[hiIdx].high;

    const hvnNodes = [];
    const lvnNodes = [];
    for (const node of list) {
      node.isHvn = node.vol >= meanVol * 1.55;
      node.isLvn = node.vol <= meanVol * 0.45;
      node.vol = round2(node.vol);
      node.buyVol = round2(node.buyVol);
      node.sellVol = round2(node.sellVol);
      node.delta = round2(node.delta);
      node.deltaPct = round2(node.deltaPct);
      if (node.isHvn) hvnNodes.push(node);
      if (node.isLvn) lvnNodes.push(node);
    }

    return {
      step: round2(step),
      poc: round2(poc.price),
      pocDeltaPct: poc.deltaPct,
      vah: round2(vah),
      val: round2(val),
      meanVol: round2(meanVol),
      bins: list,
      hvnNodes,
      lvnNodes
    };
  }

  /**
   * Analyzes closed-bar footprint clusters, POC/VAH/VAL positioning,
   * absorption reversals, delta cluster momentum, and opposing HVN obstacles.
   */
  function analyzeClusters(candles5m, candles15m, currentPrice, atr5m) {
    if (!candles5m || candles5m.length < 25) {
      return null;
    }

    // Use only closed candles where applicable (5m and 15m)
    const last5 = candles5m[candles5m.length - 1];
    const closedList5 = last5.isFinal === false && candles5m.length >= 26 ? candles5m.slice(0, -1) : candles5m;
    const n5 = closedList5.length;
    const c1 = closedList5[n5 - 1];
    const c2 = closedList5[n5 - 2];
    const c3 = closedList5[n5 - 3];

    const last15 = candles15m && candles15m.length ? candles15m[candles15m.length - 1] : null;
    const closedList15 = last15 && last15.isFinal === false && candles15m.length >= 31 ? candles15m.slice(0, -1) : candles15m;

    const atr = Math.max(atr5m || (c1.close * 0.0012), 10);
    const px = Number.isFinite(currentPrice) ? currentPrice : c1.close;

    // 4-hour micro cluster (last 48 x 5m bars) + 18-hour macro cluster (last 72 x 15m bars)
    const microStart = Math.max(0, n5 - 48);
    const microProf = buildVolumeClusters(closedList5, Math.max(atr * 0.4, px * 0.00045, 10), microStart);
    const macroProf = closedList15 && closedList15.length >= 30
      ? buildVolumeClusters(closedList15, Math.max(atr * 0.9, px * 0.001, 25), Math.max(0, closedList15.length - 72))
      : microProf;

    const avgVol20 = closedList5.slice(-21, -1).reduce((s, c) => s + (c.volume || 0), 0) / 20 || 1;
    const barFeatures = [c3, c2, c1].map((c) => {
      const range = Math.max(1e-6, c.high - c.low);
      const upperWick = c.high - Math.max(c.open, c.close);
      const lowerWick = Math.min(c.open, c.close) - c.low;
      const closePos = (c.close - c.low) / range; // 0=low, 1=high
      const rvol = (c.volume || 0) / avgVol20;
      const dPct = Number.isFinite(c.deltaPct) ? c.deltaPct : 0;
      return { c, range, upperWick, lowerWick, closePos, rvol, dPct };
    });

    const f1 = barFeatures[2];
    const f2 = barFeatures[1];

    // Absorption detection (trapped aggressive side at extremes)
    const bullAbsorption =
      (f1.rvol >= 1.15 && f1.dPct <= -8 && (f1.lowerWick / f1.range >= 0.35 || f1.closePos >= 0.58) && f1.c.close >= f1.c.open - f1.range * 0.15) ||
      (f2.rvol >= 1.2 && f2.dPct <= -12 && f1.c.close > f2.c.close && f1.dPct >= 10);

    const bearAbsorption =
      (f1.rvol >= 1.15 && f1.dPct >= 8 && (f1.upperWick / f1.range >= 0.35 || f1.closePos <= 0.42) && f1.c.close <= f1.c.open + f1.range * 0.15) ||
      (f2.rvol >= 1.2 && f2.dPct >= 12 && f1.c.close < f2.c.close && f1.dPct <= -10);

    // Consecutive stacked delta cluster flow (institutional order-flow cluster)
    const sumDelta3 = barFeatures.reduce((s, f) => s + f.dPct, 0) / 3;
    const buyClusterImbalance =
      (f1.dPct >= 14 && f2.dPct >= 6 && f1.rvol >= 0.85) ||
      (sumDelta3 >= 16 && f1.c.close > f2.c.high && f1.rvol >= 0.9);
    const sellClusterImbalance =
      (f1.dPct <= -14 && f2.dPct <= -6 && f1.rvol >= 0.85) ||
      (sumDelta3 <= -16 && f1.c.close < f2.c.low && f1.rvol >= 0.9);

    // Value Area & POC positioning
    const poc = microProf ? microProf.poc : px;
    const vah = microProf ? microProf.vah : px;
    const val = microProf ? microProf.val : px;
    const macroPoc = macroProf ? macroProf.poc : poc;

    const abovePoc = px >= poc;
    const belowPoc = px <= poc;
    const nearValOrPoc = Math.abs(px - val) <= atr * 1.4 || Math.abs(px - poc) <= atr * 1.1 || (macroProf && Math.abs(px - macroPoc) <= atr * 1.5);
    const nearVahOrPoc = Math.abs(px - vah) <= atr * 1.4 || Math.abs(px - poc) <= atr * 1.1 || (macroProf && Math.abs(px - macroPoc) <= atr * 1.5);

    // Check if an immediate opposing HVN cluster wall blocks path right after entry
    let hvnWallAbove = null;
    let hvnWallBelow = null;
    if (macroProf && macroProf.hvnNodes) {
      hvnWallAbove = macroProf.hvnNodes.find((n) => n.price > px + atr * 0.35 && n.price <= px + atr * 1.6 && n.deltaPct < -12) || null;
      hvnWallBelow = macroProf.hvnNodes.slice().reverse().find((n) => n.price < px - atr * 0.35 && n.price >= px - atr * 1.6 && n.deltaPct > 12) || null;
    }

    // Buy vs Sell cluster directional bias score (-10..+10 / normalized)
    let bullScore = 0.4;
    if (abovePoc) bullScore += 0.15;
    if (nearValOrPoc && px >= val - atr * 0.8) bullScore += 0.15;
    if (bullAbsorption) bullScore += 0.25;
    if (buyClusterImbalance) bullScore += 0.25;
    if (bearAbsorption) bullScore -= 0.3;
    if (hvnWallAbove) bullScore -= 0.2;

    let bearScore = 0.4;
    if (belowPoc) bearScore += 0.15;
    if (nearVahOrPoc && px <= vah + atr * 0.8) bearScore += 0.15;
    if (bearAbsorption) bearScore += 0.25;
    if (sellClusterImbalance) bearScore += 0.25;
    if (bullAbsorption) bearScore -= 0.3;
    if (hvnWallBelow) bearScore -= 0.2;

    bullScore = Math.max(0, Math.min(1, bullScore));
    bearScore = Math.max(0, Math.min(1, bearScore));

    const bias = bullScore >= bearScore + 0.15 ? 'BULLISH' : bearScore >= bullScore + 0.15 ? 'BEARISH' : 'NEUTRAL';

    return {
      poc,
      vah,
      val,
      macroPoc,
      macroVah: macroProf ? macroProf.vah : vah,
      macroVal: macroProf ? macroProf.val : val,
      abovePoc,
      belowPoc,
      inValueArea: px >= val && px <= vah,
      nearValOrPoc,
      nearVahOrPoc,
      bullAbsorption,
      bearAbsorption,
      buyClusterImbalance,
      sellClusterImbalance,
      sumDelta3: round2(sumDelta3),
      hvnWallAbove: hvnWallAbove ? hvnWallAbove.price : null,
      hvnWallBelow: hvnWallBelow ? hvnWallBelow.price : null,
      bullScore: round2(bullScore),
      bearScore: round2(bearScore),
      bias,
      summary: `POC ${poc.toFixed(0)} | VA ${val.toFixed(0)}–${vah.toFixed(0)} | Δ3 ${sumDelta3 >= 0 ? '+' : ''}${sumDelta3.toFixed(0)}%${bullAbsorption ? ' • Bull Absorbsiya' : bearAbsorption ? ' • Bear Absorbsiya' : ''}`
    };
  }

  XauApp.ClusterAnalysis = {
    buildVolumeClusters,
    analyzeClusters
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = XauApp.ClusterAnalysis;
  }
})(typeof window !== 'undefined' ? window : globalThis);
