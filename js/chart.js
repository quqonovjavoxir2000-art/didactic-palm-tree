(function (global) {
  'use strict';

  const XauApp = (global.XauApp = global.XauApp || {});

  /**
   * Custom Series Primitive for TradingView Lightweight Charts v4.1+
   * Draws shaded Order Block, FVG, and Fibonacci OTE boxes directly in chart coordinates.
   */
  class SmcZonesPrimitive {
    constructor() {
      this._zones = [];
      this._fib = null;
      this._showFib = true;
      this._series = null;
      this._chart = null;
    }

    attached({ chart, series }) {
      this._chart = chart;
      this._series = series;
    }

    detached() {
      this._chart = null;
      this._series = null;
    }

    setZones(zones) {
      this._zones = Array.isArray(zones) ? zones : [];
    }

    setFibonacci(fib, showFib) {
      this._fib = fib && fib.valid ? fib : null;
      this._showFib = Boolean(showFib);
    }

    paneViews() {
      const self = this;
      return [
        {
          zOrder: () => 'bottom',
          renderer: () => ({
            draw: (target) => {
              if (!self._series || !self._chart) return;
              target.useBitmapCoordinateSpace((scope) => {
                const ctx = scope.context;
                const timeScale = self._chart.timeScale();
                const width = scope.bitmapSize.width;
                const hRatio = scope.horizontalPixelRatio;
                const vRatio = scope.verticalPixelRatio;
                const visRange = timeScale.getVisibleRange();

                ctx.save();

                // 1. Draw Fibonacci Retracement/Extension & OTE zone cleanly on right 38% of chart
                if (self._showFib && self._fib) {
                  const fib = self._fib;
                  const xLeft = Math.round(width * 0.62);
                  const xRight = width - 4 * hRatio;

                  // Shaded OTE 0.50 - 0.786
                  const yOteTop = self._series.priceToCoordinate(fib.oteHigh);
                  const yOteBot = self._series.priceToCoordinate(fib.oteLow);
                  if (yOteTop !== null && yOteBot !== null) {
                    const topPx = Math.min(yOteTop, yOteBot) * vRatio;
                    const hPx = Math.max(2, Math.abs(yOteBot - yOteTop) * vRatio);
                    ctx.fillStyle = 'rgba(234, 179, 8, 0.08)';
                    ctx.fillRect(xLeft, topPx, xRight - xLeft, hPx);
                  }

                  // Golden OTE 0.618 - 0.705
                  const yGoldTop = self._series.priceToCoordinate(fib.goldenOteHigh);
                  const yGoldBot = self._series.priceToCoordinate(fib.goldenOteLow);
                  if (yGoldTop !== null && yGoldBot !== null) {
                    const topPx = Math.min(yGoldTop, yGoldBot) * vRatio;
                    const hPx = Math.max(2, Math.abs(yGoldBot - yGoldTop) * vRatio);
                    ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
                    ctx.fillRect(xLeft, topPx, xRight - xLeft, hPx);
                    ctx.fillStyle = '#fbbf24';
                    ctx.font = `${Math.round(9.5 * vRatio)}px JetBrains Mono, monospace`;
                    ctx.fillText(`OTE 0.618-0.705 (${fib.anchorSource})`, xLeft + 6 * hRatio, topPx + 10 * vRatio);
                  }

                  // Key Fibonacci lines
                  for (const lvl of fib.levelsList) {
                    const y = self._series.priceToCoordinate(lvl.price);
                    if (y === null) continue;
                    const yPx = y * vRatio;
                    const isGolden = lvl.ratio === 0.618 || lvl.ratio === 0.705 || lvl.ratio === 0.65;
                    const isExt = lvl.isExtension;
                    ctx.strokeStyle = isExt
                      ? 'rgba(56, 189, 248, 0.55)'
                      : isGolden
                        ? 'rgba(245, 158, 11, 0.75)'
                        : 'rgba(148, 163, 184, 0.35)';
                    ctx.lineWidth = Math.max(1, (isGolden ? 1.3 : 1) * vRatio);
                    ctx.setLineDash(isExt ? [4 * hRatio, 4 * hRatio] : []);
                    ctx.beginPath();
                    ctx.moveTo(xLeft, yPx);
                    ctx.lineTo(xRight, yPx);
                    ctx.stroke();

                    ctx.fillStyle = isExt ? '#38bdf8' : isGolden ? '#fbbf24' : '#94a3b8';
                    ctx.font = `${Math.round(9 * vRatio)}px JetBrains Mono, monospace`;
                    ctx.fillText(`${lvl.label} (${lvl.price.toFixed(2)})`, xLeft + 4 * hRatio, yPx - 3 * vRatio);
                  }
                  ctx.setLineDash([]);
                }

                // 2. Draw SMC OB & FVG Boxes
                for (let i = 0; i < self._zones.length; i++) {
                  const z = self._zones[i];
                  if (visRange && z.time > visRange.to) continue;

                  const yTop = self._series.priceToCoordinate(z.high);
                  const yBot = self._series.priceToCoordinate(z.low);
                  if (yTop === null || yBot === null) continue;

                  let xStart = timeScale.timeToCoordinate(z.time);
                  if (xStart === null) xStart = 0;

                  const xPx = Math.max(0, xStart * hRatio);
                  const yPx = Math.min(yTop, yBot) * vRatio;
                  const hPx = Math.max(2, Math.abs(yBot - yTop) * vRatio);
                  const wPx = Math.max(12, width - xPx);

                  ctx.fillStyle = z.fill;
                  ctx.fillRect(xPx, yPx, wPx, hPx);

                  ctx.strokeStyle = z.border;
                  ctx.lineWidth = Math.max(1, vRatio);
                  ctx.strokeRect(xPx, yPx, wPx, hPx);

                  if (z.label && hPx >= 10 * vRatio) {
                    ctx.fillStyle = z.textColor;
                    ctx.font = `${Math.round(10 * vRatio)}px Inter, sans-serif`;
                    ctx.fillText(z.label, xPx + 6 * hRatio, yPx + 11 * vRatio);
                  }
                }
                ctx.restore();
              });
            }
          })
        }
      ];
    }
  }

  class ChartManager {
    constructor(mainEl, rsiEl, onCrosshairMove) {
      this.mainEl = mainEl;
      this.rsiEl = rsiEl;
      this.onCrosshairMove = onCrosshairMove;

      this.mainChart = null;
      this.rsiChart = null;
      this.candleSeries = null;
      this.volumeSeries = null;
      this.ema50Series = null;
      this.ema200Series = null;
      this.rsiSeries = null;

      this.smcPrimitive = null;
      this.tradePriceLines = [];
      this.smcFallbackLines = [];

      this.showEma = true;
      this.showSmc = true;
      this.showFib = true;
      this.showRsi = true;

      this.init();
    }

    init() {
      const LWC = global.LightweightCharts;
      if (!LWC) {
        throw new Error('TradingView Lightweight Charts kutubxonasi yuklanmadi.');
      }

      const commonOptions = {
        layout: {
          background: { type: LWC.ColorType.Solid, color: '#131722' },
          textColor: '#9ca3af',
          fontFamily: "'Inter', sans-serif",
          fontSize: 11
        },
        grid: {
          vertLines: { color: 'rgba(42, 46, 57, 0.5)' },
          horzLines: { color: 'rgba(42, 46, 57, 0.5)' }
        },
        crosshair: {
          mode: LWC.CrosshairMode.Normal,
          vertLine: { color: '#4b5563', labelBackgroundColor: '#2962ff' },
          horzLine: { color: '#4b5563', labelBackgroundColor: '#2962ff' }
        },
        rightPriceScale: {
          borderColor: '#2a2e39',
          scaleMargins: { top: 0.12, bottom: 0.16 }
        },
        timeScale: {
          borderColor: '#2a2e39',
          timeVisible: true,
          secondsVisible: false,
          rightOffset: 12
        }
      };

      this.mainChart = LWC.createChart(this.mainEl, {
        ...commonOptions,
        width: this.mainEl.clientWidth,
        height: this.mainEl.clientHeight
      });

      this.candleSeries = this.mainChart.addCandlestickSeries({
        upColor: '#089981',
        downColor: '#f23645',
        borderVisible: false,
        wickUpColor: '#089981',
        wickDownColor: '#f23645',
        priceFormat: { type: 'price', precision: 2, minMove: 0.01 }
      });

      this.volumeSeries = this.mainChart.addHistogramSeries({
        priceFormat: { type: 'volume' },
        priceScaleId: '',
        color: 'rgba(41, 98, 255, 0.25)'
      });
      this.volumeSeries.priceScale().applyOptions({
        scaleMargins: { top: 0.85, bottom: 0 }
      });

      this.ema50Series = this.mainChart.addLineSeries({
        color: '#38bdf8',
        lineWidth: 1.5,
        priceLineVisible: false,
        lastValueVisible: true,
        title: 'EMA 50'
      });

      this.ema200Series = this.mainChart.addLineSeries({
        color: '#c084fc',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
        title: 'EMA 200'
      });

      try {
        if (typeof this.candleSeries.attachPrimitive === 'function') {
          this.smcPrimitive = new SmcZonesPrimitive();
          this.candleSeries.attachPrimitive(this.smcPrimitive);
        }
      } catch (_) {
        this.smcPrimitive = null;
      }

      this.rsiChart = LWC.createChart(this.rsiEl, {
        ...commonOptions,
        width: this.rsiEl.clientWidth,
        height: this.rsiEl.clientHeight,
        rightPriceScale: {
          borderColor: '#2a2e39',
          scaleMargins: { top: 0.1, bottom: 0.1 }
        },
        timeScale: {
          borderColor: '#2a2e39',
          timeVisible: true,
          secondsVisible: false,
          rightOffset: 12
        }
      });

      this.rsiSeries = this.rsiChart.addLineSeries({
        color: '#a855f7',
        lineWidth: 1.8,
        priceLineVisible: false,
        lastValueVisible: true,
        autoscaleInfoProvider: () => ({
          priceRange: { minValue: 15, maxValue: 85 }
        })
      });

      this.rsiSeries.createPriceLine({
        price: 70,
        color: 'rgba(242, 54, 69, 0.55)',
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        axisLabelVisible: true,
        title: ''
      });
      this.rsiSeries.createPriceLine({
        price: 30,
        color: 'rgba(8, 153, 129, 0.55)',
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        axisLabelVisible: true,
        title: ''
      });
      this.rsiSeries.createPriceLine({
        price: 50,
        color: 'rgba(120, 123, 134, 0.35)',
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dotted,
        axisLabelVisible: false,
        title: ''
      });

      let syncing = false;
      this.mainChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        if (syncing || !range || !this.showRsi) return;
        syncing = true;
        try { this.rsiChart.timeScale().setVisibleLogicalRange(range); } catch (_) {}
        syncing = false;
      });
      this.rsiChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        if (syncing || !range || !this.showRsi) return;
        syncing = true;
        try { this.mainChart.timeScale().setVisibleLogicalRange(range); } catch (_) {}
        syncing = false;
      });

      this.mainChart.subscribeCrosshairMove((param) => {
        if (!this.onCrosshairMove) return;
        const candle = param.seriesData ? param.seriesData.get(this.candleSeries) : null;
        const e50 = param.seriesData ? param.seriesData.get(this.ema50Series) : null;
        const e200 = param.seriesData ? param.seriesData.get(this.ema200Series) : null;
        this.onCrosshairMove({ candle, ema50: e50, ema200: e200 });
      });

      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.mainEl);
      this.resizeObserver.observe(this.rsiEl);
    }

    resize() {
      if (this.mainChart && this.mainEl.clientWidth > 0 && this.mainEl.clientHeight > 0) {
        this.mainChart.applyOptions({ width: this.mainEl.clientWidth, height: this.mainEl.clientHeight });
      }
      if (this.rsiChart && this.rsiEl.clientWidth > 0 && this.rsiEl.clientHeight > 0) {
        this.rsiChart.applyOptions({ width: this.rsiEl.clientWidth, height: this.rsiEl.clientHeight });
      }
    }

    setFullData(candles, indicators, smc, fib = null) {
      this.candleSeries.setData(candles);
      this.volumeSeries.setData(
        candles.map((c) => ({
          time: c.time,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(8, 153, 129, 0.25)' : 'rgba(242, 54, 69, 0.25)'
        }))
      );

      this.updateIndicators(indicators);
      this.updateSmcZones(smc, fib);
    }

    updateLastCandle(candle) {
      this.candleSeries.update(candle);
      this.volumeSeries.update({
        time: candle.time,
        value: candle.volume,
        color: candle.close >= candle.open ? 'rgba(8, 153, 129, 0.25)' : 'rgba(242, 54, 69, 0.25)'
      });
    }

    updateIndicators(indicators) {
      if (!indicators) return;
      this.ema50Series.setData(this.showEma ? indicators.ema50Series : []);
      this.ema200Series.setData(this.showEma ? indicators.ema200Series : []);
      this.rsiSeries.setData(indicators.rsiSeries || []);
    }

    updateFibonacci(fib) {
      if (this.smcPrimitive) {
        this.smcPrimitive.setFibonacci(fib, this.showFib);
        this.mainChart.applyOptions({});
      }
    }

    updateSmcZones(smc, fib = null) {
      for (const line of this.smcFallbackLines) {
        try { this.candleSeries.removePriceLine(line); } catch (_) {}
      }
      this.smcFallbackLines = [];

      if (this.smcPrimitive) {
        this.smcPrimitive.setFibonacci(fib, this.showFib);
      }

      if (!this.showSmc || !smc) {
        if (this.smcPrimitive) {
          this.smcPrimitive.setZones([]);
          this.mainChart.applyOptions({});
        }
        try { this.candleSeries.setMarkers([]); } catch (_) {}
        return;
      }

      const zones = [];
      for (const ob of (smc.bullishOBs || []).slice(-3)) {
        zones.push({
          time: ob.time,
          high: ob.high,
          low: ob.low,
          fill: ob.isIdeal ? 'rgba(16, 185, 129, 0.22)' : 'rgba(16, 185, 129, 0.12)',
          border: ob.isIdeal ? 'rgba(52, 211, 153, 0.85)' : 'rgba(16, 185, 129, 0.45)',
          textColor: '#34d399',
          label: ob.isIdeal ? `★ Bull OB (${ob.quality}%)` : 'Bull OB'
        });
      }
      for (const ob of (smc.bearishOBs || []).slice(-3)) {
        zones.push({
          time: ob.time,
          high: ob.high,
          low: ob.low,
          fill: ob.isIdeal ? 'rgba(239, 68, 68, 0.22)' : 'rgba(239, 68, 68, 0.12)',
          border: ob.isIdeal ? 'rgba(248, 113, 113, 0.85)' : 'rgba(239, 68, 68, 0.45)',
          textColor: '#f87171',
          label: ob.isIdeal ? `★ Bear OB (${ob.quality}%)` : 'Bear OB'
        });
      }
      for (const fvg of (smc.bullishFVGs || []).slice(-3)) {
        zones.push({
          time: fvg.time,
          high: fvg.high,
          low: fvg.low,
          fill: 'rgba(56, 189, 248, 0.12)',
          border: 'rgba(56, 189, 248, 0.45)',
          textColor: '#38bdf8',
          label: 'Bull FVG'
        });
      }
      for (const fvg of (smc.bearishFVGs || []).slice(-3)) {
        zones.push({
          time: fvg.time,
          high: fvg.high,
          low: fvg.low,
          fill: 'rgba(251, 191, 36, 0.12)',
          border: 'rgba(251, 191, 36, 0.45)',
          textColor: '#fbbf24',
          label: 'Bear FVG'
        });
      }

      if (this.smcPrimitive) {
        this.smcPrimitive.setZones(zones);
        this.mainChart.applyOptions({});
      }

      // Liquidity Sweep markers
      const markers = [];
      const st = smc.structure || {};
      if (st.sweptLow && st.sweepLowTime) {
        markers.push({
          time: st.sweepLowTime,
          position: 'belowBar',
          color: '#22c55e',
          shape: 'arrowUp',
          text: 'Liq Sweep ↓'
        });
      }
      if (st.sweptHigh && st.sweepHighTime) {
        markers.push({
          time: st.sweepHighTime,
          position: 'aboveBar',
          color: '#f23645',
          shape: 'arrowDown',
          text: 'Liq Sweep ↑'
        });
      }
      markers.sort((a, b) => a.time - b.time);
      try { this.candleSeries.setMarkers(markers); } catch (_) {}

      const LWC = global.LightweightCharts;
      if (smc.sr) {
        for (const s of (smc.sr.supports || []).slice(0, 2)) {
          this.smcFallbackLines.push(
            this.candleSeries.createPriceLine({
              price: s.price,
              color: 'rgba(34, 197, 94, 0.45)',
              lineWidth: 1,
              lineStyle: LWC.LineStyle.Dotted,
              axisLabelVisible: true,
              title: `SUP (${s.touches}x)`
            })
          );
        }
        for (const r of (smc.sr.resistances || []).slice(0, 2)) {
          this.smcFallbackLines.push(
            this.candleSeries.createPriceLine({
              price: r.price,
              color: 'rgba(239, 68, 68, 0.45)',
              lineWidth: 1,
              lineStyle: LWC.LineStyle.Dotted,
              axisLabelVisible: true,
              title: `RES (${r.touches}x)`
            })
          );
        }
      }
    }

    /**
     * Draws Entry (Blue), SL (Red), and TP1, TP2, TP3 (Green shades) on the chart.
     */
    setTradeLines(levelsList) {
      for (const line of this.tradePriceLines) {
        try { this.candleSeries.removePriceLine(line); } catch (_) {}
      }
      this.tradePriceLines = [];

      if (!Array.isArray(levelsList) || !levelsList.length) return;
      const LWC = global.LightweightCharts;

      for (const item of levelsList) {
        if (!item) continue;
        const prefix = item.prefix ? `${item.prefix} ` : '';

        this.tradePriceLines.push(
          this.candleSeries.createPriceLine({
            price: item.entryPrice,
            color: '#2962ff',
            lineWidth: 2,
            lineStyle: item.isPending ? LWC.LineStyle.Dashed : LWC.LineStyle.Solid,
            axisLabelVisible: true,
            title: `${prefix}${item.orderType}`
          })
        );

        this.tradePriceLines.push(
          this.candleSeries.createPriceLine({
            price: item.slPrice,
            color: '#f23645',
            lineWidth: 2,
            lineStyle: LWC.LineStyle.Solid,
            axisLabelVisible: true,
            title: `${prefix}SL`
          })
        );

        const tpTarget = Number.isFinite(item.tpPrice) ? item.tpPrice : item.tp2Price;
        if (Number.isFinite(tpTarget)) {
          this.tradePriceLines.push(
            this.candleSeries.createPriceLine({
              price: tpTarget,
              color: '#089981',
              lineWidth: 2,
              lineStyle: LWC.LineStyle.Solid,
              axisLabelVisible: true,
              title: `${prefix}TP (1:${item.rr || 2})`
            })
          );
        }
      }
    }

    setVisibility({ showEma, showSmc, showFib, showRsi }, indicators, smc, fib = null) {
      if (typeof showEma === 'boolean') this.showEma = showEma;
      if (typeof showSmc === 'boolean') this.showSmc = showSmc;
      if (typeof showFib === 'boolean') this.showFib = showFib;
      if (typeof showRsi === 'boolean') this.showRsi = showRsi;

      this.updateIndicators(indicators);
      this.updateSmcZones(smc, fib);
    }

    fitContent() {
      this.mainChart.timeScale().fitContent();
    }
  }

  XauApp.ChartManager = ChartManager;
})(window);
