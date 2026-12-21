(function (global) {
  'use strict';

  const XauApp = (global.XauApp = global.XauApp || {});
  const {
    CONFIG,
    RealTimeMarketFeed,
    Indicators,
    SMC,
    Signals,
    ClusterAnalysis,
    ChartManager,
    VirtualTradingEngine,
    BacktestEngine,
    AiAdvisor
  } = XauApp;

  const state = {
    activeInstrument: 'BTCUSDT',
    activeTf: CONFIG.DEFAULT_TIMEFRAME,
    candles: { '5m': [], '15m': [], '1h': [], '4h': [] },
    indicators: { '5m': null, '15m': null, '1h': null, '4h': null },
    smc: { '5m': null, '15m': null, '1h': null, '4h': null },
    signalResult: { activeSignal: null, bestCandidate: null, alignment: null, fib: null },
    cluster: null,
    futuresMetrics: null,
    macroNews: null,
    cryptoNews: null,
    fundamental: null,
    slFilter: 'ALL',
    market: {
      instrument: 'BTCUSDT',
      price: null,
      prevPrice: null,
      bid: null,
      ask: null,
      spread: null,
      high24: null,
      low24: null,
      changePct24: null
    },
    chartReady: false,
    lastBacktestCurve: null,
    lastBacktestInitial: CONFIG.INITIAL_BALANCE,
    lastHeavyEvalAt: 0,
    lastUiTickAt: 0
  };

  const el = {
    livePrice: document.getElementById('livePrice'),
    priceChangePct: document.getElementById('priceChangePct'),
    statHigh24: document.getElementById('statHigh24'),
    statLow24: document.getElementById('statLow24'),
    statBidAsk: document.getElementById('statBidAsk'),
    wsStatusBadge: document.getElementById('wsStatusBadge'),
    wsStatusText: document.getElementById('wsStatusText'),
    feedErrorBanner: document.getElementById('feedErrorBanner'),
    feedErrorMsg: document.getElementById('feedErrorMsg'),
    retryConnectionBtn: document.getElementById('retryConnectionBtn'),
    headerBalance: document.getElementById('headerBalance'),
    resetAccountBtn: document.getElementById('resetAccountBtn'),
    brandIcon: document.getElementById('brandIcon'),
    brandTitle: document.getElementById('brandTitle'),
    brandSub: document.getElementById('brandSub'),
    instBtcBtn: document.getElementById('instBtcBtn'),
    tf5mBtn: document.getElementById('tf5mBtn'),
    tf15mBtn: document.getElementById('tf15mBtn'),
    tf1hBtn: document.getElementById('tf1hBtn'),
    tf4hBtn: document.getElementById('tf4hBtn'),
    toggleEmaBtn: document.getElementById('toggleEmaBtn'),
    toggleFibBtn: document.getElementById('toggleFibBtn'),
    toggleSmcBtn: document.getElementById('toggleSmcBtn'),
    toggleRsiBtn: document.getElementById('toggleRsiBtn'),
    activeTfLabel: document.getElementById('activeTfLabel'),
    legO: document.getElementById('legO'),
    legH: document.getElementById('legH'),
    legL: document.getElementById('legL'),
    legC: document.getElementById('legC'),
    legEma50: document.getElementById('legEma50'),
    legEma200: document.getElementById('legEma200'),
    rsiPaneWrapper: document.getElementById('rsiPaneWrapper'),
    rsiLiveVal: document.getElementById('rsiLiveVal'),
    safetyAlertBanner: document.getElementById('safetyAlertBanner'),
    safetyAlertText: document.getElementById('safetyAlertText'),
    resumeSafetyBtn: document.getElementById('resumeSafetyBtn'),
    signalContent: document.getElementById('signalContent'),
    autoTradeToggle: document.getElementById('autoTradeToggle'),
    riskPctSelect: document.getElementById('riskPctSelect'),
    // Prop Firm KPIs
    accBalance: document.getElementById('accBalance'),
    accEquity: document.getElementById('accEquity'),
    accDailyProfit: document.getElementById('accDailyProfit'),
    accDailyLoss: document.getElementById('accDailyLoss'),
    accTotalPnl: document.getElementById('accTotalPnl'),
    accMaxDd: document.getElementById('accMaxDd'),
    accWinRate: document.getElementById('accWinRate'),
    accProfitFactor: document.getElementById('accProfitFactor'),
    accTotalTrades: document.getElementById('accTotalTrades'),
    accWinLossCounts: document.getElementById('accWinLossCounts'),
    accConsecWL: document.getElementById('accConsecWL'),
    accOpenTrades: document.getElementById('accOpenTrades'),
    accRiskUsed: document.getElementById('accRiskUsed'),
    accRemainingRisk: document.getElementById('accRemainingRisk'),
    accDailyTrades: document.getElementById('accDailyTrades'),
    accRemainingTrades: document.getElementById('accRemainingTrades'),
    accHtfTrends: document.getElementById('accHtfTrends'),
    accSignalQuality: document.getElementById('accSignalQuality'),
    accInstSplit: document.getElementById('accInstSplit'),
    // AI Market Analysis Panel
    aiDecisionBadge: document.getElementById('aiDecisionBadge'),
    aiDecisionReason: document.getElementById('aiDecisionReason'),
    ai4hTrend: document.getElementById('ai4hTrend'),
    ai1hTrend: document.getElementById('ai1hTrend'),
    ai15mSetup: document.getElementById('ai15mSetup'),
    ai5mEntry: document.getElementById('ai5mEntry'),
    aiFibZone: document.getElementById('aiFibZone'),
    aiNextLiq: document.getElementById('aiNextLiq'),
    aiSrLevels: document.getElementById('aiSrLevels'),
    aiClusterInfo: document.getElementById('aiClusterInfo'),
    aiFundamentalInfo: document.getElementById('aiFundamentalInfo'),
    aiNewsSentiment: document.getElementById('aiNewsSentiment'),
    aiMarketState: document.getElementById('aiMarketState'),
    aiBuyConfs: document.getElementById('aiBuyConfs'),
    aiSellConfs: document.getElementById('aiSellConfs'),
    // Matrix & News
    lastCandleTime: document.getElementById('lastCandleTime'),
    matSession: document.getElementById('matSession'),
    matSpread: document.getElementById('matSpread'),
    matAdxVwap: document.getElementById('matAdxVwap'),
    matStochRsi: document.getElementById('matStochRsi'),
    matSweep: document.getElementById('matSweep'),
    matFootprint: document.getElementById('matFootprint'),
    matCluster: document.getElementById('matCluster'),
    matFuturesMetrics: document.getElementById('matFuturesMetrics'),
    matFundamental: document.getElementById('matFundamental'),
    matIdealOb: document.getElementById('matIdealOb'),
    newsAlertBox: document.getElementById('newsAlertBox'),
    newsImpactBadge: document.getElementById('newsImpactBadge'),
    newsEventName: document.getElementById('newsEventName'),
    newsCountdown: document.getElementById('newsCountdown'),
    cryptoNewsSummary: document.getElementById('cryptoNewsSummary'),
    fundamentalNewsSummary: document.getElementById('fundamentalNewsSummary'),
    // Bottom Tables & SL Dashboard
    pendingCountBadge: document.getElementById('pendingCountBadge'),
    activeCountBadge: document.getElementById('activeCountBadge'),
    historyCountBadge: document.getElementById('historyCountBadge'),
    slCountBadge: document.getElementById('slCountBadge'),
    aiSignalsCountBadge: document.getElementById('aiSignalsCountBadge'),
    pendingTableBody: document.getElementById('pendingTableBody'),
    activeTableBody: document.getElementById('activeTableBody'),
    historyTableBody: document.getElementById('historyTableBody'),
    slFilterButtons: document.getElementById('slFilterButtons'),
    slSummaryBanner: document.getElementById('slSummaryBanner'),
    slBacktestCompareBox: document.getElementById('slBacktestCompareBox'),
    slMonthlyBreakdownBox: document.getElementById('slMonthlyBreakdownBox'),
    slAnalysisTableBody: document.getElementById('slAnalysisTableBody'),
    testAiSlRecommendationBtn: document.getElementById('testAiSlRecommendationBtn'),
    aiSignalsTableBody: document.getElementById('aiSignalsTableBody'),
    ordersPanel: document.querySelector('.orders-panel'),
    btInstSelect: document.getElementById('btInstSelect'),
    btBarsSelect: document.getElementById('btBarsSelect'),
    runBacktestBtn: document.getElementById('runBacktestBtn'),
    runAiOptimizeBtn: document.getElementById('runAiOptimizeBtn'),
    btStatusText: document.getElementById('btStatusText'),
    btResultsContainer: document.getElementById('btResultsContainer'),
    // Modals
    openPropSettingsBtn: document.getElementById('openPropSettingsBtn'),
    propSettingsModal: document.getElementById('propSettingsModal'),
    closePropModalBtn: document.getElementById('closePropModalBtn'),
    savePropSettingsBtn: document.getElementById('savePropSettingsBtn'),
    scoreWeightsGrid: document.getElementById('scoreWeightsGrid'),
    openAiSettingsBtn: document.getElementById('openAiSettingsBtn'),
    aiSettingsModal: document.getElementById('aiSettingsModal'),
    closeAiModalBtn: document.getElementById('closeAiModalBtn'),
    cfgSoundCheck: document.getElementById('cfgSoundCheck'),
    cfgBrowserNotifCheck: document.getElementById('cfgBrowserNotifCheck'),
    reqNotifPermBtn: document.getElementById('reqNotifPermBtn'),
    cfgTgToken: document.getElementById('cfgTgToken'),
    cfgTgChatId: document.getElementById('cfgTgChatId'),
    testTelegramBtn: document.getElementById('testTelegramBtn'),
    tgTestStatus: document.getElementById('tgTestStatus'),
    saveAiSettingsBtn: document.getElementById('saveAiSettingsBtn')
  };

  function fmtPrice(v) {
    return Number.isFinite(v) ? v.toFixed(2) : '--';
  }

  function fmtUsd(v) {
    if (!Number.isFinite(v)) return '$0.00';
    const sign = v < 0 ? '-' : '';
    return `${sign}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function fmtTime(ms) {
    return new Date(ms).toLocaleTimeString('uz-UZ', {
      timeZone: 'Asia/Tashkent',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function fmtDateTime(ms) {
    return new Date(ms).toLocaleString('uz-UZ', {
      timeZone: 'Asia/Tashkent',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let chartManager;
  const aiAdvisor = new AiAdvisor(() => {
    renderAiSignalsLog();
  });

  const trading = new VirtualTradingEngine(
    () => {
      renderTradingUI();
      syncChartTradeLines();
    },
    (eventType, order, exitPrice, pnl) => {
      aiAdvisor.notifyOrderLifecycle(eventType, order, exitPrice, pnl).then((slReport) => {
        if (slReport) renderSlDashboard();
      });
      if (eventType === 'SL') {
        renderSlDashboard();
      }
    }
  );

  function initChart() {
    chartManager = new ChartManager(
      document.getElementById('mainChartContainer'),
      document.getElementById('rsiChartContainer'),
      ({ candle, ema50, ema200 }) => {
        if (candle) {
          el.legO.textContent = fmtPrice(candle.open);
          el.legH.textContent = fmtPrice(candle.high);
          el.legL.textContent = fmtPrice(candle.low);
          el.legC.textContent = fmtPrice(candle.close);
          if (ema50) el.legEma50.textContent = fmtPrice(ema50.value);
          if (ema200) el.legEma200.textContent = fmtPrice(ema200.value);
        } else {
          renderLegendLatest();
        }
      }
    );
  }

  function recomputeAnalysis(tf) {
    const candles = state.candles[tf];
    if (!candles || !candles.length) return;
    const stMult = (tf === '1h' || tf === '4h') ? (CONFIG.SUPERTREND_MULT_HTF || 2.8) : (CONFIG.SUPERTREND_MULT_LTF || 2.6);
    const ind = Indicators.analyzeIndicators(candles, { supertrendMult: stMult });
    const oteBars = tf === '1h' || tf === '4h' ? 24 : 32;
    const smc = SMC.analyzeSMC(candles, ind.atr, oteBars);
    state.indicators[tf] = ind;
    state.smc[tf] = smc;
  }

  function getAnalysisContext() {
    const ind5 = state.indicators['5m'];
    const closed5 = ind5 && ind5.closedCandle ? ind5.closedCandle : null;
    const instCfg = (CONFIG.INSTRUMENTS && CONFIG.INSTRUMENTS.BTCUSDT) || {};
    const parityMode = Boolean(CONFIG.BACKTEST_PARITY_MODE);
    const refPrice = closed5 ? closed5.close : state.market.price;
    const refSpread = parityMode
      ? refPrice * (instCfg.spreadPct || 0.00002)
      : (Number.isFinite(state.market.spread) ? state.market.spread : refPrice * (instCfg.spreadPct || 0.00002));
    const halfSpread = refSpread * 0.5;
    const atr5 = (ind5 && ind5.atr) || ((refPrice || 50000) * 0.0012);
    state.cluster = ClusterAnalysis && state.candles['5m'].length >= 25
      ? ClusterAnalysis.analyzeClusters(state.candles['5m'], state.candles['15m'], refPrice, atr5)
      : null;
    return {
      instrument: 'BTCUSDT',
      currentPrice: refPrice,
      bid: parityMode ? refPrice - halfSpread : (Number.isFinite(state.market.bid) ? state.market.bid : refPrice - halfSpread),
      ask: parityMode ? refPrice + halfSpread : (Number.isFinite(state.market.ask) ? state.market.ask : refPrice + halfSpread),
      spread: refSpread,
      cluster: state.cluster,
      futuresMetrics: state.futuresMetrics,
      macroNews: state.macroNews,
      cryptoNews: state.cryptoNews,
      fundamental: state.fundamental,
      candles5m: state.candles['5m'],
      candles15m: state.candles['15m'],
      candles1h: state.candles['1h'],
      candles4h: state.candles['4h'],
      ind5m: state.indicators['5m'],
      ind15m: state.indicators['15m'],
      ind1h: state.indicators['1h'],
      ind4h: state.indicators['4h'],
      smc5m: state.smc['5m'],
      smc15m: state.smc['15m'],
      smc1h: state.smc['1h'],
      smc4h: state.smc['4h']
    };
  }

  function evaluateSignalsAndAutoTrade(allowAutoOrder = true) {
    if (!state.candles['5m'].length || !state.candles['15m'].length || !state.candles['1h'].length || !state.market.price) {
      return;
    }

    const ctx = getAnalysisContext();
    const sCfg = trading.state.settings || {};
    const result = Signals.generateSignal(ctx, {
      instrument: 'BTCUSDT',
      minScore: sCfg.minScore || CONFIG.MIN_SIGNAL_SCORE,
      orderMode: sCfg.orderMode || CONFIG.DEFAULT_ORDER_MODE || 'AUTO',
      tpRR: sCfg.tpRR || CONFIG.MIN_RR || 2.0,
      disabledSetups: sCfg.disabledSetups || [],
      scoreWeights: sCfg.scoreWeights
    });
    state.signalResult = result;

    if (chartManager && state.chartReady) {
      chartManager.updateFibonacci(result.fib);
    }

    if (allowAutoOrder && result.activeSignal) {
      aiAdvisor.dispatchSignalIfNew(result.activeSignal);
      if (trading.state.autoTrade) {
        const execMarket = CONFIG.BACKTEST_PARITY_MODE
          ? { price: ctx.currentPrice, bid: ctx.bid, ask: ctx.ask, spread: ctx.spread }
          : state.market;
        const execTs = result.activeSignal.barTime ? (result.activeSignal.barTime + 300) * 1000 : Date.now();
        trading.placeOrder(result.activeSignal, true, execMarket, execTs);
      }
    }

    renderSignalCard();
    renderAiMarketAnalysis(ctx);
    renderTradingUI();
    syncChartTradeLines();
  }

  function syncChartTradeLines() {
    if (!chartManager) return;
    const lines = [];

    for (const o of trading.state.pendingOrders) {
      lines.push({
        prefix: '[KUTILMOQDA]',
        orderType: o.orderType,
        entryPrice: o.entryPrice,
        tpPrice: o.tpPrice,
        slPrice: o.slPrice,
        rr: o.rr || 2,
        isPending: true
      });
    }
    for (const o of trading.state.activeOrders) {
      lines.push({
        prefix: o.beMoved ? '[FAOL • BE]' : '[FAOL]',
        orderType: o.side,
        entryPrice: o.fillPrice,
        tpPrice: o.tpPrice,
        slPrice: o.slPrice,
        rr: o.rr || 2,
        isPending: false
      });
    }

    const sig = state.signalResult.activeSignal;
    if (sig && !trading.hasSignalOrder(sig)) {
      const tag = sig.tier === 'STRONG' ? `STRONG ${sig.confidence}%` : `QUALITY ${sig.confidence}%`;
      lines.push({
        prefix: `[${tag}]`,
        orderType: sig.orderType,
        entryPrice: sig.entryPrice,
        tpPrice: sig.tpPrice,
        slPrice: sig.slPrice,
        rr: sig.rr || 2,
        isPending: true
      });
    }

    chartManager.setTradeLines(lines);
  }

  function renderHeaderTicker() {
    const { price, prevPrice, bid, ask, high24, low24, changePct24 } = state.market;
    if (Number.isFinite(price)) {
      el.livePrice.textContent = fmtPrice(price);
      el.livePrice.classList.remove('up', 'down');
      if (Number.isFinite(prevPrice)) {
        if (price > prevPrice) el.livePrice.classList.add('up');
        else if (price < prevPrice) el.livePrice.classList.add('down');
      }
      document.title = `${fmtPrice(price)} | BTC/USDT Prop AI`;
    }

    if (Number.isFinite(changePct24)) {
      const sign = changePct24 >= 0 ? '+' : '';
      el.priceChangePct.textContent = `${sign}${changePct24.toFixed(2)}%`;
      el.priceChangePct.className = `price-change mono ${changePct24 >= 0 ? 'up' : 'down'}`;
    }

    el.statHigh24.textContent = fmtPrice(high24);
    el.statLow24.textContent = fmtPrice(low24);
    el.statBidAsk.textContent = Number.isFinite(bid) && Number.isFinite(ask)
      ? `${bid.toFixed(2)} / ${ask.toFixed(2)}`
      : '-- / --';
  }

  function renderLegendLatest() {
    const tf = state.activeTf;
    const candles = state.candles[tf];
    const ind = state.indicators[tf];
    if (!candles || !candles.length) return;
    const last = candles[candles.length - 1];
    el.legO.textContent = fmtPrice(last.open);
    el.legH.textContent = fmtPrice(last.high);
    el.legL.textContent = fmtPrice(last.low);
    el.legC.textContent = fmtPrice(last.close);

    if (ind) {
      el.legEma50.textContent = fmtPrice(ind.ema50);
      el.legEma200.textContent = fmtPrice(ind.ema200);
      el.rsiLiveVal.textContent = ind.rsi !== null ? ind.rsi.toFixed(2) : '--';
    }
    el.lastCandleTime.textContent = fmtTime(Date.now());
  }

  function renderNewsAndSession() {
    const sess = aiAdvisor.getCurrentSession();
    el.matSession.innerHTML = `<span class="${sess.badge}">${escapeHtml(sess.name)}</span>`;

    if (el.matSpread && Number.isFinite(state.market.spread)) {
      const sp = state.market.spread;
      const cls = sp <= 2 ? 'text-green' : sp <= 8 ? 'text-amber' : 'text-red';
      el.matSpread.innerHTML = `<span class="${cls}">$${sp.toFixed(2)}</span>`;
    }

    if (el.matFuturesMetrics) {
      const fm = state.futuresMetrics;
      if (fm && Number.isFinite(fm.fundingRatePct)) {
        const fSign = fm.fundingRatePct >= 0 ? '+' : '';
        const fCls = fm.fundingRatePct >= 0.03 ? 'text-red' : fm.fundingRatePct <= -0.03 ? 'text-green' : 'text-blue';
        const oiTxt = Number.isFinite(fm.openInterest) ? `${Math.round(fm.openInterest).toLocaleString()} BTC` : '--';
        const lPct = Number.isFinite(fm.longAccountPct) ? fm.longAccountPct : fm.longRatioPct;
        const lsTxt = Number.isFinite(lPct) ? `L:${lPct.toFixed(0)}%/S:${(100 - lPct).toFixed(0)}%` : '--';
        el.matFuturesMetrics.innerHTML = `<span class="${fCls}">${fSign}${fm.fundingRatePct.toFixed(4)}%</span> • ${oiTxt} • ${lsTxt}`;
      } else {
        el.matFuturesMetrics.textContent = 'Yuklanmoqda...';
      }
    }

    const news = aiAdvisor.getNextNewsAlert(state.macroNews);
    el.newsEventName.textContent = news.title;
    el.newsCountdown.textContent = news.countdown;
    el.newsImpactBadge.textContent = news.macroGuardActive ? 'BLOK ±20m' : news.impact;
    el.newsImpactBadge.className = `news-badge ${news.macroGuardActive ? 'high' : 'high'}`;
    el.newsAlertBox.classList.toggle('imminent', Boolean(news.isImminent || news.macroGuardActive));

    if (el.cryptoNewsSummary) {
      const cn = state.cryptoNews;
      if (cn && Number.isFinite(cn.sentimentScore)) {
        const sCls = cn.sentimentScore >= 2 ? 'text-green' : cn.sentimentScore <= -2 ? 'text-red' : 'text-amber';
        const sSign = cn.sentimentScore >= 0 ? '+' : '';
        el.cryptoNewsSummary.innerHTML = `<b class="${sCls}">News Sentiment: ${sSign}${cn.sentimentScore} ${escapeHtml(cn.label || '')}</b> — ${escapeHtml(cn.summaryUz || '')}`;
      } else {
        el.cryptoNewsSummary.textContent = 'BTC crypto sentiment tahlil qilinmoqda...';
      }
    }

    const fn = state.fundamental;
    if (el.matFundamental) {
      if (fn && fn.available) {
        const fCls = fn.bias === 'BULLISH' ? 'text-green' : fn.bias === 'BEARISH' ? 'text-red' : 'text-blue';
        const chgTxt = Number.isFinite(fn.marketCapChange24hPct) ? `${fn.marketCapChange24hPct >= 0 ? '+' : ''}${fn.marketCapChange24hPct.toFixed(1)}%` : '--';
        el.matFundamental.innerHTML = `<span class="${fCls}">F&amp;G ${fn.fngValue ?? '--'}</span> • BTC.D ${fn.btcDominancePct ?? '--'}% • ${chgTxt}`;
      } else {
        el.matFundamental.textContent = 'Yuklanmoqda...';
      }
    }
    if (el.fundamentalNewsSummary) {
      if (fn && fn.available) {
        const fCls = fn.bias === 'BULLISH' ? 'text-green' : fn.bias === 'BEARISH' ? 'text-red' : 'text-amber';
        el.fundamentalNewsSummary.innerHTML = `<b class="${fCls}">${escapeHtml(fn.bias)} (${fn.fundamentalScore >= 0 ? '+' : ''}${fn.fundamentalScore})</b> — ${escapeHtml(fn.summaryUz || fn.shortSummary || '')}`;
      } else {
        el.fundamentalNewsSummary.textContent = 'Fundamental: F&G va BTC.D kuzatilmoqda...';
      }
    }
  }

  function renderMatrix() {
    const ind5 = state.indicators['5m'];
    const ind15 = state.indicators['15m'];
    const smc5 = state.smc['5m'];
    const smc15 = state.smc['15m'];
    const smc1h = state.smc['1h'];
    if (!ind5 || !ind15 || !smc5 || !smc15) return;

    renderNewsAndSession();

    if (el.matAdxVwap) {
      const adxStr = ind15.adx !== null ? ind15.adx.toFixed(1) : '--';
      const vwapStr = ind5.vwap !== null ? ind5.vwap.toFixed(1) : '--';
      const spTxt = Number.isFinite(state.market.spread) ? `$${state.market.spread.toFixed(2)}` : '--';
      const adxCls = ind15.adx >= 19 ? 'text-green' : 'text-amber';
      el.matAdxVwap.innerHTML = `${spTxt} • <span class="${adxCls}">ADX ${adxStr}</span> • ${vwapStr}`;
    }

    if (el.matStochRsi) {
      const stStr = ind5.stochRsi !== null ? ind5.stochRsi.toFixed(0) : '--';
      const rStr = ind5.rsi !== null ? ind5.rsi.toFixed(1) : '--';
      el.matStochRsi.textContent = `${stStr}% / ${rStr}`;
    }

    const st = smc5.structure || {};
    if (el.matSweep) {
      if (st.sweptLow) el.matSweep.innerHTML = `<span class="text-green">Low Sweep (${st.sweepLowPrice.toFixed(2)})</span>`;
      else if (st.sweptHigh) el.matSweep.innerHTML = `<span class="text-red">High Sweep (${st.sweepHighPrice.toFixed(2)})</span>`;
      else el.matSweep.innerHTML = '<span class="muted-text">Sweep kutilmoqda</span>';
    }

    const fp = ind5.footprint || { deltaPct: 0, rvol: 0 };
    const dPct = fp.deltaPct.toFixed(0);
    const rvol = fp.rvol.toFixed(1);
    const rsiTxt = ind5.rsi !== null ? `RSI ${ind5.rsi.toFixed(0)}` : 'RSI --';
    const strong = fp.rvol >= CONFIG.MIN_RVOL_MANDATORY && Math.abs(fp.deltaPct) >= CONFIG.MIN_DELTA_MANDATORY;
    const fpCls = strong ? (fp.deltaPct > 0 ? 'text-green' : 'text-red') : 'text-amber';
    if (el.matFootprint) {
      el.matFootprint.innerHTML = `<span class="${fpCls}">${fp.deltaPct >= 0 ? '+' : ''}${dPct}% &bull; ${rvol}x</span> &bull; ${rsiTxt}`;
    }

    if (el.matCluster) {
      const cl = state.cluster;
      if (cl) {
        const clCls = cl.bias === 'BULLISH' ? 'text-green' : cl.bias === 'BEARISH' ? 'text-red' : 'text-blue';
        el.matCluster.innerHTML = `<span class="${clCls}">${escapeHtml(cl.summary)}</span>`;
      } else {
        el.matCluster.textContent = 'Klaster hisoblanmoqda...';
      }
    }

    if (el.matIdealOb) {
      const idealBull = (smc1h && smc1h.idealBullOB) || smc15.idealBullOB;
      const idealBear = (smc1h && smc1h.idealBearOB) || smc15.idealBearOB;
      const trendDir = state.signalResult.alignment ? state.signalResult.alignment.allowedSide : null;
      el.matIdealOb.innerHTML = trendDir === 'SELL' && idealBear
        ? `<span class="text-red">Bear ${idealBear.mid.toFixed(1)}</span>`
        : idealBull
          ? `<span class="text-green">Bull ${idealBull.mid.toFixed(1)}</span>`
          : idealBear
            ? `<span class="text-red">Bear ${idealBear.mid.toFixed(1)}</span>`
            : '--';
    }
  }

  function renderAiMarketAnalysis(ctx) {
    const stats = trading.getPropFirmStats();
    const analysis = aiAdvisor.analyzeMarket(ctx, state.signalResult, stats);

    el.aiDecisionBadge.textContent = analysis.decision;
    el.aiDecisionBadge.className = `status-pill ${
      analysis.decision === 'BUY'
        ? 'status-tp'
        : analysis.decision === 'SELL'
          ? 'status-sl'
          : analysis.decision === 'NO TRADE'
            ? 'status-manual'
            : 'status-pending'
    }`;
    el.aiDecisionReason.textContent = analysis.decisionReason;

    const fmtTrendBadge = (txt) => {
      if (txt.startsWith('BULLISH')) return `<span class="text-green">${escapeHtml(txt)}</span>`;
      if (txt.startsWith('BEARISH')) return `<span class="text-red">${escapeHtml(txt)}</span>`;
      return `<span class="text-amber">${escapeHtml(txt)}</span>`;
    };

    if (el.ai4hTrend) el.ai4hTrend.innerHTML = fmtTrendBadge(analysis.trend4hText);
    if (el.ai1hTrend) el.ai1hTrend.innerHTML = fmtTrendBadge(analysis.trend1hText);
    if (el.ai15mSetup) el.ai15mSetup.textContent = el.ai5mEntry ? analysis.setup15mText : `${analysis.setup15mText} • ${analysis.entry5mText}`;
    if (el.ai5mEntry) el.ai5mEntry.textContent = analysis.entry5mText;
    if (el.aiFibZone) el.aiFibZone.textContent = analysis.fibZoneText;
    if (el.aiNextLiq) el.aiNextLiq.textContent = analysis.nextLiquidityText;
    if (el.aiSrLevels) el.aiSrLevels.textContent = el.aiNextLiq ? analysis.srText : `${analysis.srText} | ${analysis.nextLiquidityText}`;
    if (el.aiClusterInfo) {
      const cl = ctx.cluster;
      const cCls = cl && cl.bias === 'BULLISH' ? 'text-green' : cl && cl.bias === 'BEARISH' ? 'text-red' : 'text-blue';
      el.aiClusterInfo.innerHTML = cl
        ? `<span class="${cCls}">${escapeHtml(analysis.clusterText)}</span>`
        : escapeHtml(analysis.clusterText || '--');
    }
    if (el.aiFundamentalInfo) {
      const fn = ctx.fundamental;
      if (fn && fn.available) {
        const fCls = fn.bias === 'BULLISH' ? 'text-green' : fn.bias === 'BEARISH' ? 'text-red' : 'text-blue';
        el.aiFundamentalInfo.innerHTML = `<span class="${fCls}">${escapeHtml(analysis.fundamentalText)}</span>`;
      } else {
        el.aiFundamentalInfo.textContent = analysis.fundamentalText || '--';
      }
    }
    if (el.aiNewsSentiment) {
      const cn = ctx.cryptoNews;
      if (cn && Number.isFinite(cn.sentimentScore)) {
        const sCls = cn.sentimentScore >= 2 ? 'text-green' : cn.sentimentScore <= -2 ? 'text-red' : 'text-amber';
        el.aiNewsSentiment.innerHTML = `<span class="${sCls}">${escapeHtml(analysis.newsSentimentText)}</span>`;
      } else {
        el.aiNewsSentiment.textContent = analysis.newsSentimentText || '--';
      }
    }
    if (el.aiMarketState) el.aiMarketState.textContent = analysis.marketStateText;

    el.aiBuyConfs.innerHTML = analysis.buyConfirmations.map((c) => `<div>${escapeHtml(c)}</div>`).join('');
    el.aiSellConfs.innerHTML = analysis.sellConfirmations.map((c) => `<div>${escapeHtml(c)}</div>`).join('');

    if (el.accHtfTrends) {
      el.accHtfTrends.textContent = `${analysis.trend4h || '--'} / ${analysis.trend1h || '--'}`;
    }
    if (el.accSignalQuality) {
      el.accSignalQuality.textContent = `AI Quality: ${analysis.signalQuality}%`;
    }
  }

  function renderSignalCard() {
    const { activeSignal, bestCandidate, alignment } = state.signalResult;
    const target = activeSignal || bestCandidate;

    if (!target) {
      el.signalContent.innerHTML = `
        <div class="signal-scanning">
          <div class="scan-header">
            <span class="scan-dot"></span>
            <span>4H + 1H + 15M + 5M ma'lumotlari tekshirilmoqda...</span>
          </div>
        </div>`;
      return;
    }

    const isBuy = target.side === 'BUY';
    const isConfirmed = Boolean(activeSignal);
    const isStrong = isConfirmed && activeSignal.tier === 'STRONG';
    const alreadyPlaced = isConfirmed && trading.hasSignalOrder(activeSignal);
    const orderGate = isConfirmed ? trading.canOpenOrder(activeSignal, false) : { ok: false };

    let badgeText = alignment && !alignment.allowedSide ? alignment.status : `WAIT (${target.side})`;
    if (isConfirmed) {
      const isPendingType = target.orderType && !target.orderType.includes('MARKET');
      const pxSuffix = isPendingType && Number.isFinite(target.entryPrice) ? ` @ ${fmtPrice(target.entryPrice)}` : '';
      badgeText = isStrong ? `★ SIGNAL: ${target.orderType}${pxSuffix}` : `SIGNAL: ${target.orderType}${pxSuffix}`;
    }

    const gateNote = isConfirmed
      ? escapeHtml(activeSignal.reason)
      : escapeHtml((target.failedGates && target.failedGates.length) ? target.failedGates.slice(0, 3).join(' • ') : `Score ${target.score}% (Min 75% kerak)`);

    el.signalContent.innerHTML = `
      <div class="signal-active ${isConfirmed ? (isBuy ? 'buy' : 'sell') : ''}">
        <div class="sig-top">
          <span class="sig-badge ${isBuy ? 'buy' : 'sell'}">${escapeHtml(badgeText)}</span>
          <div class="sig-confidence">
            <span class="sig-conf-val mono ${target.score >= 85 ? 'text-green' : target.score >= 75 ? 'text-blue' : 'text-amber'}">${target.score} / 100</span>
            <span class="sig-conf-lbl">${isStrong ? 'STRONG (85–100)' : isConfirmed ? 'QUALITY (75–84)' : 'NO TRADE (0–74)'}</span>
          </div>
        </div>

        <div class="sig-levels">
          <div class="lvl-box entry"><span class="lbl">Entry</span><span class="val mono">${fmtPrice(target.entryPrice)}</span></div>
          <div class="lvl-box sl"><span class="lbl">SL</span><span class="val mono text-red">${fmtPrice(target.slPrice)}</span></div>
          <div class="lvl-box tp"><span class="lbl">TP (1:${target.rr || 2})</span><span class="val mono text-green">${fmtPrice(target.tpPrice)}</span></div>
          <div class="lvl-box rr"><span class="lbl">R:R</span><span class="val mono text-amber">1:${target.rr || '--'}</span></div>
        </div>

        <div class="sig-reason-box">
          <div class="sig-reason-text">${gateNote}</div>
        </div>

        <div class="sig-actions">
          <button id="placeSignalOrderBtn" class="btn btn-primary" ${!isConfirmed || alreadyPlaced || !orderGate.ok ? 'disabled' : ''}>
            ${!isConfirmed ? 'WAIT — Tasdiq Kutilmoqda' : alreadyPlaced ? 'Order Joylashtirilgan' : !orderGate.ok ? escapeHtml(orderGate.reason) : `${target.orderType} Ochish`}
          </button>
        </div>
      </div>
    `;

    const btn = document.getElementById('placeSignalOrderBtn');
    if (btn && isConfirmed && !alreadyPlaced && orderGate.ok) {
      btn.addEventListener('click', () => {
        trading.placeOrder(activeSignal, false, state.market);
        renderSignalCard();
      });
    }
  }

  function renderAiSignalsLog() {
    if (!el.aiSignalsTableBody) return;
    const logs = aiAdvisor.signalLogs;
    if (el.aiSignalsCountBadge) el.aiSignalsCountBadge.textContent = logs.length;

    if (!logs.length) {
      el.aiSignalsTableBody.innerHTML =
        '<tr class="empty-row"><td colspan="10">Hali signal chiqarilmadi. 4H+1H trend kuzatilmoqda...</td></tr>';
      return;
    }

    el.aiSignalsTableBody.innerHTML = logs
      .map(
        (s) => `
      <tr>
        <td class="mono">${fmtDateTime(s.timestamp)}</td>
        <td><span class="${s.side === 'BUY' ? 'text-green' : 'text-red'}"><b>${escapeHtml(s.orderType)}</b></span></td>
        <td class="mono text-blue"><b>${fmtPrice(s.entryPrice)}</b></td>
        <td class="mono text-green">${fmtPrice(s.tpPrice)}</td>
        <td class="mono text-red">${fmtPrice(s.slPrice)}</td>
        <td class="mono text-amber">1:${s.rr}</td>
        <td class="mono">${s.confidence}% ${s.tier === 'STRONG' ? '★' : ''}</td>
        <td>${s.telegramSent ? '<span class="status-pill status-tp">Yuborildi</span>' : '<span class="muted-text">Brauzer</span>'}</td>
        <td class="muted-text" title="${escapeHtml(s.reason)}">${escapeHtml(s.reason)}</td>
        <td><button class="btn btn-sm" data-copy-sig="${escapeHtml(s.id)}">Nusxa</button></td>
      </tr>`
      )
      .join('');
  }

  function renderTradingUI() {
    const s = trading.getPropFirmStats();
    el.headerBalance.textContent = fmtUsd(s.balance);
    el.accBalance.textContent = fmtUsd(s.balance);
    el.accEquity.textContent = `Eq: ${fmtUsd(s.equity)}`;
    if (el.accDailyProfit) el.accDailyProfit.textContent = `+${fmtUsd(s.dailyProfit)}`;
    if (el.accDailyLoss) el.accDailyLoss.textContent = `Zarar: -${fmtUsd(s.dailyLoss)}`;

    el.accTotalPnl.textContent = `${s.totalProfit >= 0 ? '+' : ''}${fmtUsd(s.totalProfit)}`;
    el.accTotalPnl.className = `metric-val mono ${s.totalProfit > 0 ? 'text-green' : s.totalProfit < 0 ? 'text-red' : ''}`;
    if (el.accMaxDd) el.accMaxDd.textContent = `Max DD: -${s.maxDrawdownPct.toFixed(2)}%`;

    el.accWinRate.textContent = `${s.winRate.toFixed(1)}%`;
    if (el.accProfitFactor) {
      const pf = s.profitFactor === Infinity ? '∞' : s.profitFactor.toFixed(2);
      el.accProfitFactor.textContent = `PF: ${pf} • RR 1:${s.avgRR.toFixed(2)}`;
    }
    if (el.accTotalTrades) el.accTotalTrades.textContent = String(s.totalTrades);
    if (el.accWinLossCounts) el.accWinLossCounts.textContent = `${s.winningTrades}W / ${s.losingTrades}L`;
    if (el.accConsecWL) el.accConsecWL.textContent = `${s.consecutiveWins}W / ${s.consecutiveLosses}L`;
    el.accOpenTrades.textContent = `Ochiq: ${s.openCount} / ${s.maxOpen}`;

    if (el.accRiskUsed) el.accRiskUsed.textContent = `${s.riskUsedPct.toFixed(1)}%`;
    if (el.accRemainingRisk) {
      el.accRemainingRisk.textContent = `Qolgan: ${s.remainingDailyRiskPct.toFixed(1)}% (${fmtUsd(s.remainingDailyLossUsd)})`;
    }
    if (el.accDailyTrades) el.accDailyTrades.textContent = `${s.todayTrades} / ${s.maxDailyTrades}`;
    if (el.accRemainingTrades) el.accRemainingTrades.textContent = `Qolgan: ${s.remainingTrades} ta`;
    if (el.accInstSplit) {
      const bs = trading.getInstrumentStats();
      const modeLbl = (trading.state.settings && trading.state.settings.orderMode) || 'AUTO';
      el.accInstSplit.textContent = `BTC/USDT Futures: ${bs.trades} savdo (${bs.winRate}% WR, ${bs.pnl >= 0 ? '+' : ''}${fmtUsd(bs.pnl)}) • Order: ${modeLbl}${s.isWeekend ? ' • Weekend 50% Risk' : ''}`;
    }

    // Safety / Daily Halt banner
    if (el.safetyAlertBanner) {
      if (s.dailyHalted) {
        el.safetyAlertBanner.classList.remove('hidden');
        el.safetyAlertText.textContent = s.dailyHaltedReason || 'Kunlik savdo limiti to‘ldi — STOP.';
        el.resumeSafetyBtn.classList.add('hidden');
      } else if (s.safetyModeActive) {
        el.safetyAlertBanner.classList.remove('hidden');
        el.safetyAlertText.textContent = '2 ta ketma-ket SL! Xavfsizlik rejimi faol (85%+ yoki qayta tahlil).';
        el.resumeSafetyBtn.classList.remove('hidden');
      } else {
        el.safetyAlertBanner.classList.add('hidden');
      }
    }

    el.autoTradeToggle.checked = trading.state.autoTrade;
    el.riskPctSelect.value = String(trading.state.riskPct);

    const { pendingOrders, activeOrders, history } = trading.state;
    el.pendingCountBadge.textContent = pendingOrders.length;
    el.activeCountBadge.textContent = activeOrders.length;
    el.historyCountBadge.textContent = history.length;

    const curPrice = state.market.price;

    if (!pendingOrders.length) {
      el.pendingTableBody.innerHTML = '<tr class="empty-row"><td colspan="10">Kutilayotgan orderlar yo‘q</td></tr>';
    } else {
      el.pendingTableBody.innerHTML = pendingOrders
        .map(
          (o) => `
        <tr>
          <td class="mono">${fmtTime(o.createdAt)}</td>
          <td><span class="${o.side === 'BUY' ? 'text-green' : 'text-red'}"><b>${escapeHtml(o.orderType)}</b></span></td>
          <td class="mono">${o.sizeOz.toFixed(3)}</td>
          <td class="mono text-blue"><b>${fmtPrice(o.entryPrice)}</b></td>
          <td class="mono">${fmtPrice(curPrice)}</td>
          <td class="mono text-green">${fmtPrice(o.tpPrice)}</td>
          <td class="mono text-red">${fmtPrice(o.slPrice)}</td>
          <td class="mono text-amber">1:${o.rr || 2}</td>
          <td><span class="status-pill status-pending">Kutilmoqda</span></td>
          <td><button class="btn-danger-sm" data-cancel-id="${escapeHtml(o.id)}">Bekor</button></td>
        </tr>`
        )
        .join('');
    }

    if (!activeOrders.length) {
      el.activeTableBody.innerHTML = '<tr class="empty-row"><td colspan="10">Faol pozitsiyalar yo‘q</td></tr>';
    } else {
      el.activeTableBody.innerHTML = activeOrders
        .map((o) => {
          const pnl = o.unrealizedPnl || 0;
          const pnlCls = pnl > 0 ? 'text-green' : pnl < 0 ? 'text-red' : '';
          const remOz = o.remainingOz !== undefined ? o.remainingOz : o.sizeOz;
          return `
        <tr>
          <td class="mono">${fmtTime(o.activatedAt)}</td>
          <td><span class="${o.side === 'BUY' ? 'text-green' : 'text-red'}"><b>${escapeHtml(o.orderType || o.side)}</b></span></td>
          <td class="mono">${remOz.toFixed(3)} / ${o.sizeOz.toFixed(3)}</td>
          <td class="mono text-blue">${fmtPrice(o.fillPrice)}</td>
          <td class="mono">${fmtPrice(curPrice)}</td>
          <td class="mono text-green">${fmtPrice(o.tpPrice)}</td>
          <td class="mono text-red">${fmtPrice(o.slPrice)}${o.beMoved ? ' (BE)' : ''}</td>
          <td class="mono ${pnlCls}"><b>${pnl >= 0 ? '+' : ''}${fmtUsd(pnl)}</b></td>
          <td><span class="status-pill status-active">${o.beMoved ? 'Smart BE' : 'Faol'}</span></td>
          <td><button class="btn-danger-sm" data-close-id="${escapeHtml(o.id)}">Yopish</button></td>
        </tr>`;
        })
        .join('');
    }

    if (!history.length) {
      el.historyTableBody.innerHTML = '<tr class="empty-row"><td colspan="8">Yopilgan savdolar tarixi bo‘sh</td></tr>';
    } else {
      el.historyTableBody.innerHTML = history
        .map((h) => {
          const pnlCls = h.pnl > 0 ? 'text-green' : h.pnl < 0 ? 'text-red' : '';
          const badgeCls = h.closeReason === 'TP' || h.closeReason === 'TP2+TRAIL' ? 'status-tp' : h.closeReason === 'BE' ? 'status-be' : h.closeReason === 'SL' ? 'status-sl' : 'status-manual';
          return `
        <tr>
          <td class="mono">${fmtTime(h.closedAt)}</td>
          <td><span class="${h.side === 'BUY' ? 'text-green' : 'text-red'}"><b>${escapeHtml(h.orderType)}</b></span></td>
          <td class="mono">${h.sizeOz.toFixed(3)}</td>
          <td class="mono">${fmtPrice(h.fillPrice)}</td>
          <td class="mono">${fmtPrice(h.exitPrice)}</td>
          <td><span class="status-pill ${badgeCls}">${escapeHtml(h.closeReason)}</span></td>
          <td class="mono ${pnlCls}"><b>${h.pnl >= 0 ? '+' : ''}${fmtUsd(h.pnl)}</b></td>
          <td class="muted-text" title="${escapeHtml(h.reason || '')}">${escapeHtml(h.reason || '--')}</td>
        </tr>`;
        })
        .join('');
    }
  }

  function renderSlDashboard() {
    if (!el.slAnalysisTableBody) return;
    const stats = aiAdvisor.getSlDashboardStats(state.slFilter);
    if (el.slCountBadge) el.slCountBadge.textContent = stats.totalSlCount;

    if (el.slSummaryBanner) {
      const worstTxt = stats.worstSetup
        ? `Eng zararli setup: <b>${escapeHtml(stats.worstSetup.setup)}</b> (${stats.worstSetup.count}x, -$${stats.worstSetup.totalLoss.toFixed(2)})`
        : 'Eng zararli setup hali aniqlanmadi';
      el.slSummaryBanner.innerHTML = `
        <span>Jami SL: <b class="mono">${stats.totalSlCount}</b></span>
        <span>Ko‘rsatilmoqda: <b class="mono">${stats.filteredCount}</b></span>
        <span>SL Zarar: <b class="mono text-red">-${fmtUsd(stats.totalSlLoss)}</b></span>
        <span>${worstTxt}</span>
      `;
    }

    if (el.slMonthlyBreakdownBox) {
      const mList = stats.monthlySlBreakdown || [];
      if (!mList.length) {
        el.slMonthlyBreakdownBox.innerHTML = '<span class="muted-text">Oylik SL tahlili uchun hali live SL qayd etilmagan (Backtest tabida 6 oylik batafsil SL tahlili mavjud).</span>';
      } else {
        el.slMonthlyBreakdownBox.innerHTML = `
          <div><b>Oylik SL Tahlili va AI Tavsiyalari (Jonli Savdolar):</b></div>
          <div style="margin-top:6px;display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px;">
            ${mList.map((m) => `
              <div style="background:rgba(15,23,42,0.55);border:1px solid rgba(255,255,255,0.08);border-radius:6px;padding:8px;">
                <div><b class="mono">${escapeHtml(m.month)}</b> • <span class="text-red">${m.slCount} SL (-$${m.totalLoss.toFixed(2)})</span></div>
                <div class="metric-sub" style="margin-top:4px;">${escapeHtml(m.aiDiagnosis)}</div>
                <div class="text-blue" style="margin-top:3px;font-size:11.5px;">💡 ${escapeHtml(m.aiRecommendation)}</div>
              </div>
            `).join('')}
          </div>
        `;
      }
    }

    if (!stats.rows.length) {
      el.slAnalysisTableBody.innerHTML = '<tr class="empty-row"><td colspan="20">Tanlangan filtr bo‘yicha SL savdolar topilmadi.</td></tr>';
      return;
    }

    el.slAnalysisTableBody.innerHTML = stats.rows
      .map(
        (r) => `
      <tr>
        <td class="mono">${escapeHtml(r.dateStr)}</td>
        <td class="mono">${escapeHtml(r.timeStr)}</td>
        <td><span class="${r.side === 'BUY' ? 'text-green' : 'text-red'}"><b>${escapeHtml(r.side)}</b></span></td>
        <td class="mono">${fmtPrice(r.entryPrice)}</td>
        <td class="mono text-red">${fmtPrice(r.slPrice)}</td>
        <td class="mono text-green">${fmtPrice(r.tpPrice)}</td>
        <td class="mono">${Number(r.sizeOz || 0).toFixed(3)}</td>
        <td class="mono text-red">-$${Number(r.lossAmount || 0).toFixed(2)}</td>
        <td class="mono">${escapeHtml(String(r.rsi))}</td>
        <td>${escapeHtml(r.trend4h)}</td>
        <td>${escapeHtml(r.trend1h)}</td>
        <td>${escapeHtml(r.setup15m)}</td>
        <td>${escapeHtml(r.entry5m)}</td>
        <td class="mono">${escapeHtml(r.fibLevel)}</td>
        <td>${escapeHtml(r.oteState)}</td>
        <td>${escapeHtml(r.obFvg)}</td>
        <td>${escapeHtml(r.chochBos)}</td>
        <td>${escapeHtml(r.sweep)}</td>
        <td class="text-amber">${escapeHtml(r.aiCause)}</td>
        <td class="text-blue">${escapeHtml(r.recommendation)}</td>
      </tr>`
      )
      .join('');
  }

  async function runAiSlRecommendationBacktest(customPatch = null, customLabel = null) {
    if (!BacktestEngine || !el.slBacktestCompareBox) return;
    const latestSl = aiAdvisor.slAnalyses[0];
    const patch = customPatch || (latestSl && latestSl.proposedPatch) || { minScore: 76, minAdx15: 21, minAdx1h: 22 };
    const label = customLabel || (latestSl && latestSl.recommendation) || 'Min AI Score 76% + ADX 15m/1h >= 21/22';

    el.slBacktestCompareBox.classList.remove('hidden');
    el.slBacktestCompareBox.innerHTML = 'AI tavsiyasi tarixiy ma’lumotlarda backtestdan o‘tkazilmoqda...';

    try {
      const bt = new BacktestEngine(feed);
      const { candles5m, candles15m, candles1h, candles4h } = await bt.fetchExtendedHistory(12000);
      const sCfg = trading.state.settings || {};
      const cmp = bt.testAiPatch(candles5m, candles15m, candles1h, candles4h, patch, {
        orderMode: sCfg.orderMode || 'AUTO',
        minScore: sCfg.minScore || CONFIG.MIN_SIGNAL_SCORE,
        beEnabled: sCfg.beEnabled !== undefined ? sCfg.beEnabled : CONFIG.BE_ENABLED,
        beTriggerR: sCfg.beTriggerR || CONFIG.BE_TRIGGER_R,
        beLockR: sCfg.beLockR !== undefined ? sCfg.beLockR : CONFIG.BE_LOCK_R,
        tpRR: sCfg.tpRR || CONFIG.MIN_RR || 2.0,
        haltOn3Sl: sCfg.haltOn3Sl !== undefined ? sCfg.haltOn3Sl : CONFIG.HALT_ON_3_SL,
        dailyLossLimitPct: sCfg.dailyLossLimitPct || CONFIG.DAILY_LOSS_LIMIT_PCT,
        maxDailyTrades: sCfg.maxDailyTrades || CONFIG.MAX_DAILY_TRADES,
        maxOpenTrades: sCfg.maxOpenTrades || CONFIG.MAX_OPEN_TRADES
      });

      el.slBacktestCompareBox.innerHTML = `
        <div><b>AI Tavsiyasi Backtest Taqqoslash:</b> ${escapeHtml(label)}</div>
        <div style="margin-top:6px;display:flex;gap:18px;flex-wrap:wrap;">
          <span><b>Joriy:</b> WR ${cmp.currentRes.winRate.toFixed(1)}% | SL ${cmp.currentRes.slPct.toFixed(1)}% | PF ${cmp.currentRes.profitFactor.toFixed(2)} | Net ${fmtUsd(cmp.currentRes.netPnl)}</span>
          <span><b>Taklif:</b> WR ${cmp.patchedRes.winRate.toFixed(1)}% | SL ${cmp.patchedRes.slPct.toFixed(1)}% | PF ${cmp.patchedRes.profitFactor.toFixed(2)} | Net ${fmtUsd(cmp.patchedRes.netPnl)}</span>
        </div>
        <div style="margin-top:8px;display:flex;gap:10px;align-items:center;">
          <span class="${cmp.improved ? 'text-green' : 'text-amber'}">${cmp.improved ? '✓ Taklif SL foizini kamaytirdi va natijani yaxshiladi' : '⚠ Taklif tarixiy testda ustunlik bermadi — qo‘llash tavsiya etilmaydi'}</span>
          ${cmp.improved ? '<button id="approveAiPatchBtn" class="btn btn-sm">Tasdiqlab Qo‘llash</button>' : ''}
        </div>
      `;
      const approveBtn = document.getElementById('approveAiPatchBtn');
      if (approveBtn) {
        approveBtn.addEventListener('click', () => {
          const toApply = {};
          if (patch.minScore) toApply.minScore = patch.minScore;
          if (patch.orderMode) toApply.orderMode = patch.orderMode;
          if (patch.beTriggerR) toApply.beTriggerR = patch.beTriggerR;
          if (patch.tpRR) toApply.tpRR = patch.tpRR;
          if (Array.isArray(patch.disabledSetups)) toApply.disabledSetups = patch.disabledSetups;
          if (Object.keys(toApply).length) trading.updateSettings(toApply);
          aiAdvisor.recordOptimization({ label, patch });
          if (patch.minAdx15) CONFIG.MIN_ADX_15M = patch.minAdx15;
          if (patch.minAdx1h) CONFIG.MIN_ADX_1H = patch.minAdx1h;
          if (patch.minAtr1hPct) CONFIG.MIN_ATR_1H_PCT = patch.minAtr1hPct;
          if (patch.minRvol) CONFIG.MIN_RVOL_MANDATORY = patch.minRvol;
          el.slBacktestCompareBox.innerHTML += ' <b class="text-green">✓ Foydalanuvchi tasdig‘i bilan qo‘llandi!</b>';
          approveBtn.remove();
          evaluateSignalsAndAutoTrade();
        });
      }
    } catch (err) {
      el.slBacktestCompareBox.innerHTML = `<span class="text-red">Backtest xatosi: ${escapeHtml(err.message)}</span>`;
    }
  }

  async function switchInstrument() {
    state.activeInstrument = 'BTCUSDT';
    state.market.instrument = 'BTCUSDT';
  }

  function switchTimeframe(tf) {
    if (!CONFIG.TIMEFRAMES.includes(tf)) return;
    state.activeTf = tf;
    el.activeTfLabel.textContent = tf.toUpperCase();
    el.tf5mBtn.classList.toggle('active', tf === '5m');
    el.tf15mBtn.classList.toggle('active', tf === '15m');
    el.tf1hBtn.classList.toggle('active', tf === '1h');
    if (el.tf4hBtn) el.tf4hBtn.classList.toggle('active', tf === '4h');

    if (chartManager && state.candles[tf].length) {
      chartManager.setFullData(state.candles[tf], state.indicators[tf], state.smc[tf], state.signalResult.fib);
      chartManager.fitContent();
      renderLegendLatest();
      syncChartTradeLines();
    }
  }

  const feed = new RealTimeMarketFeed({
    onStatus(status, text) {
      el.wsStatusBadge.className = `ws-badge ${status}`;
      el.wsStatusText.textContent = text;
      if (status === 'connected') el.feedErrorBanner.classList.add('hidden');
    },

    onConnectionState(connected, msg) {
      trading.setFeedConnected(connected, msg);
    },

    onError(msg) {
      el.feedErrorMsg.textContent = `${msg} (Soxta narxlar ishlatilmaydi)`;
      el.feedErrorBanner.classList.remove('hidden');
    },

    onHistoricalLoaded(data) {
      state.activeInstrument = data.instrument || state.activeInstrument;
      state.market.instrument = state.activeInstrument;
      state.candles['5m'] = data['5m'] || [];
      state.candles['15m'] = data['15m'] || [];
      state.candles['1h'] = data['1h'] || [];
      state.candles['4h'] = data['4h'] || [];

      if (data.ticker24h) {
        state.market.price = data.ticker24h.lastPrice;
        state.market.high24 = data.ticker24h.highPrice;
        state.market.low24 = data.ticker24h.lowPrice;
        state.market.changePct24 = data.ticker24h.priceChangePercent;
        state.market.bid = data.ticker24h.bid;
        state.market.ask = data.ticker24h.ask;
        state.market.spread = Math.max(0, data.ticker24h.ask - data.ticker24h.bid);
      }

      recomputeAnalysis('5m');
      recomputeAnalysis('15m');
      recomputeAnalysis('1h');
      recomputeAnalysis('4h');

      const tf = state.activeTf;
      chartManager.setFullData(state.candles[tf], state.indicators[tf], state.smc[tf], state.signalResult.fib);
      chartManager.fitContent();
      state.chartReady = true;

      renderHeaderTicker();
      renderLegendLatest();
      renderMatrix();
      evaluateSignalsAndAutoTrade();
      renderTradingUI();
      renderSlDashboard();
    },

    onKlineUpdate(tf, candle, inst) {
      if (inst && inst !== state.activeInstrument) return;
      const list = state.candles[tf];
      if (!list || !list.length) return;

      const last = list[list.length - 1];
      let isNewBar = false;
      if (candle.time === last.time) list[list.length - 1] = candle;
      else if (candle.time > last.time) {
        list.push(candle);
        isNewBar = true;
        if (list.length > CONFIG.HISTORICAL_LIMIT) list.shift();
      } else return;

      state.market.prevPrice = state.market.price;
      state.market.price = candle.close;

      if (tf === state.activeTf && state.chartReady) chartManager.updateLastCandle(candle);
      trading.onLivePrice(state.market);

      const now = Date.now();
      const closedEvent = isNewBar || candle.isFinal;
      const shouldHeavyEval = closedEvent || (now - (state.lastHeavyEvalAt || 0) >= 2500);
      if (shouldHeavyEval) {
        state.lastHeavyEvalAt = now;
        recomputeAnalysis(tf);
        if (tf === state.activeTf && state.chartReady) {
          chartManager.updateIndicators(state.indicators[tf]);
          if (closedEvent) chartManager.updateSmcZones(state.smc[tf], state.signalResult.fib);
        }
        renderMatrix();
        if (tf === '5m' && closedEvent && feed.refreshCandlesNow) {
          const cTime = candle.time;
          if (cTime % 900 === 0 || isNewBar) feed.refreshCandlesNow();
        }
        evaluateSignalsAndAutoTrade(closedEvent);
      }
      if (now - (state.lastUiTickAt || 0) >= 250) {
        state.lastUiTickAt = now;
        renderHeaderTicker();
        renderLegendLatest();
        renderTradingUI();
      }
    },

    onBookTicker({ instrument, bid, ask, mid, spread }) {
      if (instrument && instrument !== state.activeInstrument) return;
      state.market.instrument = state.activeInstrument;
      state.market.bid = bid;
      state.market.ask = ask;
      state.market.spread = spread;
      state.market.prevPrice = state.market.price;
      state.market.price = mid;

      const tf = state.activeTf;
      const list = state.candles[tf];
      if (list && list.length && state.chartReady && Number.isFinite(mid)) {
        const last = list[list.length - 1];
        last.close = mid;
        last.isFinal = false;
        if (mid > last.high) last.high = mid;
        if (mid < last.low) last.low = mid;
        chartManager.updateLastCandle(last);
      }

      trading.onLivePrice(state.market);
      const now = Date.now();
      if (now - (state.lastUiTickAt || 0) >= 250) {
        state.lastUiTickAt = now;
        renderHeaderTicker();
        renderLegendLatest();
        renderTradingUI();
      }
    },

    onMiniTicker(t) {
      state.market.high24 = t.high;
      state.market.low24 = t.low;
      state.market.changePct24 = t.priceChangePercent;
      renderHeaderTicker();
    },

    onFuturesMetrics(metrics) {
      state.futuresMetrics = metrics;
      renderNewsAndSession();
      evaluateSignalsAndAutoTrade(false);
    },

    onNewsUpdate({ macro, crypto, fundamental }) {
      if (macro) state.macroNews = macro;
      if (crypto) state.cryptoNews = crypto;
      if (fundamental) state.fundamental = fundamental;
      renderNewsAndSession();
      evaluateSignalsAndAutoTrade(false);
    }
  });

  function openPropModal() {
    const s = trading.state.settings || trading.defaultSettings();
    document.getElementById('cfgRiskPct').value = s.riskPct;
    document.getElementById('cfgDailyLossPct').value = s.dailyLossLimitPct;
    document.getElementById('cfgMaxDailyTrades').value = s.maxDailyTrades;
    document.getElementById('cfgMinScore').value = s.minScore;
    const cfgOrderModeEl = document.getElementById('cfgOrderMode');
    if (cfgOrderModeEl) cfgOrderModeEl.value = s.orderMode || 'AUTO';
    const cfgBeTrigEl = document.getElementById('cfgBeTriggerR');
    if (cfgBeTrigEl) cfgBeTrigEl.value = s.beTriggerR || CONFIG.BE_TRIGGER_R || 0.78;
    const cfgTpRrEl = document.getElementById('cfgTpRR');
    if (cfgTpRrEl) cfgTpRrEl.value = s.tpRR || CONFIG.MIN_RR || 2.0;
    const cfgBeEnEl = document.getElementById('cfgBeEnabled');
    if (cfgBeEnEl) cfgBeEnEl.checked = s.beEnabled !== undefined ? Boolean(s.beEnabled) : true;
    const cfgAutoOptEl = document.getElementById('cfgAutoAiOptimize');
    if (cfgAutoOptEl) cfgAutoOptEl.checked = s.autoAiOptimize !== undefined ? Boolean(s.autoAiOptimize) : true;
    document.getElementById('cfgHalt3Sl').checked = Boolean(s.haltOn3Sl);

    const w = s.scoreWeights || CONFIG.SCORE_WEIGHTS;
    el.scoreWeightsGrid.innerHTML = Object.keys(CONFIG.SCORE_WEIGHTS)
      .map(
        (k) => `
      <div class="form-group">
        <label for="w_${k}">${escapeHtml(k)}</label>
        <input type="number" min="0" max="40" id="w_${k}" data-weight-key="${escapeHtml(k)}" value="${Number(w[k] || 0)}" />
      </div>`
      )
      .join('');

    el.propSettingsModal.classList.remove('hidden');
  }

  function closePropModal() {
    el.propSettingsModal.classList.add('hidden');
  }

  function openAiModal() {
    el.cfgSoundCheck.checked = aiAdvisor.settings.soundEnabled;
    el.cfgBrowserNotifCheck.checked = aiAdvisor.settings.browserNotifEnabled;
    el.cfgTgToken.value = aiAdvisor.settings.telegramToken || '';
    el.cfgTgChatId.value = aiAdvisor.settings.telegramChatId || '';
    el.tgTestStatus.textContent = '';
    el.aiSettingsModal.classList.remove('hidden');
  }

  function closeAiModal() {
    el.aiSettingsModal.classList.add('hidden');
  }

  function bindEvents() {
    el.tf5mBtn.addEventListener('click', () => switchTimeframe('5m'));
    el.tf15mBtn.addEventListener('click', () => switchTimeframe('15m'));
    el.tf1hBtn.addEventListener('click', () => switchTimeframe('1h'));
    if (el.tf4hBtn) el.tf4hBtn.addEventListener('click', () => switchTimeframe('4h'));

    el.toggleEmaBtn.addEventListener('click', () => {
      const next = !el.toggleEmaBtn.classList.contains('active');
      el.toggleEmaBtn.classList.toggle('active', next);
      chartManager.setVisibility({ showEma: next }, state.indicators[state.activeTf], state.smc[state.activeTf], state.signalResult.fib);
    });

    if (el.toggleFibBtn) {
      el.toggleFibBtn.addEventListener('click', () => {
        const next = !el.toggleFibBtn.classList.contains('active');
        el.toggleFibBtn.classList.toggle('active', next);
        chartManager.setVisibility({ showFib: next }, state.indicators[state.activeTf], state.smc[state.activeTf], state.signalResult.fib);
      });
    }

    el.toggleSmcBtn.addEventListener('click', () => {
      const next = !el.toggleSmcBtn.classList.contains('active');
      el.toggleSmcBtn.classList.toggle('active', next);
      chartManager.setVisibility({ showSmc: next }, state.indicators[state.activeTf], state.smc[state.activeTf], state.signalResult.fib);
    });

    el.toggleRsiBtn.addEventListener('click', () => {
      const next = !el.toggleRsiBtn.classList.contains('active');
      el.toggleRsiBtn.classList.toggle('active', next);
      el.rsiPaneWrapper.classList.toggle('hidden', !next);
      chartManager.setVisibility({ showRsi: next }, state.indicators[state.activeTf], state.smc[state.activeTf], state.signalResult.fib);
      setTimeout(() => chartManager.resize(), 20);
    });

    el.autoTradeToggle.addEventListener('change', (e) => {
      trading.setAutoTrade(e.target.checked);
      if (e.target.checked && state.signalResult.activeSignal) {
        trading.placeOrder(state.signalResult.activeSignal, true, state.market);
      }
    });

    el.riskPctSelect.addEventListener('change', (e) => trading.setRiskPct(e.target.value));

    if (el.resumeSafetyBtn) {
      el.resumeSafetyBtn.addEventListener('click', () => trading.resumeFromSafetyMode());
    }

    el.resetAccountBtn.addEventListener('click', () => {
      if (confirm('Virtual balansni $10,000.00 ga qaytarib, savdo tarixini saqlagan holda yangilaysizmi?')) {
        trading.resetAccount(true);
      }
    });

    el.retryConnectionBtn.addEventListener('click', () => startApp());

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.tab-pane').forEach((pane) => pane.classList.toggle('active', pane.id === `tab-${target}`));
        if (el.ordersPanel) {
          el.ordersPanel.classList.toggle('bt-expanded', target === 'backtest' || target === 'slanalysis');
        }
        setTimeout(() => {
          if (chartManager) chartManager.resize();
          if (target === 'backtest' && state.lastBacktestCurve) {
            drawBacktestCharts(state.lastBacktestCurve, state.lastBacktestInitial);
          }
        }, 40);
      });
    });

    if (el.slFilterButtons) {
      el.slFilterButtons.addEventListener('click', (e) => {
        const f = e.target.getAttribute('data-sl-filter');
        if (!f) return;
        state.slFilter = f;
        el.slFilterButtons.querySelectorAll('[data-sl-filter]').forEach((b) => b.classList.toggle('active', b === e.target));
        renderSlDashboard();
      });
    }
    if (el.testAiSlRecommendationBtn) {
      el.testAiSlRecommendationBtn.addEventListener('click', () => runAiSlRecommendationBacktest());
    }

    el.pendingTableBody.addEventListener('click', (e) => {
      const id = e.target.getAttribute('data-cancel-id');
      if (id) trading.cancelPendingOrder(id);
    });

    el.activeTableBody.addEventListener('click', (e) => {
      const id = e.target.getAttribute('data-close-id');
      if (id && state.market.price) trading.closeActiveOrderManually(id, state.market.price);
    });

    if (el.aiSignalsTableBody) {
      el.aiSignalsTableBody.addEventListener('click', (e) => {
        const id = e.target.getAttribute('data-copy-sig');
        if (!id) return;
        const found = aiAdvisor.signalLogs.find((s) => s.id === id);
        if (found && navigator.clipboard) {
          const txt = `${found.orderType} BTC/USDT (${found.confidence}%)\nEntry: ${found.entryPrice}\nSL: ${found.slPrice}\nTP: ${found.tpPrice}\nR:R: 1:${found.rr}\nSabab: ${found.reason}`;
          navigator.clipboard.writeText(txt).catch(() => {});
        }
      });
    }

    if (el.runBacktestBtn) el.runBacktestBtn.addEventListener('click', () => runHistoricalBacktest());
    if (el.runAiOptimizeBtn) el.runAiOptimizeBtn.addEventListener('click', () => runAiAutoOptimize());
    if (el.openPropSettingsBtn) el.openPropSettingsBtn.addEventListener('click', openPropModal);
    if (el.closePropModalBtn) el.closePropModalBtn.addEventListener('click', closePropModal);
    if (el.savePropSettingsBtn) {
      el.savePropSettingsBtn.addEventListener('click', () => {
        const nextWeights = {};
        el.scoreWeightsGrid.querySelectorAll('[data-weight-key]').forEach((inp) => {
          nextWeights[inp.getAttribute('data-weight-key')] = Number(inp.value) || 0;
        });
        trading.updateSettings({
          riskPct: Number(document.getElementById('cfgRiskPct').value),
          dailyLossLimitPct: Number(document.getElementById('cfgDailyLossPct').value),
          maxDailyTrades: Number(document.getElementById('cfgMaxDailyTrades').value),
          minScore: Number(document.getElementById('cfgMinScore').value),
          orderMode: (document.getElementById('cfgOrderMode') && document.getElementById('cfgOrderMode').value) || 'AUTO',
          beTriggerR: (document.getElementById('cfgBeTriggerR') && Number(document.getElementById('cfgBeTriggerR').value)) || 0.78,
          tpRR: (document.getElementById('cfgTpRR') && Number(document.getElementById('cfgTpRR').value)) || 2.0,
          beEnabled: document.getElementById('cfgBeEnabled') ? document.getElementById('cfgBeEnabled').checked : true,
          autoAiOptimize: document.getElementById('cfgAutoAiOptimize') ? document.getElementById('cfgAutoAiOptimize').checked : true,
          haltOn3Sl: document.getElementById('cfgHalt3Sl').checked,
          scoreWeights: nextWeights
        });
        closePropModal();
        evaluateSignalsAndAutoTrade();
      });
    }

    if (el.openAiSettingsBtn) el.openAiSettingsBtn.addEventListener('click', openAiModal);
    if (el.closeAiModalBtn) el.closeAiModalBtn.addEventListener('click', closeAiModal);
    if (el.reqNotifPermBtn) {
      el.reqNotifPermBtn.addEventListener('click', async () => {
        const perm = await aiAdvisor.requestBrowserPermission();
        el.tgTestStatus.textContent = `Brauzer ruxsati: ${perm}`;
      });
    }
    if (el.testTelegramBtn) {
      el.testTelegramBtn.addEventListener('click', async () => {
        aiAdvisor.saveSettings({
          telegramToken: el.cfgTgToken.value.trim(),
          telegramChatId: el.cfgTgChatId.value.trim()
        });
        el.tgTestStatus.textContent = 'Yuborilmoqda...';
        try {
          await aiAdvisor.sendTelegramMessage(
            `✅ <b>BTC/USDT Prop Firm Snayper Terminal Ulandi!</b>\nJoriy narx: <code>${fmtPrice(state.market.price)}</code>`
          );
          el.tgTestStatus.textContent = 'Sinov xabari yuborildi!';
        } catch (err) {
          el.tgTestStatus.textContent = err.message;
        }
      });
    }
    if (el.saveAiSettingsBtn) {
      el.saveAiSettingsBtn.addEventListener('click', () => {
        aiAdvisor.saveSettings({
          soundEnabled: el.cfgSoundCheck.checked,
          browserNotifEnabled: el.cfgBrowserNotifCheck.checked,
          telegramToken: el.cfgTgToken.value.trim(),
          telegramChatId: el.cfgTgChatId.value.trim()
        });
        closeAiModal();
      });
    }

    window.addEventListener('resize', () => {
      if (state.lastBacktestCurve) {
        drawBacktestCharts(state.lastBacktestCurve, state.lastBacktestInitial);
      }
    });
  }

  function drawBacktestCharts(curve, initialBalance) {
    const eqCanvas = document.getElementById('btEquityCanvas');
    const ddCanvas = document.getElementById('btDdCanvas');
    if (!eqCanvas || !ddCanvas || !curve || curve.length < 2) return;

    const dpr = window.devicePixelRatio || 1;
    const eqRect = eqCanvas.getBoundingClientRect();
    const ddRect = ddCanvas.getBoundingClientRect();
    if (eqRect.width < 50 || ddRect.width < 50) return;

    eqCanvas.width = Math.round(eqRect.width * dpr);
    eqCanvas.height = Math.round(eqRect.height * dpr);
    const ctx = eqCanvas.getContext('2d');
    ctx.scale(dpr, dpr);

    const w = eqRect.width;
    const h = eqRect.height;
    const padL = 68;
    const padR = 16;
    const padT = 18;
    const padB = 22;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const vals = curve.map((p) => p.equity);
    const rawMin = Math.min(initialBalance, ...vals);
    const rawMax = Math.max(initialBalance, ...vals);
    const margin = Math.max(25, (rawMax - rawMin) * 0.12);
    const yMin = rawMin - margin;
    const yMax = rawMax + margin;
    const ySpan = Math.max(1, yMax - yMin);

    const toX = (idx) => padL + (idx / (curve.length - 1)) * plotW;
    const toY = (val) => padT + ((yMax - val) / ySpan) * plotH;
    const baseY = toY(initialBalance);

    ctx.font = '11px JetBrains Mono, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const steps = 4;
    for (let s = 0; s <= steps; s++) {
      const val = yMin + (ySpan * s) / steps;
      const y = toY(val);
      ctx.strokeStyle = 'rgba(42, 46, 57, 0.75)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();

      ctx.fillStyle = '#9ca3af';
      ctx.fillText(`$${Math.round(val).toLocaleString('en-US')}`, padL - 6, y);
    }

    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = 'rgba(234, 179, 8, 0.75)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(padL, baseY);
    ctx.lineTo(w - padR, baseY);
    ctx.stroke();
    ctx.restore();

    const traceCurve = () => {
      ctx.beginPath();
      ctx.moveTo(toX(0), baseY);
      for (let i = 0; i < curve.length; i++) ctx.lineTo(toX(i), toY(curve[i].equity));
      ctx.lineTo(toX(curve.length - 1), baseY);
      ctx.closePath();
    };

    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, Math.max(0, baseY - padT));
    ctx.clip();
    traceCurve();
    ctx.fillStyle = 'rgba(34, 197, 94, 0.22)';
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, baseY, plotW, Math.max(0, padT + plotH - baseY));
    ctx.clip();
    traceCurve();
    ctx.fillStyle = 'rgba(242, 54, 69, 0.22)';
    ctx.fill();
    ctx.restore();

    ctx.lineWidth = 2;
    for (let i = 1; i < curve.length; i++) {
      ctx.strokeStyle = curve[i].equity >= initialBalance ? '#22c55e' : '#f23645';
      ctx.beginPath();
      ctx.moveTo(toX(i - 1), toY(curve[i - 1].equity));
      ctx.lineTo(toX(i), toY(curve[i].equity));
      ctx.stroke();
    }

    ctx.fillStyle = '#9ca3af';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(fmtDateTime(curve[0].time * 1000), padL, h - 16);
    ctx.textAlign = 'right';
    ctx.fillText(fmtDateTime(curve[curve.length - 1].time * 1000), w - padR, h - 16);

    ddCanvas.width = Math.round(ddRect.width * dpr);
    ddCanvas.height = Math.round(ddRect.height * dpr);
    const dctx = ddCanvas.getContext('2d');
    dctx.scale(dpr, dpr);

    const dw = ddRect.width;
    const dh = ddRect.height;
    const dPadT = 12;
    const dPadB = 10;
    const dPlotH = dh - dPadT - dPadB;
    const maxDd = Math.max(1, ...curve.map((p) => p.drawdownPct || 0)) * 1.15;
    const toDdY = (dd) => dPadT + (dd / maxDd) * dPlotH;

    dctx.font = '10.5px JetBrains Mono, monospace';
    dctx.textAlign = 'right';
    dctx.textBaseline = 'middle';
    [0, maxDd * 0.5, maxDd].forEach((ddVal) => {
      const y = toDdY(ddVal);
      dctx.strokeStyle = 'rgba(42, 46, 57, 0.65)';
      dctx.beginPath();
      dctx.moveTo(padL, y);
      dctx.lineTo(dw - padR, y);
      dctx.stroke();
      dctx.fillStyle = '#f87171';
      dctx.fillText(`-${ddVal.toFixed(1)}%`, padL - 6, y);
    });

    dctx.beginPath();
    dctx.moveTo(padL, dPadT);
    for (let i = 0; i < curve.length; i++) {
      dctx.lineTo(padL + (i / (curve.length - 1)) * (dw - padL - padR), toDdY(curve[i].drawdownPct || 0));
    }
    dctx.lineTo(dw - padR, dPadT);
    dctx.closePath();
    dctx.fillStyle = 'rgba(242, 54, 69, 0.25)';
    dctx.fill();

    dctx.beginPath();
    for (let i = 0; i < curve.length; i++) {
      const x = padL + (i / (curve.length - 1)) * (dw - padL - padR);
      const y = toDdY(curve[i].drawdownPct || 0);
      if (i === 0) dctx.moveTo(x, y);
      else dctx.lineTo(x, y);
    }
    dctx.strokeStyle = '#f23645';
    dctx.lineWidth = 1.6;
    dctx.stroke();
  }

  async function runHistoricalBacktest() {
    if (!BacktestEngine) return;
    const bars5m = Number(el.btBarsSelect ? el.btBarsSelect.value : 52000);
    const btTarget = 'BTCUSDT';

    el.runBacktestBtn.disabled = true;
    el.btStatusText.textContent = `BTC/USDT Binance Futures bo‘yicha real tarixiy shamchalar yuklanmoqda...`;

    try {
      const bt = new BacktestEngine(feed);
      const data = await bt.fetchExtendedHistory(bars5m, btTarget);
      el.btStatusText.textContent = `BTC/USDT (${data.candles5m.length} ta 5m bar) barcha 6 order turi + Maker/Taker komissiya + IS/OOS/Forward hisoblanmoqda...`;
      await new Promise((r) => setTimeout(r, 20));
      const sCfg = trading.state.settings || {};
      const suite = bt.runComparativeSuite(data.candles5m, data.candles15m, data.candles1h, data.candles4h, {
        instrument: 'BTCUSDT',
        initialBalance: CONFIG.INITIAL_BALANCE,
        riskPct: trading.state.riskPct,
        minScore: sCfg.minScore || CONFIG.MIN_SIGNAL_SCORE,
        orderMode: sCfg.orderMode || 'AUTO',
        beEnabled: sCfg.beEnabled !== undefined ? sCfg.beEnabled : CONFIG.BE_ENABLED,
        beTriggerR: sCfg.beTriggerR || CONFIG.BE_TRIGGER_R || 0.78,
        beLockR: sCfg.beLockR !== undefined ? sCfg.beLockR : (CONFIG.BE_LOCK_R || 0.25),
        tpRR: sCfg.tpRR || CONFIG.MIN_RR || 2.0,
        haltOn3Sl: sCfg.haltOn3Sl !== undefined ? sCfg.haltOn3Sl : CONFIG.HALT_ON_3_SL,
        dailyLossLimitPct: sCfg.dailyLossLimitPct || CONFIG.DAILY_LOSS_LIMIT_PCT,
        maxDailyTrades: sCfg.maxDailyTrades || CONFIG.MAX_DAILY_TRADES,
        maxOpenTrades: sCfg.maxOpenTrades || CONFIG.MAX_OPEN_TRADES,
        disabledSetups: sCfg.disabledSetups || [],
        scoreWeights: sCfg.scoreWeights || CONFIG.SCORE_WEIGHTS
      });
      const res = suite.main;
      const coverageNote = `BTC/USDT Binance Futures 5m: ${data.candles5m.length} bar (Maker 0.02% / Taker 0.05%)`;

      state.lastBacktestCurve = res.equityCurve;
      state.lastBacktestInitial = res.initialBalance;

      const pnlCls = res.netPnl > 0 ? 'text-green' : res.netPnl < 0 ? 'text-red' : '';
      const pfText = res.profitFactor === Infinity ? '∞' : res.profitFactor.toFixed(2);
      el.btStatusText.textContent = `${coverageNote} | ${fmtDateTime(res.periodStart)} — ${fmtDateTime(res.periodEnd)}`;

      const monthlyHtml = (res.monthly || []).length
        ? res.monthly
            .map((m) => `
              <div class="bt-month-card">
                <span class="lbl mono">${escapeHtml(m.month)}</span>
                <span class="val mono ${m.pnl >= 0 ? 'text-green' : 'text-red'}">${m.pnl >= 0 ? '+' : ''}${fmtUsd(m.pnl)} (${m.returnPct >= 0 ? '+' : ''}${m.returnPct.toFixed(2)}%)</span>
                <span class="metric-sub mono">${m.trades} savdo • WR <b>${m.winRate.toFixed(1)}%</b> • TP ${m.tpCount || 0} / BE ${m.beCount || 0} / <span class="text-red">SL ${m.sl}</span></span>
                <span class="metric-sub mono">PF ${m.profitFactor || 0} • Avg RR 1:${m.avgRR || 2}</span>
              </div>`)
            .join('')
        : '<div class="muted-text">Oylik ma’lumot yo‘q</div>';

      const aiContinuous = aiAdvisor.generateContinuousImprovement(res.monthly || [], res);
      const monthlySlRows = (res.monthly || [])
        .map((m) => {
          const wrCls = m.winRate >= 65 ? 'text-green' : m.winRate >= 50 ? 'text-amber' : 'text-red';
          const pnlMCls = m.pnl >= 0 ? 'text-green' : 'text-red';
          return `
            <tr>
              <td class="mono"><b>${escapeHtml(m.month)}</b></td>
              <td class="mono">${m.trades} (${m.tpCount || 0}TP / ${m.beCount || 0}BE / ${m.sl}SL)</td>
              <td class="mono ${wrCls}"><b>${m.winRate.toFixed(1)}%</b></td>
              <td class="mono text-red">${m.sl} (${m.slPct ? m.slPct.toFixed(1) : '0.0'}%)</td>
              <td class="mono ${pnlMCls}">${m.pnl >= 0 ? '+' : ''}${fmtUsd(m.pnl)}</td>
              <td class="text-amber">${escapeHtml(m.topSlCause || '--')}</td>
              <td class="text-blue">${escapeHtml(m.aiMonthFix || '--')}</td>
            </tr>`;
        })
        .join('');

      const compRows = suite.comparisons
        .map(({ label, r }) => {
          const cCls = r.netPnl >= 0 ? 'text-green' : 'text-red';
          const cPf = r.profitFactor === Infinity ? '∞' : r.profitFactor.toFixed(2);
          return `
            <tr>
              <td><b>${escapeHtml(label)}</b></td>
              <td class="mono">${r.totalTrades} (${r.winsCount}W/${r.lossesCount}L)</td>
              <td class="mono">${r.winRate.toFixed(1)}%</td>
              <td class="mono text-green">${r.tpPct.toFixed(1)}%</td>
              <td class="mono text-blue">${r.bePct.toFixed(1)}%</td>
              <td class="mono text-red">${r.slPct.toFixed(1)}%</td>
              <td class="mono">${cPf}</td>
              <td class="mono ${cCls}">${r.netPnl >= 0 ? '+' : ''}${fmtUsd(r.netPnl)}</td>
              <td class="mono text-red">-${r.maxDrawdownPct.toFixed(2)}%</td>
              <td class="mono">${fmtUsd(r.expectancy)}</td>
              <td class="mono text-amber">1:${r.avgRR.toFixed(2)}</td>
              <td class="mono">${r.avgDailyTrades.toFixed(2)}/kun</td>
            </tr>`;
        })
        .join('');

      const tradesRows = res.trades.length
        ? res.trades
            .slice(0, 200)
            .map((t) => {
              const tCls = t.pnl > 0 ? 'text-green' : t.pnl < 0 ? 'text-red' : '';
              const badgeCls = t.closeReason === 'TP' || t.closeReason === 'TP2+TRAIL' ? 'status-tp' : t.closeReason === 'BE' ? 'status-be' : 'status-sl';
              return `
                <tr>
                  <td class="mono">${fmtDateTime(t.activatedAt)}</td>
                  <td class="mono">${fmtDateTime(t.closedAt)}</td>
                  <td><span class="${t.side === 'BUY' ? 'text-green' : 'text-red'}"><b>${escapeHtml(t.instrument || '')} ${escapeHtml(t.orderType)}</b></span></td>
                  <td class="mono">${escapeHtml(t.setupType || '--')} (${t.confidence}%)</td>
                  <td class="mono">${t.sizeOz}</td>
                  <td class="mono">${fmtPrice(t.fillPrice)}</td>
                  <td class="mono">${fmtPrice(t.exitPrice)}</td>
                  <td class="mono text-amber">1:${t.rr}</td>
                  <td><span class="status-pill ${badgeCls}">${t.closeReason}</span></td>
                  <td class="mono ${tCls}"><b>${t.pnl >= 0 ? '+' : ''}${fmtUsd(t.pnl)}</b></td>
                  <td class="muted-text" title="${escapeHtml(t.reason)}">${escapeHtml(t.reason)}</td>
                </tr>`;
            })
            .join('')
        : '<tr class="empty-row"><td colspan="11">Savdolar topilmadi</td></tr>';

      el.btResultsContainer.innerHTML = `
        <div class="sl-summary-banner">
          <span><b>Live Promotion Gate:</b></span>
          <span class="${suite.promotionApproved ? 'text-green' : 'text-amber'}">
            ${suite.promotionApproved ? '✓ YANGI STRATEGIA ESKIDAN USTUN' : '⚠ CHOP/FEE FILTRLARI TEKSHIRILMOQDA'}
          </span>
          <span>BUY: <b class="mono">${res.buyTradesCount} (${res.buyWinRate.toFixed(1)}% WR, ${fmtUsd(res.buyNetPnl)})</b></span>
          <span>SELL: <b class="mono">${res.sellTradesCount} (${res.sellWinRate.toFixed(1)}% WR, ${fmtUsd(res.sellNetPnl)})</b></span>
        </div>

        <div class="bt-stats-grid" style="margin-top:8px;">
          <div class="bt-stat"><span class="lbl">Total Trades / Kunlik</span><span class="val mono">${res.totalTrades} (${res.avgDailyTrades.toFixed(2)}/kun)</span></div>
          <div class="bt-stat"><span class="lbl">Win Rate</span><span class="val mono text-green">${res.winRate.toFixed(1)}%</span></div>
          <div class="bt-stat"><span class="lbl">TP / BE / SL %</span><span class="val mono">${res.tpPct.toFixed(1)}% / ${res.bePct.toFixed(1)}% / ${res.slPct.toFixed(1)}%</span></div>
          <div class="bt-stat"><span class="lbl">Profit Factor</span><span class="val mono">${pfText}</span></div>
          <div class="bt-stat"><span class="lbl">Net Profit</span><span class="val mono ${pnlCls}">${res.netPnl >= 0 ? '+' : ''}${fmtUsd(res.netPnl)} (${res.returnPct.toFixed(2)}%)</span></div>
          <div class="bt-stat"><span class="lbl">Max Drawdown</span><span class="val mono text-red">-${res.maxDrawdownPct.toFixed(2)}%</span></div>
          <div class="bt-stat"><span class="lbl">Expectancy / Avg RR</span><span class="val mono">${fmtUsd(res.expectancy)} • 1:${res.avgRR.toFixed(2)}</span></div>
          <div class="bt-stat"><span class="lbl">Max Ketma-Ket SL</span><span class="val mono text-red">${res.maxConsecutiveLosses}</span></div>
        </div>

        <div class="bt-charts-card">
          <div class="bt-equity-title">
            <span><b>Equity Curve &amp; Drawdown (%)</b> — Boshlang‘ich: <b class="mono">${fmtUsd(res.initialBalance)}</b></span>
            <span>Yakuniy Kapital: <b class="mono ${pnlCls}">${fmtUsd(res.finalBalance)}</b></span>
          </div>
          <div class="bt-canvas-wrap">
            <canvas id="btEquityCanvas" class="bt-equity-canvas"></canvas>
            <canvas id="btDdCanvas" class="bt-dd-canvas"></canvas>
          </div>
        </div>

        <div class="bt-section-heading">Har Bir Oy Alohida (Savdo Soni, Winrate, Oylik SL)</div>
        <div class="bt-monthly-grid">${monthlyHtml}</div>

        <div class="bt-section-heading">Oylik SL Tahlili va AI Avto-Takomillashtirish</div>
        <div class="sl-summary-banner" style="margin-bottom:8px;">
          <span><b>🧠 AI Umumiy Xulosa:</b> ${escapeHtml(aiContinuous.summary)}</span>
          ${aiContinuous.recommendedPatch ? '<button id="btApplyAiFixBtn" class="btn btn-sm">AI Taklifni Tekshirib Qo‘llash</button>' : ''}
        </div>
        <table class="data-table">
          <thead>
            <tr>
              <th>Oy</th>
              <th>Zdelka Soni (TP/BE/SL)</th>
              <th>Winrate</th>
              <th>Oylik SL</th>
              <th>Oylik PnL</th>
              <th>Asosiy SL Sababi</th>
              <th>AI Tuzatish Tavsiyasi</th>
            </tr>
          </thead>
          <tbody>${monthlySlRows || '<tr class="empty-row"><td colspan="7">Oylik SL ma’lumoti yo‘q</td></tr>'}</tbody>
        </table>

        <div class="bt-section-heading">Setup Kombinatsiyalari, Eski vs Yangi &amp; Walk-Forward (IS / OOS / Forward)</div>
        <table class="data-table">
          <thead>
            <tr>
              <th>Strategiya / Sinov</th>
              <th>Trades</th>
              <th>Winrate</th>
              <th>TP %</th>
              <th>BE %</th>
              <th>SL %</th>
              <th>PF</th>
              <th>Net Profit</th>
              <th>Max DD</th>
              <th>Expectancy</th>
              <th>Avg RR</th>
              <th>Kunlik</th>
            </tr>
          </thead>
          <tbody>${compRows}</tbody>
        </table>

        <div class="bt-section-heading">Tarixiy Bitimlar (Oxirgi 200 ta, Jami ${res.trades.length})</div>
        <table class="data-table">
          <thead>
            <tr>
              <th>Faollashgan</th>
              <th>Yopilgan</th>
              <th>Order</th>
              <th>Setup / Ball</th>
              <th>Hajm</th>
              <th>Entry</th>
              <th>Exit</th>
              <th>R:R</th>
              <th>Natija</th>
              <th>Foyda/Zarar</th>
              <th>Sabab</th>
            </tr>
          </thead>
          <tbody>${tradesRows}</tbody>
        </table>
      `;

      requestAnimationFrame(() => drawBacktestCharts(res.equityCurve, res.initialBalance));
      const btApplyBtn = document.getElementById('btApplyAiFixBtn');
      if (btApplyBtn && aiContinuous.recommendedPatch) {
        btApplyBtn.addEventListener('click', () => {
          document.querySelector('[data-tab="slanalysis"]').click();
          runAiSlRecommendationBacktest(aiContinuous.recommendedPatch, aiContinuous.label);
        });
      }
    } catch (err) {
      el.btStatusText.textContent = `Xato: ${err.message}`;
      el.btResultsContainer.innerHTML = `<div class="bt-placeholder text-red">${escapeHtml(err.message)}</div>`;
    } finally {
      el.runBacktestBtn.disabled = false;
    }
  }

  async function runAiAutoOptimize() {
    if (!BacktestEngine || !el.runAiOptimizeBtn) return;
    const bars5m = Number(el.btBarsSelect ? el.btBarsSelect.value : 52000);
    el.runAiOptimizeBtn.disabled = true;
    el.btStatusText.textContent = '🧠 AI MFE/MAE TP/SL optimizatsiyasi ishlamoqda...';
    try {
      const bt = new BacktestEngine(feed);
      const data = await bt.fetchExtendedHistory(bars5m, 'BTCUSDT');
      const sCfg = trading.state.settings || {};
      const opt = bt.autoOptimizeParameters(data.candles5m, data.candles15m, data.candles1h, data.candles4h, {
        initialBalance: CONFIG.INITIAL_BALANCE,
        riskPct: trading.state.riskPct,
        orderMode: sCfg.orderMode || 'AUTO',
        beEnabled: sCfg.beEnabled !== undefined ? sCfg.beEnabled : CONFIG.BE_ENABLED,
        beTriggerR: sCfg.beTriggerR || CONFIG.BE_TRIGGER_R || 0.78,
        beLockR: sCfg.beLockR !== undefined ? sCfg.beLockR : (CONFIG.BE_LOCK_R || 0.25),
        tpRR: sCfg.tpRR || CONFIG.MIN_RR || 2.0,
        minScore: sCfg.minScore || CONFIG.MIN_SIGNAL_SCORE,
        haltOn3Sl: sCfg.haltOn3Sl !== undefined ? sCfg.haltOn3Sl : CONFIG.HALT_ON_3_SL,
        dailyLossLimitPct: sCfg.dailyLossLimitPct || CONFIG.DAILY_LOSS_LIMIT_PCT,
        maxDailyTrades: sCfg.maxDailyTrades || CONFIG.MAX_DAILY_TRADES,
        maxOpenTrades: sCfg.maxOpenTrades || CONFIG.MAX_OPEN_TRADES
      });

      const candRows = (opt.candidates || []).map((c) => {
        const r = c.result;
        const isBest = opt.bestCandidate && opt.bestCandidate.label === c.label;
        return `
          <tr${isBest ? ' style="background:rgba(34,197,94,0.12);"' : ''}>
            <td><b>${isBest ? '★ ' : ''}${escapeHtml(c.label)}</b></td>
            <td class="mono">${r.totalTrades}</td>
            <td class="mono ${r.winRate >= 70 ? 'text-green' : 'text-amber'}"><b>${r.winRate.toFixed(1)}%</b></td>
            <td class="mono">${r.profitFactor === Infinity ? '∞' : r.profitFactor.toFixed(2)}</td>
            <td class="mono ${r.netPnl >= 0 ? 'text-green' : 'text-red'}">${r.netPnl >= 0 ? '+' : ''}${fmtUsd(r.netPnl)}</td>
            <td class="mono text-red">-${r.maxDrawdownPct.toFixed(2)}%</td>
            <td class="mono">FWD WR ${c.forward.winRate.toFixed(1)}%</td>
          </tr>`;
      }).join('');

      el.btResultsContainer.innerHTML = `
        <div class="sl-summary-banner" style="margin-bottom:8px;">
          <span><b>🧠 AI Avto-Takomillashtirish:</b> ${escapeHtml(opt.diagnostics)}</span>
          <button id="applyAutoOptBtn" class="btn btn-sm">Eng Yaxshi Parametrni Qo‘llash</button>
        </div>
        <table class="data-table">
          <thead>
            <tr><th>Variant (TP R:R / Smart BE / Setup)</th><th>Trades</th><th>Winrate</th><th>PF</th><th>Net Profit</th><th>Max DD</th><th>Forward WR</th></tr>
          </thead>
          <tbody>${candRows}</tbody>
        </table>
      `;
      el.btStatusText.textContent = `🧠 AI Avto-Takomillashtirish yakunlandi | Tavsiya: ${opt.bestCandidate ? opt.bestCandidate.label : 'Joriy'}`;

      const applyOpt = () => {
        if (!opt.recommendedPatch) return;
        trading.updateSettings(opt.recommendedPatch);
        aiAdvisor.recordOptimization({ label: opt.bestCandidate ? opt.bestCandidate.label : 'AI Opt', patch: opt.recommendedPatch });
        evaluateSignalsAndAutoTrade();
      };
      if (sCfg.autoAiOptimize && opt.improved && opt.bestCandidate && opt.bestCandidate.result.winRate >= 70) {
        applyOpt();
        el.btStatusText.textContent += ' (Avtomatik qo‘llandi ✓)';
      }
      const btn = document.getElementById('applyAutoOptBtn');
      if (btn) btn.addEventListener('click', () => { applyOpt(); btn.textContent = 'Qo‘llandi ✓'; btn.disabled = true; });
    } catch (err) {
      el.btStatusText.textContent = `AI Optimizatsiya xatosi: ${err.message}`;
    } finally {
      el.runAiOptimizeBtn.disabled = false;
    }
  }

  async function startApp() {
    el.feedErrorBanner.classList.add('hidden');
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await feed.start();
        return;
      } catch (err) {
        if (attempt < 3) {
          el.wsStatusBadge.className = 'ws-badge connecting';
          el.wsStatusText.textContent = `Qayta ulanilmoqda (${attempt}/3)...`;
          await new Promise((r) => setTimeout(r, 1500));
        } else {
          el.wsStatusBadge.className = 'ws-badge error';
          el.wsStatusText.textContent = 'Ulanish xatosi';
          el.feedErrorMsg.textContent = err.message || 'Binance Futures BTC/USDT serveriga ulanib bo‘lmadi.';
          el.feedErrorBanner.classList.remove('hidden');
          trading.setFeedConnected(false, err.message);
        }
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    try {
      initChart();
      bindEvents();
      renderTradingUI();
      renderSlDashboard();
      renderAiSignalsLog();
      renderNewsAndSession();
      setInterval(renderNewsAndSession, 1000);
      if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
        navigator.serviceWorker.register('sw.js').catch(() => {});
      }
      let deferredInstallPrompt = null;
      const installBtn = document.getElementById('installAppBtn');
      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredInstallPrompt = e;
        if (installBtn) installBtn.classList.remove('hidden');
      });
      if (installBtn) {
        installBtn.addEventListener('click', async () => {
          if (!deferredInstallPrompt) return;
          deferredInstallPrompt.prompt();
          try { await deferredInstallPrompt.userChoice; } catch (_) {}
          deferredInstallPrompt = null;
          installBtn.classList.add('hidden');
        });
      }
      startApp();
    } catch (err) {
      el.feedErrorMsg.textContent = err.message;
      el.feedErrorBanner.classList.remove('hidden');
    }
  });
})(window);
