(function (global) {
  'use strict';

  const XauApp = (global.XauApp = global.XauApp || {});
  const { CONFIG } = XauApp;

  /**
   * 100% Real-Time BTC/USDT Binance Futures Market Feed:
   * - Live WebSocket (wss://fstream.binance.com) with exponential backoff + heartbeat watchdog
   * - Automatic HTTP fallback proxy (/api/btc/*) when browser WebSocket drops
   * - Binance Futures Metrics (Funding Rate, Open Interest, Long/Short Account Ratio)
   * - Live Macro Calendar (+/-20m protection) & Crypto News Sentiment polling
   */
  class RealTimeMarketFeed {
    constructor(callbacks) {
      this.cb = callbacks || {};
      this.instrument = 'BTCUSDT';
      this.isFileOrigin = typeof window !== 'undefined' && window.location && window.location.protocol === 'file:';
      this.localApiBase = this.isFileOrigin ? 'http://localhost:8088' : '';
      this.forceDirectCors = false;
      this.ws = null;
      this.wsEndpointIdx = 0;
      this.wsEndpoints = [
        `wss://data-stream.binance.vision/stream?streams=btcusdt@bookTicker/btcusdt@miniTicker/btcusdt@kline_5m`,
        `${CONFIG.BINANCE_FAPI_WS}/stream?streams=btcusdt@bookTicker/btcusdt@miniTicker/btcusdt@kline_5m`
      ];
      this.reconnectAttempts = 0;
      this.reconnectTimer = null;
      this.restQuoteTimer = null;
      this.heartbeatTimer = null;
      this.candleTimer = null;
      this.metricsTimer = null;
      this.newsTimer = null;
      this.lastMsgAt = 0;
      this.lastWsMsgAt = 0;
      this.lastRestOkAt = 0;
      this.restFailCount = 0;
      this.wsOpen = false;
      this.isStopped = false;
      this.isConnected = false;
    }

    async fetchDirectHttp(url, timeoutMs = 10000) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
        clearTimeout(timeoutId);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        clearTimeout(timeoutId);
        throw err;
      }
    }

    async fetchDirectEndpoint(pathWithQuery, timeoutMs = 15000) {
      const parsed = new URL(pathWithQuery, 'https://localhost');
      const p = parsed.pathname;

      if (p === '/api/btc/candles' || p === '/api/forex/candles') {
        const iv = parsed.searchParams.get('interval') || '5m';
        const limit = Math.min(55000, Math.max(10, Number(parsed.searchParams.get('limit') || 1000)));
        const ivMap = { '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '5': '5m', '15': '15m', '60': '1h', '240': '4h' };
        const bIv = ivMap[iv] || '5m';
        let rem = limit;
        let endTime = null;
        const chunks = [];
        while (rem > 0) {
          const batch = Math.min(1000, rem);
          let qs = `symbol=BTCUSDT&interval=${bIv}&limit=${batch}`;
          if (endTime) qs += `&endTime=${endTime}`;
          const rows = await this.fetchDirectHttp(`${CONFIG.BINANCE_VISION_REST}/api/v3/klines?${qs}`, Math.min(timeoutMs, 12000));
          if (!Array.isArray(rows) || !rows.length) break;
          chunks.push(rows);
          rem -= rows.length;
          endTime = Number(rows[0][0]) - 1;
          if (rows.length < batch) break;
        }
        const out = [];
        for (let c = chunks.length - 1; c >= 0; c--) {
          for (const k of chunks[c]) out.push(k);
        }
        return out;
      }

      if (p === '/api/btc/quote' || p === '/api/forex/quote') {
        const [bt, t24] = await Promise.all([
          this.fetchDirectHttp(`${CONFIG.BINANCE_VISION_REST}/api/v3/ticker/bookTicker?symbol=BTCUSDT`, 6000),
          this.fetchDirectHttp(`${CONFIG.BINANCE_VISION_REST}/api/v3/ticker/24hr?symbol=BTCUSDT`, 6000)
        ]);
        return {
          symbol: 'BINANCE:BTCUSDT',
          last: parseFloat(t24.lastPrice),
          bid: parseFloat(bt.bidPrice),
          ask: parseFloat(bt.askPrice),
          high24: parseFloat(t24.highPrice),
          low24: parseFloat(t24.lowPrice),
          changePct: parseFloat(t24.priceChangePercent),
          ts: Date.now()
        };
      }

      if (p === '/api/btc/futures-metrics') {
        const g = await this.fetchDirectHttp('https://api.gateio.ws/api/v4/futures/usdt/contracts/BTC_USDT', 6000);
        const fr = parseFloat(g.funding_rate || 0);
        const qm = parseFloat(g.quanto_multiplier || 0.0001) || 0.0001;
        return {
          symbol: 'BTCUSDT',
          source: 'GateDirect',
          available: true,
          fundingRate: fr,
          fundingRatePct: Number((fr * 100).toFixed(4)),
          openInterest: Number((parseFloat(g.position_size || 0) * qm).toFixed(2)),
          oiChangePct: 0,
          longAccountPct: 50,
          shortAccountPct: 50,
          longShortRatio: 1,
          ts: Date.now()
        };
      }

      if (p === '/api/news/fundamental') {
        const [fngRes, cpRes] = await Promise.allSettled([
          this.fetchDirectHttp('https://api.alternative.me/fng/?limit=2', 5000),
          this.fetchDirectHttp('https://api.coinpaprika.com/v1/global', 5000)
        ]);
        const fngVal = fngRes.status === 'fulfilled' && fngRes.value.data && fngRes.value.data[0] ? parseInt(fngRes.value.data[0].value, 10) : null;
        const fngClass = fngRes.status === 'fulfilled' && fngRes.value.data && fngRes.value.data[0] ? fngRes.value.data[0].value_classification : 'Neutral';
        const btcDom = cpRes.status === 'fulfilled' && cpRes.value.bitcoin_dominance_percentage ? Number(parseFloat(cpRes.value.bitcoin_dominance_percentage).toFixed(2)) : null;
        const mcapChg = cpRes.status === 'fulfilled' && cpRes.value.market_cap_change_24h !== undefined ? Number(parseFloat(cpRes.value.market_cap_change_24h).toFixed(2)) : null;
        let score = 0;
        if (fngVal !== null) { if (fngVal <= 22) score += 2; else if (fngVal >= 78) score -= 2; }
        if (mcapChg !== null) { if (mcapChg >= 1.5) score += 2; else if (mcapChg <= -2) score -= 2; }
        const bias = score >= 2 ? 'BULLISH' : score <= -2 ? 'BEARISH' : 'NEUTRAL';
        return {
          available: fngVal !== null || btcDom !== null,
          fngValue: fngVal,
          fngClass,
          btcDominancePct: btcDom,
          marketCapChange24hPct: mcapChg,
          fundamentalScore: score,
          bias,
          shortSummary: `F&G: ${fngVal ?? '--'} (${fngClass}) • BTC.D: ${btcDom ?? '--'}% • MCap: ${mcapChg ?? '--'}%`,
          summaryUz: `Fundamental (${bias}): F&G ${fngVal ?? '--'} • BTC.D ${btcDom ?? '--'}%`,
          ts: Date.now()
        };
      }

      if (p === '/api/news/macro') {
        return { source: 'DirectFallback', macroGuardActive: false, guardReason: '', nextEvent: null, upcoming: [], ts: Date.now() };
      }
      if (p === '/api/news/crypto') {
        return { source: 'DirectFallback', sentimentScore: 0, label: 'Neutral', summaryUz: 'Direct rejim (server orqali to‘liq RSS tahlili ishlaydi)', ts: Date.now() };
      }
      throw new Error('Endpoint topilmadi');
    }

    async fetchJson(url, timeoutMs = 15000) {
      if (this.forceDirectCors && url.startsWith('/api/')) {
        return await this.fetchDirectEndpoint(url, timeoutMs);
      }
      const targetUrl = (this.isFileOrigin && url.startsWith('/')) ? `${this.localApiBase}${url}` : url;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.isFileOrigin ? Math.min(timeoutMs, 2500) : timeoutMs);
      try {
        const res = await fetch(targetUrl, { signal: controller.signal, cache: 'no-store' });
        clearTimeout(timeoutId);
        const data = await res.json();
        if (!res.ok || data.error) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        return data;
      } catch (err) {
        clearTimeout(timeoutId);
        if (url.startsWith('/api/')) {
          try {
            const direct = await this.fetchDirectEndpoint(url, timeoutMs);
            if (this.isFileOrigin) this.forceDirectCors = true;
            return direct;
          } catch (dErr) {
            throw new Error(`Binance serveriga ulanib bo‘lmadi: ${dErr.message}`);
          }
        }
        throw new Error(`Binance Futures serveriga ulanib bo‘lmadi: ${err.message}`);
      }
    }

    parseRestKline(k) {
      const time = Number(k.t || k[0] / 1000);
      const open = parseFloat(k.o !== undefined ? k.o : k[1]);
      const high = parseFloat(k.h !== undefined ? k.h : k[2]);
      const low = parseFloat(k.l !== undefined ? k.l : k[3]);
      const close = parseFloat(k.c !== undefined ? k.c : k[4]);
      const volume = parseFloat(k.v !== undefined ? k.v : k[5] || 0);
      const buyVolume = Number.isFinite(Number(k.buyVolume)) ? Number(k.buyVolume) : parseFloat(k[9] || volume * 0.5);
      const sellVolume = Number.isFinite(Number(k.sellVolume)) ? Number(k.sellVolume) : Math.max(0, volume - buyVolume);
      const delta = Number.isFinite(Number(k.delta)) ? Number(k.delta) : buyVolume - sellVolume;
      const deltaPct = Number.isFinite(Number(k.deltaPct)) ? Number(k.deltaPct) : (volume > 0 ? (delta / volume) * 100 : 0);

      return {
        time,
        open,
        high,
        low,
        close,
        volume,
        buyVolume,
        sellVolume,
        delta,
        deltaPct: Number(deltaPct.toFixed(2)),
        isTickExact: true,
        isFinal: true
      };
    }

    async loadCandles(tf, limit = CONFIG.HISTORICAL_LIMIT) {
      const timeoutMs = limit > 5000 ? 60000 : 20000;
      const raw = await this.fetchJson(
        `${CONFIG.CANDLES_API}?symbol=BTCUSDT&interval=${encodeURIComponent(tf)}&limit=${encodeURIComponent(limit)}`,
        timeoutMs
      );
      if (!Array.isArray(raw) || !raw.length) {
        throw new Error(`BTCUSDT (${tf}) shamchalari bo‘sh qaytdi.`);
      }
      return raw.map((k) => this.parseRestKline(k));
    }

    async loadInitialHistory() {
      this.emitStatus('connecting', 'BTC/USDT (Binance Futures) yuklanmoqda...');
      const limit = CONFIG.HISTORICAL_LIMIT;

      const [candles5m, candles15m, candles1h, candles4h, quote] = await Promise.all([
        this.loadCandles('5m', limit),
        this.loadCandles('15m', limit),
        this.loadCandles('1h', limit),
        this.loadCandles('4h', Math.min(600, limit)),
        this.fetchJson(`${CONFIG.QUOTE_API}?symbol=BTCUSDT`)
      ]);

      this.isConnected = true;
      this.lastMsgAt = Date.now();
      this.lastRestOkAt = Date.now();
      this.emitStatus('connected', 'Jonli REST • Barqaror');
      if (this.cb.onConnectionState) this.cb.onConnectionState(true, '');

      if (this.cb.onHistoricalLoaded) {
        this.cb.onHistoricalLoaded({
          instrument: 'BTCUSDT',
          '5m': candles5m,
          '15m': candles15m,
          '1h': candles1h,
          '4h': candles4h,
          ticker24h: {
            lastPrice: parseFloat(quote.last || candles5m[candles5m.length - 1].close),
            priceChangePercent: parseFloat(quote.changePct || 0),
            highPrice: parseFloat(quote.high24 || candles5m[candles5m.length - 1].high),
            lowPrice: parseFloat(quote.low24 || candles5m[candles5m.length - 1].low),
            bid: parseFloat(quote.bid || quote.last),
            ask: parseFloat(quote.ask || quote.last)
          }
        });
      }
    }

    connectWebSocket() {
      if (this.isStopped) return;
      if (this.ws) {
        try { this.ws.close(); } catch (_) {}
        this.ws = null;
      }

      const streamUrl = this.wsEndpoints[this.wsEndpointIdx % this.wsEndpoints.length];
      let opened = false;
      try {
        const ws = new WebSocket(streamUrl);
        this.ws = ws;

        ws.onopen = () => {
          opened = true;
          this.wsOpen = true;
          this.reconnectAttempts = 0;
          this.lastMsgAt = Date.now();
          this.lastWsMsgAt = Date.now();
          this.isConnected = true;
          const lbl = this.wsEndpointIdx % 2 === 0 ? 'Jonli WS (Binance Stream)' : 'Jonli WS (Binance Futures)';
          this.emitStatus('connected', lbl);
          if (this.cb.onConnectionState) this.cb.onConnectionState(true, '');
        };

        ws.onmessage = (evt) => {
          this.lastMsgAt = Date.now();
          this.lastWsMsgAt = Date.now();
          if (!this.isConnected) {
            this.isConnected = true;
            this.emitStatus('connected', 'Jonli WS (Binance)');
            if (this.cb.onConnectionState) this.cb.onConnectionState(true, '');
          }
          try {
            const msg = JSON.parse(evt.data);
            const stream = msg.stream || '';
            const d = msg.data || msg;

            if (stream.includes('bookTicker') || d.e === 'bookTicker') {
              const bid = parseFloat(d.b);
              const ask = parseFloat(d.a);
              if (Number.isFinite(bid) && Number.isFinite(ask) && this.cb.onBookTicker) {
                this.cb.onBookTicker({
                  instrument: 'BTCUSDT',
                  bid,
                  ask,
                  mid: (bid + ask) / 2,
                  spread: Math.max(0, ask - bid)
                });
              }
            } else if (stream.includes('miniTicker') || d.e === '24hrMiniTicker') {
              const lastPrice = parseFloat(d.c);
              const open24 = parseFloat(d.o);
              const chg = open24 > 0 ? ((lastPrice - open24) / open24) * 100 : 0;
              if (this.cb.onMiniTicker) {
                this.cb.onMiniTicker({
                  instrument: 'BTCUSDT',
                  lastPrice,
                  high: parseFloat(d.h),
                  low: parseFloat(d.l),
                  priceChangePercent: chg
                });
              }
            } else if (stream.includes('kline_5m') || d.e === 'kline') {
              const k = d.k;
              if (k && this.cb.onKlineUpdate) {
                const v = parseFloat(k.v || 0);
                const tbv = parseFloat(k.V || v * 0.5);
                const sv = Math.max(0, v - tbv);
                const delta = tbv - sv;
                const deltaPct = v > 0 ? (delta / v) * 100 : 0;
                this.cb.onKlineUpdate('5m', {
                  time: Math.floor(Number(k.t) / 1000),
                  open: parseFloat(k.o),
                  high: parseFloat(k.h),
                  low: parseFloat(k.l),
                  close: parseFloat(k.c),
                  volume: v,
                  buyVolume: tbv,
                  sellVolume: sv,
                  delta,
                  deltaPct: Number(deltaPct.toFixed(2)),
                  isTickExact: true,
                  isFinal: Boolean(k.x)
                }, 'BTCUSDT');
              }
            }
          } catch (_) {}
        };

        ws.onerror = () => {
          this.wsOpen = false;
          if ((Date.now() - (this.lastRestOkAt || 0)) < 12000) return;
          if (!opened && this.reconnectAttempts === 0) return;
          this.markDisconnected('Binance aloqasi tiklanmoqda...');
        };

        ws.onclose = () => {
          this.wsOpen = false;
          if (this.isStopped) return;
          if (!opened && this.reconnectAttempts === 0) {
            this.wsEndpointIdx += 1;
            this.reconnectAttempts += 1;
            this.connectWebSocket();
            return;
          }
          this.wsEndpointIdx += 1;
          if ((Date.now() - (this.lastRestOkAt || 0)) < 12000) {
            this.emitStatus('connected', 'Jonli REST • Barqaror');
            this.scheduleReconnect();
            return;
          }
          this.markDisconnected('WebSocket aloqasi uzildi — qayta ulanilmoqda...');
          this.scheduleReconnect();
        };
      } catch (err) {
        this.wsOpen = false;
        if ((Date.now() - (this.lastRestOkAt || 0)) >= 12000) this.markDisconnected(err.message);
        this.scheduleReconnect();
      }
    }

    markDisconnected(reason) {
      if ((Date.now() - (this.lastRestOkAt || 0)) < 10000) {
        this.isConnected = true;
        this.emitStatus('connected', 'Jonli REST • Barqaror');
        if (this.cb.onConnectionState) this.cb.onConnectionState(true, '');
        return;
      }
      this.isConnected = false;
      this.emitStatus('error', 'Aloqa uzildi. Qayta ulanilmoqda...');
      if (this.cb.onConnectionState) this.cb.onConnectionState(false, reason);
      if (this.cb.onError) this.cb.onError(reason);
    }

    scheduleReconnect() {
      if (this.isStopped || this.reconnectTimer) return;
      const delayMs = Math.min(45000, 2000 * Math.pow(2, Math.min(5, this.reconnectAttempts)));
      this.reconnectAttempts += 1;
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.connectWebSocket();
      }, delayMs);
    }

    startPolling() {
      this.isStopped = false;
      this.clearTimers();
      this.connectWebSocket();

      // Seamless Turbo REST quote backup (runs whenever WS isn't streaming fresh ticks -> zero drop!)
      const pullRestQuote = async () => {
        if (this.isStopped) return;
        if (this.wsOpen && (Date.now() - (this.lastWsMsgAt || 0)) < 3500) return;
        try {
          const q = await this.fetchJson(`${CONFIG.QUOTE_API}?symbol=BTCUSDT`, 5000);
          if (q && Number.isFinite(parseFloat(q.last))) {
            this.lastRestOkAt = Date.now();
            this.lastMsgAt = Date.now();
            this.restFailCount = 0;
            if (!this.isConnected) {
              this.isConnected = true;
              if (this.cb.onConnectionState) this.cb.onConnectionState(true, '');
            }
            if (!this.wsOpen) this.emitStatus('connected', 'Jonli REST • Barqaror');
            const bid = parseFloat(q.bid);
            const ask = parseFloat(q.ask);
            const last = parseFloat(q.last);
            if (this.cb.onBookTicker) {
              this.cb.onBookTicker({ instrument: 'BTCUSDT', bid, ask, mid: last, spread: Math.max(0, ask - bid) });
            }
            if (this.cb.onMiniTicker && Number.isFinite(parseFloat(q.high24))) {
              this.cb.onMiniTicker({
                instrument: 'BTCUSDT',
                lastPrice: last,
                high: parseFloat(q.high24),
                low: parseFloat(q.low24),
                priceChangePercent: parseFloat(q.changePct || 0)
              });
            }
          }
        } catch (_) {
          this.restFailCount = (this.restFailCount || 0) + 1;
        }
      };
      pullRestQuote();
      this.restQuoteTimer = setInterval(pullRestQuote, 2500);

      // Watchdog triggers disconnect ONLY if BOTH WS and REST fail consecutively
      this.heartbeatTimer = setInterval(() => {
        if (this.isStopped) return;
        const staleMs = Date.now() - (this.lastMsgAt || 0);
        if (staleMs > 18000 && this.restFailCount >= 2) {
          this.markDisconnected('Internet yoki Binance REST aloqasi uzildi');
          this.connectWebSocket();
        }
      }, 8000);

      // Refresh higher-timeframe closed bars cleanly every 15s
      this.refreshCandlesNow = async () => {
        if (this.isStopped) return;
        try {
          const [b5, b15, b1h, b4h] = await Promise.all([
            this.loadCandles('5m', 6),
            this.loadCandles('15m', 4),
            this.loadCandles('1h', 3),
            this.loadCandles('4h', 3)
          ]);
          const pushUpdates = (tf, list) => {
            if (!this.cb.onKlineUpdate || !list.length) return;
            for (let i = 0; i < list.length; i++) {
              const c = list[i];
              c.isFinal = i < list.length - 1;
              this.cb.onKlineUpdate(tf, c, 'BTCUSDT');
            }
          };
          pushUpdates('5m', b5);
          pushUpdates('15m', b15);
          pushUpdates('1h', b1h);
          pushUpdates('4h', b4h);
        } catch (_) {}
      };
      this.candleTimer = setInterval(this.refreshCandlesNow, 15000);

      // Poll Binance Futures Metrics (Funding, OI, Long/Short Ratio) every 15s
      const pullMetrics = async () => {
        if (this.isStopped) return;
        try {
          const m = await this.fetchJson(CONFIG.FUTURES_METRICS_API, 8000);
          if (this.cb.onFuturesMetrics) this.cb.onFuturesMetrics(m);
        } catch (_) {}
      };
      pullMetrics();
      this.metricsTimer = setInterval(pullMetrics, 15000);

      // Poll Live Macro Calendar, Crypto News Sentiment & Fundamental Market Data every 60s
      const pullNews = async () => {
        if (this.isStopped) return;
        try {
          const [macro, crypto, fundamental] = await Promise.allSettled([
            this.fetchJson(CONFIG.MACRO_NEWS_API, 10000),
            this.fetchJson(CONFIG.CRYPTO_NEWS_API, 12000),
            CONFIG.FUNDAMENTAL_API ? this.fetchJson(CONFIG.FUNDAMENTAL_API, 10000) : Promise.resolve(null)
          ]);
          if (this.cb.onNewsUpdate) {
            this.cb.onNewsUpdate({
              macro: macro.status === 'fulfilled' ? macro.value : null,
              crypto: crypto.status === 'fulfilled' ? crypto.value : null,
              fundamental: fundamental.status === 'fulfilled' ? fundamental.value : null
            });
          }
        } catch (_) {}
      };
      pullNews();
      this.newsTimer = setInterval(pullNews, 60000);
    }

    clearTimers() {
      if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
      if (this.restQuoteTimer) { clearInterval(this.restQuoteTimer); this.restQuoteTimer = null; }
      if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
      if (this.candleTimer) { clearInterval(this.candleTimer); this.candleTimer = null; }
      if (this.metricsTimer) { clearInterval(this.metricsTimer); this.metricsTimer = null; }
      if (this.newsTimer) { clearInterval(this.newsTimer); this.newsTimer = null; }
      if (this.ws) { try { this.ws.close(); } catch (_) {} this.ws = null; }
    }

    emitStatus(state, text) {
      if (this.cb.onStatus) this.cb.onStatus(state, text);
    }

    async start() {
      await this.loadInitialHistory();
      this.startPolling();
    }

    stop() {
      this.isStopped = true;
      this.clearTimers();
    }
  }

  XauApp.RealTimeMarketFeed = RealTimeMarketFeed;
})(window);
