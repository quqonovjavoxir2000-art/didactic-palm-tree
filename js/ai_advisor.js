(function (global) {
  'use strict';

  const XauApp = (global.XauApp = global.XauApp || {});
  if (!XauApp.CONFIG && typeof require === 'function') {
    require('./config.js');
  }
  const { CONFIG } = XauApp;

  const SL_ARCHIVE_KEY = 'btcusdt_prop_sl_analysis_v3';
  const OPT_LOG_KEY = 'btcusdt_ai_opt_log_v1';

  class AiAdvisor {
    constructor(onLogChange) {
      this.onLogChange = onLogChange;
      this.settings = this.loadSettings();
      this.signalLogs = [];
      this.slAnalyses = this.loadSlAnalyses();
      this.optimizationLog = this.loadOptimizationLog();
      this.sentIds = new Set();
    }

    defaultSettings() {
      return { soundEnabled: true, browserNotifEnabled: true, telegramToken: '', telegramChatId: '' };
    }

    loadSettings() {
      try {
        const raw = localStorage.getItem(CONFIG.AI_SETTINGS_KEY);
        if (!raw) return this.defaultSettings();
        return { ...this.defaultSettings(), ...JSON.parse(raw) };
      } catch (_) {
        return this.defaultSettings();
      }
    }

    saveSettings(next) {
      this.settings = { ...this.settings, ...next };
      try { localStorage.setItem(CONFIG.AI_SETTINGS_KEY, JSON.stringify(this.settings)); } catch (_) {}
    }

    loadSlAnalyses() {
      try {
        const raw = localStorage.getItem(SL_ARCHIVE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      } catch (_) { return []; }
    }

    saveSlAnalyses() {
      try { localStorage.setItem(SL_ARCHIVE_KEY, JSON.stringify(this.slAnalyses.slice(0, 300))); } catch (_) {}
    }

    loadOptimizationLog() {
      try {
        const raw = localStorage.getItem(OPT_LOG_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
      } catch (_) { return []; }
    }

    recordOptimization(entry) {
      this.optimizationLog.unshift({ ...entry, ts: Date.now() });
      this.optimizationLog = this.optimizationLog.slice(0, 20);
      try { localStorage.setItem(OPT_LOG_KEY, JSON.stringify(this.optimizationLog)); } catch (_) {}
    }

    analyzeMarket(ctx, signalResult, propStats) {
      if (!ctx || !ctx.ind5m || !ctx.ind15m || !ctx.ind1h) {
        return {
          decision: 'WAIT',
          decisionReason: 'BTC/USDT Futures ma’lumotlari yuklanmoqda...',
          currentTrend: 'NEUTRAL',
          trend4hText: 'Yuklanmoqda',
          trend1hText: 'Yuklanmoqda',
          setup15mText: '--',
          entry5mText: '--',
          fibZoneText: '--',
          nextLiquidityText: '--',
          srText: '--',
          clusterText: '--',
          fundamentalText: 'Yuklanmoqda...',
          newsSentimentText: 'Yuklanmoqda...',
          buyConfirmations: [],
          sellConfirmations: [],
          marketStateText: 'Kutilmoqda',
          signalQuality: 0
        };
      }

      const align = (signalResult && signalResult.alignment) || {
        t4h: { direction: ctx.ind4h ? ctx.ind4h.trend : 'NEUTRAL', structureLabel: '--' },
        t1h: { direction: ctx.ind1h ? ctx.ind1h.trend : 'NEUTRAL', structureLabel: '--' },
        allowedSide: null,
        status: 'WAIT',
        statusReason: '4H va 1H trend tekshirilmoqda'
      };
      const fib = signalResult && signalResult.fib;
      const active = signalResult && signalResult.activeSignal;
      const best = signalResult && signalResult.bestCandidate;

      const smc15 = ctx.smc15m;
      const smc5 = ctx.smc5m;
      const ind5 = ctx.ind5m;
      const fp = ind5.footprint || { deltaPct: 0, rvol: 0 };
      const st5 = (smc5 && smc5.structure) || {};

      const st4Txt = align.t4h.stDir === 1 ? ' • ST↑' : align.t4h.stDir === -1 ? ' • ST↓' : '';
      const st1Txt = align.t1h.stDir === 1 ? ' • ST↑' : align.t1h.stDir === -1 ? ' • ST↓' : '';
      const trend4hText = `${align.t4h.direction} (${align.t4h.structureLabel || 'HH/HL'}${st4Txt})`;
      const trend1hText = `${align.t1h.direction} (${align.t1h.structureLabel || 'EMA50/200'}${st1Txt})`;
      const setup15mText = smc15 && smc15.pullback
        ? (smc15.pullback.bullishPullback ? 'Bullish Pullback ✓' : smc15.pullback.bearishPullback ? 'Bearish Pullback ✓' : 'Pullback kutilmoqda')
        : '--';
      const entry5mText = active
        ? `SIGNAL: ${active.orderType} @ ${active.entryPrice.toFixed(2)}`
        : st5.bosBull ? 'Bullish BOS + CHOCH ✓'
        : st5.chochBull ? 'Bullish CHOCH ✓'
        : st5.bosBear ? 'Bearish BOS + CHOCH ✓'
        : st5.chochBear ? 'Bearish CHOCH ✓'
        : best ? `Kutilmoqda (${best.orderType})` : '5m Tasdiq kutilmoqda';

      const fibZoneText = fib && fib.valid
        ? `${fib.anchorSource} ${fib.direction}: ${fib.ratioPct}% (${fib.nearestLevel ? fib.nearestLevel.label : '--'})${fib.inZone618_705 ? ' • Golden OTE ★' : fib.inOte ? ' • OTE ✓' : ''}`
        : 'Aniqlanmoqda';

      const upLiq = smc15 && smc15.nextBuyLiquidity ? smc15.nextBuyLiquidity.toFixed(2) : '--';
      const dnLiq = smc15 && smc15.nextSellLiquidity ? smc15.nextSellLiquidity.toFixed(2) : '--';
      const nextLiquidityText = `Yuqori: ${upLiq} | Past: ${dnLiq}`;

      const sup = smc15 && smc15.sr && smc15.sr.nearestSupport ? smc15.sr.nearestSupport.price.toFixed(2) : '--';
      const res = smc15 && smc15.sr && smc15.sr.nearestResistance ? smc15.sr.nearestResistance.price.toFixed(2) : '--';
      const srText = `Sup ${sup} / Res ${res}`;

      const buyConfirmations = [
        `4H Bullish/ST: ${(align.t4h.direction === 'BULLISH' || align.t4h.stBull) ? '✓' : '✗'}`,
        `1H Bullish/ST: ${(align.t1h.direction === 'BULLISH' || align.t1h.stBull) ? '✓' : '✗'}`,
        `15M Pullback: ${smc15 && smc15.pullback && smc15.pullback.bullishPullback ? '✓' : '✗'}`,
        `5M CHOCH/BOS: ${st5.chochBull || st5.bosBull ? '✓' : '✗'}`,
        `ADX(15m)≥19: ${ctx.ind15m.adx !== null && ctx.ind15m.adx >= 19 ? '✓' : '✗'}`,
        `Klaster/OB: ${(smc15 && smc15.pullback && smc15.pullback.inBullObOrFvg) || (ctx.cluster && ctx.cluster.bullScore >= 0.6) ? '✓' : '✗'}`
      ];

      const sellConfirmations = [
        `4H Bearish/ST: ${(align.t4h.direction === 'BEARISH' || align.t4h.stBear) ? '✓' : '✗'}`,
        `1H Bearish/ST: ${(align.t1h.direction === 'BEARISH' || align.t1h.stBear) ? '✓' : '✗'}`,
        `15M Pullback: ${smc15 && smc15.pullback && smc15.pullback.bearishPullback ? '✓' : '✗'}`,
        `5M CHOCH/BOS: ${st5.chochBear || st5.bosBear ? '✓' : '✗'}`,
        `ADX(15m)≥19: ${ctx.ind15m.adx !== null && ctx.ind15m.adx >= 19 ? '✓' : '✗'}`,
        `Klaster/OB: ${(smc15 && smc15.pullback && smc15.pullback.inBearObOrFvg) || (ctx.cluster && ctx.cluster.bearScore >= 0.6) ? '✓' : '✗'}`
      ];

      const sess = this.getCurrentSession();
      const spreadVal = Number.isFinite(ctx.spread) ? `$${ctx.spread.toFixed(2)}` : '--';
      const marketStateText = `${sess.shortName} • Spred ${spreadVal} • RVOL ${fp.rvol.toFixed(1)}x • ATR ${(ind5.atr || 0).toFixed(0)}`;

      const cn = ctx.cryptoNews;
      const newsSentimentText = cn && Number.isFinite(cn.sentimentScore)
        ? `News Sentiment: ${cn.sentimentScore >= 0 ? '+' : ''}${cn.sentimentScore} ${cn.label || 'Neutral'}`
        : 'News Sentiment: Kutilmoqda...';
      const fn = ctx.fundamental;
      const fundamentalText = fn && fn.available
        ? (fn.shortSummary || `F&G ${fn.fngValue || '--'} • BTC.D ${fn.btcDominancePct || '--'}% (${fn.bias || 'NEUTRAL'})`)
        : 'F&G / BTC.D kutilyapti...';
      const cl = ctx.cluster;
      const clusterText = cl ? cl.summary : 'Klaster tahlili hisoblanmoqda...';

      let decision = 'WAIT';
      let decisionReason = '';

      if (sess.isWeekend && CONFIG.WEEKEND_BLOCK_TRADING !== false) {
        decision = 'NO TRADE';
        decisionReason = 'Shanba–Yakshanba (Weekend): Past likvidlik sababli bot dam oladi. Savdo Dushanbadan tiklanadi.';
      } else if (ctx.macroNews && ctx.macroNews.macroGuardActive) {
        decision = 'WAIT';
        decisionReason = ctx.macroNews.guardReason || 'WAIT (Yangilik kutilmoqda - Yuqori Volatillik)';
      } else if (propStats && propStats.dailyLimitReached) {
        decision = 'NO TRADE';
        decisionReason = propStats.dailyHaltedReason || 'Kunlik 2% zarar limiti yoki 3-SL himoyasi ishga tushgan.';
      } else if (propStats && propStats.remainingTrades <= 0) {
        decision = 'NO TRADE';
        decisionReason = `Kunlik maksimum ${propStats.maxDailyTrades || CONFIG.MAX_DAILY_TRADES || 6} ta savdo limiti bajarildi.`;
      } else if (align.status === 'NO_TRADE') {
        decision = 'NO TRADE';
        decisionReason = align.statusReason;
      } else if (!align.allowedSide) {
        decision = 'WAIT';
        decisionReason = '4H va 1H trendlar to‘liq bir yo‘nalishda tasdiqlanmaguncha kutilmoqda.';
      } else if (active) {
        decision = active.side;
        decisionReason = `SIGNAL: ${active.orderType} @ ${active.entryPrice.toFixed(2)} (${active.score}%): ${active.reason}. RR 1:${active.rr}.`;
      } else if (best && best.failedGates && best.failedGates.length) {
        decision = 'WAIT';
        decisionReason = `${align.allowedSide} yo‘nalishi faol, lekin kutilmoqda: ${best.failedGates.slice(0, 3).join(', ')}.`;
      } else {
        decision = 'WAIT';
        decisionReason = 'Sifatli (72%+) setup shakllanishi kutilmoqda.';
      }

      return {
        decision,
        decisionReason,
        currentTrend: align.allowedSide === 'BUY' ? 'BULLISH' : align.allowedSide === 'SELL' ? 'BEARISH' : align.status,
        trend4h: align.t4h.direction,
        trend1h: align.t1h.direction,
        trend4hText,
        trend1hText,
        setup15mText,
        entry5mText,
        fibZoneText,
        nextLiquidityText,
        srText,
        clusterText,
        fundamentalText,
        newsSentimentText,
        buyConfirmations,
        sellConfirmations,
        marketStateText,
        signalQuality: active ? active.score : (best ? best.score : 0)
      };
    }

    analyzeClosedTrade(trade) {
      if (!trade || trade.closeReason !== 'SL' || trade.pnl >= 0) return null;
      const ctx = trade.contextSnapshot || {};
      const fib = trade.fibSnapshot || {};
      const isBuy = trade.side === 'BUY';

      const causes = [];
      let category = 'MARKET_NOISE';
      let failedTf = '5M';
      let problemFilter = '5M Entry Timing';
      let recommendation = '5M da CHOCH o‘rniga to‘liq BOS + Liquidity Sweep tasdig‘ini kutish';
      let proposedPatch = { minScore: 78, requireSweep: true };

      const wrong4h = (isBuy && ctx.trend4h !== 'BULLISH') || (!isBuy && ctx.trend4h !== 'BEARISH');
      const wrong1h = (isBuy && ctx.trend1h !== 'BULLISH') || (!isBuy && ctx.trend1h !== 'BEARISH');
      if (wrong4h || wrong1h) {
        category = 'COUNTER_TREND';
        failedTf = wrong4h ? '4H' : '1H';
        problemFilter = '4H/1H Trend Alignment';
        causes.push(`${failedTf} trend (${wrong4h ? ctx.trend4h : ctx.trend1h}) savdo yo‘nalishiga mos bo‘lmagan`);
        recommendation = 'Faqat 4H va 1H EMA50/200 + HH/HL bir xil bo‘lganda savdo ochish';
        proposedPatch = { minScore: 80, strictHtf: true };
      }

      if (fib && fib.inOte === false) {
        if (category === 'MARKET_NOISE') {
          category = 'FIBONACCI'; failedTf = '15M'; problemFilter = 'Fibonacci OTE';
          recommendation = 'Kirishni Fib 0.618–0.705 Golden OTE zonasiga yaqinlashtirish';
          proposedPatch = { requireGoldenOte: true, minScore: 78 };
        }
        causes.push(`Narx OTE zonasidan tashqarida (${ctx.fibLevel || '--'}) kirilgan`);
      }

      if (ctx.sweep === 'No Sweep') {
        if (category === 'MARKET_NOISE') {
          category = 'LIQUIDITY_TRAP'; failedTf = '5M'; problemFilter = 'Liquidity Sweep Filtri';
          recommendation = 'Liquidity Sweep bo‘lmasa entry ni kechiktirish';
          proposedPatch = { requireSweep: true, minScore: 78 };
        }
        causes.push('Liquidity Sweep kuzatilmasdan erta kirilgan (stop-huntga tushgan)');
      }

      if (ctx.obFvg === 'None') {
        if (category === 'MARKET_NOISE') {
          category = 'OB_FVG_FAIL'; failedTf = '15M'; problemFilter = 'OB / FVG Confluence';
          recommendation = 'OB va FVG Fibonacci OTE bilan birlashgan zonalarda kirish';
          proposedPatch = { requireObFvgConfluence: true, minScore: 80 };
        }
        causes.push('Order Block yoki FVG zonasida aniq reaksiya bo‘lmagan');
      }

      const monthStr = new Date(trade.closedAt || Date.now()).toISOString().slice(0, 7);
      if (Number.isFinite(trade.mfeR) && trade.mfeR >= 0.65) {
        category = 'BE_MISSED'; failedTf = '5M'; problemFilter = 'Smart BE Trigger';
        recommendation = `Savdo +${trade.mfeR.toFixed(2)}R foydaga chiqib qaytgan — Smart BE ni 0.74R ga tushirish`;
        proposedPatch = { beTriggerR: 0.74 };
        causes.push(`MFE +${trade.mfeR.toFixed(2)}R gacha chiqib BE ga ulgurmagan`);
      }
      if (Number.isFinite(ctx.adx15) && ctx.adx15 < (CONFIG.MIN_ADX_15M || 19)) {
        category = 'CHOP_ADX'; failedTf = '15M'; problemFilter = 'ADX Chop Filtri';
        recommendation = `ADX 15m/1h chegarasini >= ${(CONFIG.MIN_ADX_15M || 19) + 1} ga ko‘tarish`;
        proposedPatch = { minAdx15: (CONFIG.MIN_ADX_15M || 19) + 1, minAdx1h: (CONFIG.MIN_ADX_1H || 20) + 1 };
        causes.push(`15M ADX = ${ctx.adx15} (< ${CONFIG.MIN_ADX_15M || 19} flet bozor)`);
      }
      if (Number.isFinite(ctx.atr1hPct) && ctx.atr1hPct < (CONFIG.MIN_ATR_1H_PCT || 0.42)) {
        category = 'LOW_VOL_CHOP'; failedTf = '1H'; problemFilter = '1H Volatillik (ATR%)';
        recommendation = '1H ATR% >= 0.45% bo‘lmaguncha savdo ochmaslik';
        proposedPatch = { minAtr1hPct: 0.45, minAdx15: 20 };
        causes.push(`1H ATR% = ${ctx.atr1hPct}% (past volatillik chop)`);
      }
      if (Number.isFinite(ctx.fundingRatePct) && ((isBuy && ctx.fundingRatePct >= 0.03) || (!isBuy && ctx.fundingRatePct <= -0.03))) {
        causes.push(`Yuqori Funding Rate (${ctx.fundingRatePct}%) squeeze xavfi`);
      }
      if (!causes.length) {
        causes.push('5M CHOCH soxta chiqishi yoki Klaster zonasi qayta testi');
      }

      const dt = new Date(trade.closedAt || Date.now());
      const report = {
        id: `SLA_${trade.id}`,
        tradeId: trade.id,
        month: monthStr,
        dateStr: dt.toLocaleDateString('uz-UZ', { timeZone: 'Asia/Tashkent' }),
        timeStr: dt.toLocaleTimeString('uz-UZ', { timeZone: 'Asia/Tashkent', hour12: false }),
        closedAt: trade.closedAt || Date.now(),
        side: trade.side,
        orderType: trade.orderType,
        entryPrice: trade.fillPrice,
        slPrice: trade.slPrice,
        tpPrice: trade.tpPrice,
        sizeOz: trade.sizeOz,
        lossAmount: Math.abs(trade.pnl),
        rsi: ctx.rsi5 !== null && ctx.rsi5 !== undefined ? ctx.rsi5 : '--',
        trend4h: ctx.trend4h || '--',
        trend1h: ctx.trend1h || '--',
        setup15m: ctx.setup15m || '--',
        entry5m: ctx.entry5m || '--',
        fibLevel: ctx.fibLevel || '--',
        oteState: ctx.oteState || '--',
        obFvg: ctx.obFvg || '--',
        chochBos: ctx.chochBos || '--',
        sweep: ctx.clusterSummary || ctx.sweep || '--',
        category,
        failedTf,
        aiCause: causes.join('; '),
        problemFilter,
        recommendation,
        proposedPatch,
        setupSignature: `${trade.side} | ${trade.orderType} | ${ctx.obFvg || 'NoOB'}`
      };

      if (!this.slAnalyses.some((r) => r.tradeId === report.tradeId)) {
        this.slAnalyses.unshift(report);
        this.saveSlAnalyses();
      }
      return report;
    }

    getSlDashboardStats(filterMode = 'ALL') {
      const now = Date.now();
      const dayStart = new Date();
      dayStart.setUTCHours(0, 0, 0, 0);
      const weekMs = 7 * 24 * 3600 * 1000;
      const monthMs = 30 * 24 * 3600 * 1000;

      let rows = this.slAnalyses.slice();
      if (filterMode === 'TODAY') rows = rows.filter((r) => r.closedAt >= dayStart.getTime());
      else if (filterMode === 'WEEK') rows = rows.filter((r) => now - r.closedAt <= weekMs);
      else if (filterMode === 'MONTH') rows = rows.filter((r) => now - r.closedAt <= monthMs);
      else if (filterMode === 'BUY') rows = rows.filter((r) => r.side === 'BUY');
      else if (filterMode === 'SELL') rows = rows.filter((r) => r.side === 'SELL');
      else if (filterMode === 'FIB') rows = rows.filter((r) => r.category === 'FIBONACCI' || String(r.oteState).includes('Outside'));
      else if (filterMode === 'COUNTER_TREND') rows = rows.filter((r) => r.category === 'COUNTER_TREND');

      const setupLoss = {};
      for (const r of this.slAnalyses) {
        const k = r.setupSignature || r.category;
        if (!setupLoss[k]) setupLoss[k] = { setup: k, count: 0, totalLoss: 0 };
        setupLoss[k].count++;
        setupLoss[k].totalLoss += r.lossAmount || 0;
      }
      const worstSetup = Object.values(setupLoss).sort((a, b) => b.totalLoss - a.totalLoss)[0] || null;
      if (filterMode === 'WORST_SETUP' && worstSetup) {
        rows = rows.filter((r) => (r.setupSignature || r.category) === worstSetup.setup);
      }

      const monthlySlMap = {};
      for (const r of this.slAnalyses) {
        const ym = r.month || new Date(r.closedAt || Date.now()).toISOString().slice(0, 7);
        if (!monthlySlMap[ym]) monthlySlMap[ym] = { month: ym, slCount: 0, totalLoss: 0, causes: {}, patches: [] };
        monthlySlMap[ym].slCount++;
        monthlySlMap[ym].totalLoss += r.lossAmount || 0;
        const c = r.problemFilter || r.category || 'MARKET_NOISE';
        monthlySlMap[ym].causes[c] = (monthlySlMap[ym].causes[c] || 0) + 1;
        if (r.proposedPatch) monthlySlMap[ym].patches.push({ label: r.recommendation, patch: r.proposedPatch });
      }
      const monthlySlBreakdown = Object.values(monthlySlMap)
        .sort((a, b) => b.month.localeCompare(a.month))
        .map((m) => {
          const top = Object.entries(m.causes).sort((a, b) => b[1] - a[1])[0];
          const topRec = m.patches[0] || { label: 'Limit pullback va ADX >= 21 filtrini qo‘llash', patch: { orderMode: 'LIMIT_ONLY', minAdx15: 21 } };
          return {
            month: m.month,
            slCount: m.slCount,
            totalLoss: Number(m.totalLoss.toFixed(2)),
            topCause: top ? `${top[0]} (${top[1]}x)` : '--',
            aiDiagnosis: `${m.month}: ${m.slCount} ta SL (-$${m.totalLoss.toFixed(2)}). Asosiy muammo: ${top ? top[0] : '--'}.`,
            aiRecommendation: topRec.label,
            proposedPatch: topRec.patch
          };
        });

      return {
        rows,
        totalSlCount: this.slAnalyses.length,
        filteredCount: rows.length,
        totalSlLoss: rows.reduce((s, r) => s + (r.lossAmount || 0), 0),
        worstSetup,
        monthlySlBreakdown
      };
    }

    /**
     * Evaluates monthly backtest + MFE/MAE + SL/TP history for self-improving AI tuning.
     */
    generateContinuousImprovement(monthlyRows = [], btStats = null) {
      const slMonths = (monthlyRows || []).filter((m) => (m.sl || 0) > 0);
      const disabledSetups = btStats && Array.isArray(btStats.setupBreakdown)
        ? btStats.setupBreakdown.filter((s) => s.trades >= 4 && (s.pnl < 0 || s.winRate < 58)).map((s) => s.setup)
        : [];
      const mfe = (btStats && btStats.mfeStats) || null;
      const tpRecRR = mfe && mfe.beReached18RCount >= 5 ? 2.0 : (btStats && btStats.tpPct >= 30 ? 2.2 : 2.0);
      const beRecR = mfe && mfe.slNearBeCount >= 4 ? 0.74 : (CONFIG.BE_TRIGGER_R || 0.78);

      if (btStats && (disabledSetups.length > 0 || (mfe && mfe.slNearBeCount >= 3))) {
        const pruneTxt = disabledSetups.length ? `Zararli setup o‘chiriladi (${disabledSetups.join(', ')})` : 'Barcha aktiv setuplar foydali';
        const tpTxt = `TP R:R 1:${tpRecRR.toFixed(1)}, Smart BE ${beRecR}R`;
        const summary = `${pruneTxt} • SL MFE tahlili (${mfe ? mfe.slNearBeCount : 0} ta SL BE ga yetmay qaytgan) → Tavsiya: ${tpTxt}.`;
        return {
          status: 'ACTIONABLE',
          summary,
          tpRecRR,
          beRecR,
          disabledSetups,
          recommendedPatch: { disabledSetups, tpRR: tpRecRR, beTriggerR: beRecR },
          label: `${pruneTxt} + ${tpTxt}`
        };
      }

      if (!slMonths.length && !this.slAnalyses.length) {
        return {
          status: 'OPTIMAL',
          summary: `Joriy strategiya optimal (TP 1:${tpRecRR.toFixed(1)}, Smart BE ${beRecR}R) — zararli setup topilmadi.`,
          tpRecRR,
          beRecR,
          recommendedPatch: null
        };
      }
      const worstMonth = slMonths.slice().sort((a, b) => (a.pnl || 0) - (b.pnl || 0))[0];
      if (worstMonth && worstMonth.aiPatch) {
        return {
          status: 'ACTIONABLE',
          worstMonth: worstMonth.month,
          tpRecRR,
          beRecR,
          summary: `Eng zaif oy (${worstMonth.month}: WR ${Number(worstMonth.winRate || 0).toFixed(1)}%, SL ${worstMonth.sl}) tahlili asosida AI tavsiyasi: ${worstMonth.aiMonthFix} | TP 1:${tpRecRR.toFixed(1)}`,
          recommendedPatch: { ...worstMonth.aiPatch, tpRR: tpRecRR, disabledSetups },
          label: `${worstMonth.aiMonthFix} + TP 1:${tpRecRR.toFixed(1)}`
        };
      }
      const latestSl = this.slAnalyses[0];
      return {
        status: 'ACTIONABLE',
        tpRecRR,
        beRecR,
        summary: latestSl ? `Oxirgi SL sababi (${latestSl.problemFilter}): ${latestSl.recommendation}` : `Smart BE (${beRecR}R) va TP 1:${tpRecRR.toFixed(1)} rejimini kalibrlash`,
        recommendedPatch: (latestSl && latestSl.proposedPatch) || { beTriggerR: beRecR, tpRR: tpRecRR, minAdx15: 20, minAdx1h: 21 },
        label: (latestSl && latestSl.recommendation) || `TP 1:${tpRecRR.toFixed(1)} + Smart BE ${beRecR}R`
      };
    }

    /**
     * Informative 24/7 BTC Session Indicator (never blocks trading; Weekend flags 50% risk).
     */
    getCurrentSession() {
      const now = new Date();
      const day = now.getUTCDay();
      const h = now.getUTCHours();
      const uztClock = now.toLocaleTimeString('uz-UZ', {
        timeZone: 'Asia/Tashkent',
        hour12: false,
        hour: '2-digit',
        minute: '2-digit'
      });

      if (day === 0 || day === 6) {
        return { name: `Shanba–Yakshanba (YOPILGAN) • ${uztClock}`, shortName: 'Weekend OFF', badge: 'text-red', active: false, isWeekend: true };
      }
      if (h >= 0 && h < 8) {
        return { name: `Asia (24/7 Aktiv) • ${uztClock} UZT`, shortName: 'Asia', badge: 'text-blue', active: true, isWeekend: false };
      }
      if (h >= 8 && h < 13) {
        return { name: `London (24/7 Aktiv) ✓ • ${uztClock} UZT`, shortName: 'London', badge: 'text-green', active: true, isWeekend: false };
      }
      if (h >= 13 && h < 21) {
        return { name: `NY Sessiyasi (24/7 Aktiv) ✓ • ${uztClock} UZT`, shortName: 'New York', badge: 'text-green', active: true, isWeekend: false };
      }
      return { name: `Kechki NY / Pre-Asia (24/7) • ${uztClock} UZT`, shortName: 'Late NY', badge: 'text-blue', active: true, isWeekend: false };
    }

    getNextNewsAlert(liveMacro = null) {
      const nowMs = Date.now();
      if (liveMacro && liveMacro.macroGuardActive) {
        return {
          title: liveMacro.guardReason || 'WAIT (Yangilik kutilmoqda - Yuqori Volatillik)',
          impact: 'HIGH',
          countdown: 'BLOK (±20m)',
          isImminent: true,
          macroGuardActive: true
        };
      }
      if (liveMacro && liveMacro.nextEvent) {
        const ev = liveMacro.nextEvent;
        const diffSec = Math.max(0, Math.floor((ev.timeMs - nowMs) / 1000));
        const hh = String(Math.floor(diffSec / 3600)).padStart(2, '0');
        const mm = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
        const ss = String(diffSec % 60).padStart(2, '0');
        const uztStr = new Date(ev.timeMs).toLocaleTimeString('uz-UZ', { timeZone: 'Asia/Tashkent', hour12: false, hour: '2-digit', minute: '2-digit' });
        return {
          title: `${ev.title} (${uztStr} UZT)`,
          impact: 'HIGH',
          countdown: `${hh}:${mm}:${ss}`,
          isImminent: diffSec <= 1200,
          macroGuardActive: diffSec <= 1200
        };
      }

      if (liveMacro && liveMacro.ts) {
        return {
          title: 'Bu hafta qolgan USD HIGH yangilik yo‘q (Bozor tinch)',
          impact: 'LOW',
          countdown: 'YASHIL',
          isImminent: false,
          macroGuardActive: false
        };
      }

      return {
        title: 'USD Makro Taqvimi (ForexFactory) yuklanmoqda...',
        impact: 'HIGH',
        countdown: '--:--:--',
        isImminent: false,
        macroGuardActive: false
      };
    }

    playSignalChime(side) {
      if (!this.settings.soundEnabled) return;
      try {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        const freqs = side === 'BUY' ? [523.25, 659.25, 783.99] : [659.25, 523.25, 440.0];
        freqs.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, now + idx * 0.09);
          gain.gain.setValueAtTime(0.08, now + idx * 0.09);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.25);
          osc.connect(gain); gain.connect(ctx.destination);
          osc.start(now + idx * 0.09); osc.stop(now + idx * 0.09 + 0.26);
        });
      } catch (_) {}
    }

    async requestBrowserPermission() {
      if (!('Notification' in global)) return 'unsupported';
      if (Notification.permission === 'granted') return 'granted';
      if (Notification.permission !== 'denied') return await Notification.requestPermission();
      return Notification.permission;
    }

    sendBrowserNotification(title, body) {
      if (!this.settings.browserNotifEnabled || !('Notification' in global)) return;
      if (Notification.permission === 'granted') {
        try { new Notification(title, { body }); } catch (_) {}
      }
    }

    async sendTelegramMessage(text) {
      const token = (this.settings.telegramToken || '').trim();
      const chatId = (this.settings.telegramChatId || '').trim();
      if (!token || !chatId) return { ok: false, skipped: true };
      const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' })
      });
      if (!res.ok) throw new Error(`Telegram API xatosi (${res.status}): ${await res.text()}`);
      return await res.json();
    }

    formatTelegramSignal(signal) {
      const icon = signal.side === 'BUY' ? '🟢' : '🔴';
      const tierTxt = signal.tier === 'STRONG' ? '🔥 STRONG SIGNAL (85%+)' : '⚡ QUALITY SIGNAL (70–84%)';
      const reasonsList = (signal.factors || []).map((f) => `  ✅ ${f}`).join('\n');
      return (
        `${icon} <b>BTC/USDT FUTURES ${tierTxt} — ${signal.confidence}%</b>\n` +
        `📊 <b>SIGNAL:</b> ${signal.orderType} @ <code>${signal.entryPrice.toFixed(2)}</code>\n\n` +
        `🔴 <b>SL:</b> <code>${signal.slPrice.toFixed(2)}</code>\n` +
        `🟢 <b>TP (1: ${signal.rr} R:R):</b> <code>${signal.tpPrice.toFixed(2)}</code>\n\n` +
        `🧠 <b>Tasdiqlar:</b>\n${reasonsList}`
      );
    }

    async notifyOrderLifecycle(eventType, order, exitPrice = null, pnl = null) {
      let slReport = null;
      if (eventType === 'SL') slReport = this.analyzeClosedTrade(order);
      if (!this.settings.telegramToken || !this.settings.telegramChatId) return slReport;

      let text = '';
      const ot = (order && order.orderType) || 'BTC/USDT';
      const fillStr = order && Number.isFinite(order.fillPrice) ? order.fillPrice.toFixed(2) : '--';
      if (eventType === 'ACTIVATED') {
        text =
          `🔵 <b>${ot} FAOLLASHDI (BTC/USDT)</b>\n` +
          `• Kirish: <code>${fillStr}</code> | Hajm: ${order.sizeOz} BTC\n` +
          `• SL: <code>${order.slPrice.toFixed(2)}</code> | TP (1:${order.rr}): <code>${order.tpPrice.toFixed(2)}</code>`;
      } else if (eventType === 'BE_LOCKED') {
        const oldSlStr = order && Number.isFinite(order.initialSlPrice) ? order.initialSlPrice.toFixed(2) : '--';
        const tpStr = order && Number.isFinite(order.tpPrice) ? order.tpPrice.toFixed(2) : '--';
        text =
          `🛡 <b>BE SURILDI — SMART BREAKEVEN (${ot})</b>\n` +
          `• Kirish: <code>${fillStr}</code>\n` +
          `• SL surildi: <code>${oldSlStr}</code> → <code>${order.slPrice.toFixed(2)}</code> (+${CONFIG.BE_LOCK_R || 0.25}R himoya)\n` +
          `• TP: <code>${tpStr}</code>`;
      } else if (eventType === 'TP') {
        text =
          `✅ <b>TAKE PROFIT YOPILDI (${ot})</b>\n` +
          `• Kirish: <code>${fillStr}</code> → TP: <code>${Number(exitPrice).toFixed(2)}</code>\n` +
          `• Foyda: <b>+$${Math.abs(pnl || 0).toFixed(2)}</b> (1:${order.rr || 2} R:R)`;
      } else if (eventType === 'BE') {
        text =
          `🛡 <b>BREAKEVEN BILAN YOPILDI (${ot})</b>\n` +
          `• Kirish: <code>${fillStr}</code> → Chiqish: <code>${Number(exitPrice).toFixed(2)}</code>\n` +
          `• Natija: <b>${(pnl || 0) >= 0 ? '+' : '-'}$${Math.abs(pnl || 0).toFixed(2)}</b>`;
      } else if (eventType === 'SL') {
        text =
          `❌ <b>STOP LOSS URILDI (${ot})</b>\n` +
          `• Kirish: <code>${fillStr}</code> → SL: <code>${Number(exitPrice).toFixed(2)}</code>\n` +
          `• Zarar: <b>-$${Math.abs(pnl || 0).toFixed(2)}</b>\n` +
          (slReport ? `🧠 <b>AI Sabab:</b> ${slReport.aiCause}\n💡 <b>Tavsiya:</b> ${slReport.recommendation}` : '');
      }
      if (text) {
        try { await this.sendTelegramMessage(text); } catch (_) {}
      }
      return slReport;
    }

    async dispatchSignalIfNew(signal) {
      if (!signal || this.sentIds.has(signal.id)) return;
      this.sentIds.add(signal.id);

      const logEntry = {
        id: signal.id, timestamp: Date.now(), orderType: signal.orderType, side: signal.side,
        tier: signal.tier, tierLabel: signal.tierLabel, confidence: signal.confidence,
        entryPrice: signal.entryPrice, tpPrice: signal.tpPrice,
        slPrice: signal.slPrice,
        rr: signal.rr, reason: signal.reason, telegramSent: false
      };

      this.playSignalChime(signal.side);
      this.sendBrowserNotification(
        `BTC/USDT ${signal.orderType} (${signal.confidence}%)`,
        `Entry: ${signal.entryPrice.toFixed(2)} | SL: ${signal.slPrice.toFixed(2)} | TP2: ${signal.tp2Price.toFixed(2)} (1:${signal.rr})`
      );

      if (this.settings.telegramToken && this.settings.telegramChatId) {
        try {
          await this.sendTelegramMessage(this.formatTelegramSignal(signal));
          logEntry.telegramSent = true;
        } catch (err) { logEntry.telegramError = err.message; }
      }

      this.signalLogs.unshift(logEntry);
      if (this.signalLogs.length > 50) this.signalLogs = this.signalLogs.slice(0, 50);
      if (this.onLogChange) this.onLogChange(this.signalLogs);
    }
  }

  XauApp.AiAdvisor = AiAdvisor;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AiAdvisor;
  }
})(typeof window !== 'undefined' ? window : globalThis);
