(function (global) {
  'use strict';

  const XauApp = (global.XauApp = global.XauApp || {});
  if (!XauApp.CONFIG && typeof require === 'function') {
    require('./config.js');
  }
  const { CONFIG } = XauApp;

  function round2(v) {
    return Math.round(v * 100) / 100;
  }

  function isWeekendUtc(tsMs = Date.now()) {
    const dow = new Date(tsMs).getUTCDay();
    return dow === 0 || dow === 6;
  }

  function getOrderFeePct(orderType) {
    const ot = String(orderType || '').toUpperCase();
    return ot.includes('LIMIT') ? CONFIG.MAKER_FEE_PCT : CONFIG.TAKER_FEE_PCT;
  }

  const ExecutionHelpers = {
    round2,
    isWeekendUtc,
    getOrderFeePct,

    computePositionSize({
      balance,
      entryPrice,
      slPrice,
      spread = 0,
      orderType = 'BUY MARKET',
      riskPct = CONFIG.DEFAULT_RISK_PCT,
      consecLosses = 0,
      tsMs = Date.now(),
      instCfg = CONFIG.INSTRUMENTS.BTCUSDT,
      maxLeverage = CONFIG.MAX_LEVERAGE
    }) {
      const stopDist = Math.abs(entryPrice - slPrice);
      if (stopDist <= 10) return { sizeBtc: 0, effRiskPct: 0 };
      let effRisk = Math.min(2.0, Number(riskPct) || CONFIG.DEFAULT_RISK_PCT);
      if (CONFIG.WEEKEND_BLOCK_TRADING === false && isWeekendUtc(tsMs)) {
        effRisk *= (CONFIG.WEEKEND_RISK_MULT || 0.5);
      }
      if (consecLosses >= (CONFIG.CONSEC_SL_SAFETY || 2)) {
        effRisk *= (CONFIG.SAFETY_RISK_MULT || 0.7);
      }
      const riskUsd = Math.max(2.0, balance * (effRisk / 100));
      const isLimit = String(orderType || '').toUpperCase().includes('LIMIT');
      const feePct = isLimit ? (instCfg.makerFeePct || CONFIG.MAKER_FEE_PCT) : (instCfg.takerFeePct || CONFIG.TAKER_FEE_PCT);
      const slip = isLimit ? 0 : entryPrice * (instCfg.slippagePct || CONFIG.SLIPPAGE_PCT);
      const commRoundTrip = entryPrice * feePct * 2;
      const effectiveDist = stopDist + Math.max(0, spread) * 0.5 + commRoundTrip + slip;
      const precMult = Math.pow(10, instCfg.qtyPrecision || 3);
      const rawBtc = Math.max(1 / precMult, Math.floor((riskUsd / effectiveDist) * precMult) / precMult);
      const maxBtcByLev = Math.floor(((balance * maxLeverage) / Math.max(1, entryPrice)) * precMult) / precMult;
      return {
        sizeBtc: Math.max(1 / precMult, Math.min(rawBtc, maxBtcByLev)),
        effRiskPct: round2(effRisk)
      };
    },

    computeEntryFillPrice(orderType, side, refPrice, spread = 0, instCfg = CONFIG.INSTRUMENTS.BTCUSDT) {
      const ot = String(orderType || '').toUpperCase();
      if (ot.includes('LIMIT')) return round2(refPrice);
      const slipHalf = refPrice * (instCfg.slippagePct || CONFIG.SLIPPAGE_PCT) * 0.5;
      if (ot.includes('STOP')) {
        return round2(side === 'BUY' ? refPrice + slipHalf : refPrice - slipHalf);
      }
      const halfSpread = Math.max(0, spread) * 0.5;
      return round2(side === 'BUY' ? refPrice + halfSpread + slipHalf : refPrice - halfSpread - slipHalf);
    },

    computeExitPriceAndCosts({
      side,
      orderType = 'BUY MARKET',
      fillPrice,
      targetExitPrice,
      sizeBtc,
      holdMs = 0,
      closeReason = 'SL',
      instCfg = CONFIG.INSTRUMENTS.BTCUSDT
    }) {
      const isTp = closeReason === 'TP' || closeReason === 'TP2+TRAIL';
      const isManual = closeReason === 'MANUAL';
      const slipHalf = (isTp || isManual) ? 0 : targetExitPrice * (instCfg.slippagePct || CONFIG.SLIPPAGE_PCT) * 0.5;
      const exitPrice = round2(
        (isTp || isManual)
          ? targetExitPrice
          : (side === 'BUY' ? targetExitPrice - slipHalf : targetExitPrice + slipHalf)
      );
      const isEntryLimit = String(orderType || '').toUpperCase().includes('LIMIT');
      const entryFeePct = isEntryLimit ? (instCfg.makerFeePct || 0.0002) : (instCfg.takerFeePct || 0.0005);
      const exitFeePct = isTp ? (instCfg.makerFeePct || 0.0002) : (instCfg.takerFeePct || 0.0005);
      const comm = fillPrice * sizeBtc * entryFeePct + exitPrice * sizeBtc * exitFeePct;
      const fundingDailyPct = instCfg.fundingDailyPct || 0.0003;
      const daysHeld = Math.max(0, holdMs) / 86400000;
      const funding = fillPrice * sizeBtc * fundingDailyPct * daysHeld;
      const costs = Math.max(0, comm + funding);
      const raw = side === 'BUY' ? (exitPrice - fillPrice) * sizeBtc : (fillPrice - exitPrice) * sizeBtc;
      return {
        exitPrice,
        costs: round2(costs),
        pnl: round2(raw - costs)
      };
    }
  };

  class VirtualTradingEngine {
    constructor(onChange, onLifecycle) {
      this.onChange = onChange;
      this.onLifecycle = onLifecycle;
      this.feedConnected = true;
      this.orderSeq = 0;
      this.state = this.loadState();
      this.ensureDailyBucket();
    }

    utcDayKey(tsMs = Date.now()) {
      return new Date(tsMs).toISOString().slice(0, 10);
    }

    defaultSettings() {
      return {
        riskPct: CONFIG.DEFAULT_RISK_PCT,
        dailyLossLimitPct: CONFIG.DAILY_LOSS_LIMIT_PCT,
        maxDailyTrades: CONFIG.MAX_DAILY_TRADES || 6,
        maxOpenTrades: CONFIG.MAX_OPEN_TRADES || 5,
        minScore: CONFIG.MIN_SIGNAL_SCORE,
        orderMode: CONFIG.DEFAULT_ORDER_MODE || 'AUTO',
        beEnabled: CONFIG.BE_ENABLED !== undefined ? CONFIG.BE_ENABLED : true,
        beTriggerR: CONFIG.BE_TRIGGER_R || 0.78,
        beLockR: CONFIG.BE_LOCK_R || 0.25,
        tpRR: CONFIG.MIN_RR || 2.0,
        autoAiOptimize: true,
        disabledSetups: [],
        haltOn3Sl: CONFIG.HALT_ON_3_SL,
        scoreWeights: { ...CONFIG.SCORE_WEIGHTS }
      };
    }

    defaultState() {
      return {
        balance: CONFIG.INITIAL_BALANCE,
        peakBalance: CONFIG.INITIAL_BALANCE,
        riskPct: CONFIG.DEFAULT_RISK_PCT,
        autoTrade: false,
        dailyDay: this.utcDayKey(),
        dailyStartBalance: CONFIG.INITIAL_BALANCE,
        dailyPnl: 0,
        dailyProfit: 0,
        dailyLoss: 0,
        dailyTradeCount: 0,
        dailyRiskUsedPct: 0,
        consecutiveWins: 0,
        consecutiveLosses: 0,
        safetyModeActive: false,
        dailyHalted: false,
        dailyHaltedReason: '',
        slCooldownUntil: 0,
        lastZoneTrade: null,
        pendingOrders: [],
        activeOrders: [],
        history: [],
        placedSignalIds: [],
        placedSetupKeys: [],
        executionLogs: [],
        settings: this.defaultSettings()
      };
    }

    ensureDailyBucket(tsMs = Date.now()) {
      const today = this.utcDayKey(tsMs);
      if (this.state.dailyDay !== today) {
        this.state.dailyDay = today;
        this.state.dailyStartBalance = this.state.balance;
        this.state.dailyPnl = 0;
        this.state.dailyProfit = 0;
        this.state.dailyLoss = 0;
        this.state.dailyTradeCount = 0;
        this.state.dailyRiskUsedPct = 0;
        this.state.consecutiveLosses = 0;
        this.state.dailyHalted = false;
        this.state.dailyHaltedReason = '';
        this.state.safetyModeActive = false;
        this.saveState();
      }
    }

    loadState() {
      try {
        const raw = localStorage.getItem(CONFIG.STORAGE_KEY);
        if (!raw) return this.defaultState();
        const parsed = JSON.parse(raw);
        const def = this.defaultState();
        return {
          ...def,
          ...parsed,
          settings: {
            ...def.settings,
            ...(parsed.settings || {}),
            scoreWeights: { ...def.settings.scoreWeights, ...((parsed.settings && parsed.settings.scoreWeights) || {}) }
          },
          pendingOrders: Array.isArray(parsed.pendingOrders) ? parsed.pendingOrders : [],
          activeOrders: Array.isArray(parsed.activeOrders) ? parsed.activeOrders : [],
          history: Array.isArray(parsed.history) ? parsed.history : [],
          placedSignalIds: Array.isArray(parsed.placedSignalIds) ? parsed.placedSignalIds : [],
          placedSetupKeys: Array.isArray(parsed.placedSetupKeys) ? parsed.placedSetupKeys : [],
          executionLogs: Array.isArray(parsed.executionLogs) ? parsed.executionLogs : []
        };
      } catch (_) {
        return this.defaultState();
      }
    }

    saveState() {
      try {
        localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(this.state));
      } catch (_) {}
    }

    notify() {
      this.saveState();
      if (this.onChange) this.onChange(this.state);
    }

    logExecution(type, message, extra = {}) {
      this.state.executionLogs.unshift({
        id: `LOG_${Date.now()}_${++this.orderSeq}`,
        ts: Date.now(),
        type,
        message,
        ...extra
      });
      if (this.state.executionLogs.length > 200) {
        this.state.executionLogs = this.state.executionLogs.slice(0, 200);
      }
    }

    setFeedConnected(connected, reason = '') {
      const prev = this.feedConnected;
      this.feedConnected = Boolean(connected);
      if (prev !== this.feedConnected) {
        this.logExecution(this.feedConnected ? 'CONN_OK' : 'CONN_LOST', this.feedConnected ? 'Binance WebSocket aloqasi tiklandi' : `Aloqa uzildi: ${reason}`);
        this.saveState();
      }
    }

    updateSettings(partial) {
      const cur = this.state.settings || this.defaultSettings();
      const next = {
        ...cur,
        ...partial,
        riskPct: Math.min(2.0, Math.max(0.1, Number(partial.riskPct !== undefined ? partial.riskPct : cur.riskPct) || 0.5)),
        dailyLossLimitPct: Math.min(2.0, Math.max(0.5, Number(partial.dailyLossLimitPct !== undefined ? partial.dailyLossLimitPct : cur.dailyLossLimitPct) || 2.0)),
        maxDailyTrades: Math.min(8, Math.max(1, Math.round(Number(partial.maxDailyTrades !== undefined ? partial.maxDailyTrades : cur.maxDailyTrades) || 6))),
        maxOpenTrades: Math.min(6, Math.max(1, Math.round(Number(partial.maxOpenTrades !== undefined ? partial.maxOpenTrades : cur.maxOpenTrades) || 5))),
        minScore: Math.min(95, Math.max(70, Math.round(Number(partial.minScore !== undefined ? partial.minScore : cur.minScore) || 70))),
        orderMode: partial.orderMode || cur.orderMode || 'AUTO',
        beEnabled: partial.beEnabled !== undefined ? Boolean(partial.beEnabled) : Boolean(cur.beEnabled),
        beTriggerR: Math.min(1.5, Math.max(0.5, Number(partial.beTriggerR !== undefined ? partial.beTriggerR : cur.beTriggerR) || 0.78)),
        beLockR: Math.min(1.0, Math.max(0, Number(partial.beLockR !== undefined ? partial.beLockR : cur.beLockR) || 0.25)),
        tpRR: Math.min(3.5, Math.max(2.0, Number(partial.tpRR !== undefined ? partial.tpRR : cur.tpRR) || 2.0)),
        autoAiOptimize: partial.autoAiOptimize !== undefined ? Boolean(partial.autoAiOptimize) : (cur.autoAiOptimize !== undefined ? Boolean(cur.autoAiOptimize) : true),
        disabledSetups: Array.isArray(partial.disabledSetups) ? partial.disabledSetups : (cur.disabledSetups || [])
      };

      this.state.settings = next;
      this.state.riskPct = next.riskPct;
      this.notify();
    }

    setRiskPct(pct) {
      const val = Number(pct);
      if (val >= 0.25 && val <= 2.0) {
        this.state.riskPct = val;
        if (this.state.settings) this.state.settings.riskPct = val;
        this.notify();
      }
    }

    setAutoTrade(enabled) {
      this.state.autoTrade = Boolean(enabled);
      this.notify();
    }

    resumeFromSafetyMode() {
      this.state.safetyModeActive = false;
      this.logExecution('SAFETY_CLEAR', 'Foydalanuvchi 2-SL xavfsizlik rejimini tasdiqlab davom ettirdi');
      this.notify();
    }

    resetAccount(keepHistory = false) {
      const autoTrade = this.state.autoTrade;
      const settings = this.state.settings;
      const prevHistory = keepHistory ? this.state.history : [];
      this.state = this.defaultState();
      this.state.autoTrade = autoTrade;
      this.state.settings = settings;
      this.state.riskPct = settings.riskPct;
      this.state.history = prevHistory;
      this.notify();
    }

    isDailyLimitReached(tsMs = Date.now()) {
      this.ensureDailyBucket(tsMs);
      const limitPct = Math.min(2.0, this.state.settings.dailyLossLimitPct || CONFIG.DAILY_LOSS_LIMIT_PCT);
      const limitUsd = (this.state.dailyStartBalance || this.state.balance) * (limitPct / 100);
      return this.state.dailyPnl <= -limitUsd || this.state.dailyHalted;
    }

    isDailyTradeLimitReached(tsMs = Date.now()) {
      this.ensureDailyBucket(tsMs);
      const maxTrades = Math.min(8, this.state.settings.maxDailyTrades || CONFIG.MAX_DAILY_TRADES || 6);
      return this.state.dailyTradeCount >= maxTrades;
    }

    getOpenCount() {
      return this.state.pendingOrders.length + this.state.activeOrders.length;
    }

    hasSignalOrder(signal) {
      const signalId = typeof signal === 'string' ? signal : signal && signal.id;
      if (!signalId) return false;
      return (
        this.state.pendingOrders.some((o) => o.signalId === signalId) ||
        this.state.activeOrders.some((o) => o.signalId === signalId) ||
        this.state.placedSignalIds.includes(signalId)
      );
    }

    isSamePriceZone() {
      return false;
    }

    /**
     * BTCUSDT qty sizing in BTC (3 decimal precision), identical to BacktestEngine.
     */
    calculateLotSize(entryPrice, slPrice, spread = 0, orderType = 'BUY MARKET', tsMs = Date.now()) {
      const instCfg = CONFIG.INSTRUMENTS.BTCUSDT;
      const { sizeBtc } = ExecutionHelpers.computePositionSize({
        balance: this.state.balance,
        entryPrice,
        slPrice,
        spread,
        orderType,
        riskPct: this.state.riskPct || CONFIG.DEFAULT_RISK_PCT,
        consecLosses: this.state.consecutiveLosses || 0,
        tsMs,
        instCfg,
        maxLeverage: CONFIG.MAX_LEVERAGE
      });
      return sizeBtc;
    }

    recalculateOrderSizeForSl(orderId, newSlPrice) {
      const ord = this.state.pendingOrders.find((o) => o.id === orderId) || this.state.activeOrders.find((o) => o.id === orderId);
      if (!ord || !Number.isFinite(newSlPrice)) return false;
      ord.slPrice = round2(newSlPrice);
      const refEntry = ord.fillPrice || ord.entryPrice;
      ord.initialRisk = Math.max(10, Math.abs(refEntry - ord.slPrice));
      ord.sizeOz = this.calculateLotSize(refEntry, ord.slPrice, ord.spread || 2, ord.orderType);
      ord.remainingOz = ord.sizeOz;
      this.logExecution('LOT_RECALC', `${ord.id} SL o‘zgardi (${ord.slPrice}) → Hajm: ${ord.sizeOz} BTC`);
      this.notify();
      return true;
    }

    canOpenOrder(signal, isAuto = false, tsMs = Date.now()) {
      this.ensureDailyBucket(tsMs);
      if (!signal) return { ok: false, reason: 'Signal mavjud emas' };
      if ((CONFIG.WEEKEND_BLOCK_TRADING !== false && isWeekendUtc(tsMs)) || signal.weekendBlocked) {
        return { ok: false, reason: 'Shanba–Yakshanba (Weekend): Savdo Yopilgan' };
      }
      if (!this.feedConnected) return { ok: false, reason: 'Binance aloqasi uzilgan' };
      if (!CONFIG.BACKTEST_PARITY_MODE && signal.macroBlocked) return { ok: false, reason: 'Makro yangilik himoyasi (±20 daq)' };
      if (this.isDailyLimitReached(tsMs)) return { ok: false, reason: this.state.dailyHaltedReason || 'Kunlik 2% zarar limiti to‘ldi' };
      if (this.isDailyTradeLimitReached(tsMs)) return { ok: false, reason: `BTCUSDT kunlik ${this.state.settings.maxDailyTrades || CONFIG.MAX_DAILY_TRADES || 6} ta trade limiti tugadi` };

      const unprotCount = this.state.activeOrders.filter((o) => !o.beMoved).length;
      const maxPending = CONFIG.MAX_PENDING_ORDERS || 1;
      const maxUnprot = CONFIG.MAX_UNPROTECTED_TRADES || 2;
      const maxOpen = this.state.settings.maxOpenTrades || CONFIG.MAX_OPEN_TRADES || 5;
      const atr = (signal.contextSnapshot && signal.contextSnapshot.atr) || 120;
      const sameZoneActive = [...this.state.pendingOrders, ...this.state.activeOrders].some(
        (o) => o.side === signal.side && Math.abs(o.entryPrice - signal.entryPrice) <= atr * (CONFIG.ZONE_DEDUP_ATR_MULT || 0.9)
      );
      if (this.state.pendingOrders.length >= maxPending || unprotCount >= maxUnprot || this.getOpenCount() >= maxOpen || sameZoneActive) {
        return { ok: false, reason: `Maksimal himoyalanmagan pozitsiyalar (${unprotCount}/${maxUnprot}) yoki yaqin zona band` };
      }

      if (tsMs < this.state.slCooldownUntil) {
        const remMin = Math.ceil((this.state.slCooldownUntil - tsMs) / 60000);
        return { ok: false, reason: `SL cooldown faol (${remMin} daq qoldi)` };
      }
      const safetyMinScore = CONFIG.SAFETY_MIN_SCORE || 80;
      if ((this.state.safetyModeActive || (this.state.consecutiveLosses || 0) >= (CONFIG.CONSEC_SL_SAFETY || 2)) && signal.score < safetyMinScore) {
        return { ok: false, reason: `2-SL xavfsizlik rejimi: faqat ${safetyMinScore}%+ signal kerak` };
      }
      if (signal.score < (this.state.settings.minScore || CONFIG.MIN_SIGNAL_SCORE)) {
        return { ok: false, reason: `AI Score (${signal.score}%) minimal ${this.state.settings.minScore}% dan past` };
      }
      if (signal.rr < CONFIG.MIN_RR) {
        return { ok: false, reason: `R:R (1:${signal.rr}) minimal 1:${CONFIG.MIN_RR} dan past` };
      }
      if (this.hasSignalOrder(signal)) {
        return { ok: false, reason: 'Duplicate signal bloklandi' };
      }
      return { ok: true, reason: 'OK' };
    }

    placeOrder(signal, isAuto = false, market = null, tsMs = Date.now()) {
      const gate = this.canOpenOrder(signal, isAuto, tsMs);
      if (!gate.ok) {
        if (isAuto) this.logExecution('BLOCKED', gate.reason, { signalId: signal && signal.id });
        return { order: null, blockedReason: gate.reason };
      }

      const stopDist = Math.abs(signal.entryPrice - signal.slPrice);
      if (stopDist <= 10) return { order: null, blockedReason: 'SL masofasi noto‘g‘ri' };

      const instCfg = CONFIG.INSTRUMENTS.BTCUSDT;
      const spread = (market && Number.isFinite(market.spread))
        ? market.spread
        : ((signal.contextSnapshot && signal.contextSnapshot.spread) || signal.entryPrice * (instCfg.spreadPct || 0.00002));
      const { sizeBtc, effRiskPct } = ExecutionHelpers.computePositionSize({
        balance: this.state.balance,
        entryPrice: signal.entryPrice,
        slPrice: signal.slPrice,
        spread,
        orderType: signal.orderType,
        riskPct: this.state.riskPct || CONFIG.DEFAULT_RISK_PCT,
        consecLosses: this.state.consecutiveLosses || 0,
        tsMs,
        instCfg,
        maxLeverage: CONFIG.MAX_LEVERAGE
      });
      const uniqueId = `BTC_${tsMs}_${++this.orderSeq}_${Math.floor(Math.random() * 900 + 100)}`;

      const isMarketOrder = String(signal.orderType || '').includes('MARKET');
      const mktRefMid = (market && Number.isFinite(market.price))
        ? market.price
        : (market && Number.isFinite(market.bid) && Number.isFinite(market.ask))
          ? (market.bid + market.ask) * 0.5
          : signal.entryPrice;
      const fillPx = isMarketOrder
        ? ExecutionHelpers.computeEntryFillPrice(signal.orderType, signal.side, mktRefMid, spread, instCfg)
        : null;

      const order = {
        id: uniqueId,
        instrument: 'BTCUSDT',
        signalId: signal.id,
        setupKey: signal.setupKey || `BTCUSDT_${signal.side}_${Math.round(signal.entryPrice)}`,
        setupType: signal.setupType || 'MTF_SNIPER',
        side: signal.side,
        orderType: signal.orderType,
        feePct: getOrderFeePct(signal.orderType),
        tier: signal.tier || 'QUALITY',
        entryPrice: isMarketOrder ? fillPx : round2(signal.entryPrice),
        tpPrice: round2(signal.tpPrice),
        tp1Price: round2(signal.tpPrice),
        tp2Price: round2(signal.tpPrice),
        tp3Price: round2(signal.tpPrice),
        slPrice: round2(signal.slPrice),
        initialSlPrice: round2(signal.slPrice),
        rr: Math.max(2.0, Number(signal.rr) || 2.0),
        initialRisk: round2(stopDist),
        atr: (signal.contextSnapshot && signal.contextSnapshot.atr) || 150,
        spread: round2(spread),
        adaptiveBeTriggerR: signal.adaptiveBeTriggerR || null,
        beMoved: false,
        tp1Hit: false,
        tp2Hit: false,
        partialRealizedPnl: 0,
        sizeOz: sizeBtc,
        remainingOz: sizeBtc,
        confidence: signal.confidence,
        reason: signal.reason,
        contextSnapshot: signal.contextSnapshot || null,
        clusterSnapshot: signal.clusterSnapshot || null,
        fibSnapshot: signal.fibSnapshot || null,
        status: isMarketOrder ? 'ACTIVE' : 'PENDING',
        createdAt: tsMs,
        activatedAt: isMarketOrder ? tsMs : null,
        fillPrice: fillPx,
        unrealizedPnl: 0
      };

      const effRiskUsed = effRiskPct;
      if (isMarketOrder) {
        this.state.activeOrders.unshift(order);
        this.state.dailyTradeCount += 1;
        this.state.dailyRiskUsedPct = round2(this.state.dailyRiskUsedPct + effRiskUsed);
        this.logExecution('MARKET_OPEN', `${order.orderType} @ ${order.fillPrice} (${order.sizeOz} BTC)`, { orderId: order.id });
        if (this.onLifecycle) this.onLifecycle('ACTIVATED', order);
      } else {
        this.state.pendingOrders.unshift(order);
        this.logExecution('PENDING_PLACED', `${order.orderType} @ ${order.entryPrice} (${order.sizeOz} BTC)`, { orderId: order.id });
      }

      if (signal.id && !this.state.placedSignalIds.includes(signal.id)) {
        this.state.placedSignalIds.push(signal.id);
        if (this.state.placedSignalIds.length > 100) this.state.placedSignalIds = this.state.placedSignalIds.slice(-100);
      }
      if (order.setupKey && !this.state.placedSetupKeys.includes(order.setupKey)) {
        this.state.placedSetupKeys.push(order.setupKey);
        if (this.state.placedSetupKeys.length > 60) this.state.placedSetupKeys = this.state.placedSetupKeys.slice(-60);
      }
      this.state.lastZoneTrade = { side: signal.side, entryPrice: signal.entryPrice, ts: Date.now() };

      this.notify();
      return { order, blockedReason: null };
    }

    cancelPendingOrder(orderId) {
      const idx = this.state.pendingOrders.findIndex((o) => o.id === orderId);
      if (idx === -1) return false;
      const [ord] = this.state.pendingOrders.splice(idx, 1);
      this.logExecution('CANCELLED', `${ord.orderType} bekor qilindi`, { orderId });
      this.notify();
      return true;
    }

    closeActiveOrderManually(orderId, currentMarketPrice) {
      const idx = this.state.activeOrders.findIndex((o) => o.id === orderId);
      if (idx === -1 || !Number.isFinite(currentMarketPrice)) return false;

      const order = this.state.activeOrders[idx];
      const remBtc = order.remainingOz || order.sizeOz;
      const comm = (order.fillPrice + currentMarketPrice) * remBtc * (order.feePct || CONFIG.TAKER_FEE_PCT);
      const rawPnl = order.side === 'BUY' ? (currentMarketPrice - order.fillPrice) * remBtc : (order.fillPrice - currentMarketPrice) * remBtc;
      this.finalizeOrderClose(idx, currentMarketPrice, (order.partialRealizedPnl || 0) + rawPnl - comm, 'MANUAL');
      this.notify();
      return true;
    }

    executePartialTakeProfit(pos, levelNum, targetPrice, pct) {
      const closeBtc = Math.min(pos.remainingOz, Math.max(0.001, Math.round(pos.sizeOz * (pct / 100) * 1000) / 1000));
      if (closeBtc <= 0 || pos.remainingOz <= 0) return;

      const feePct = levelNum === 1 ? (pos.feePct || CONFIG.TAKER_FEE_PCT) : CONFIG.MAKER_FEE_PCT;
      const comm = (pos.fillPrice + targetPrice) * closeBtc * feePct;
      const rawPnl = pos.side === 'BUY' ? (targetPrice - pos.fillPrice) * closeBtc : (pos.fillPrice - targetPrice) * closeBtc;
      const netPartial = round2(rawPnl - comm);

      pos.remainingOz = Math.round(Math.max(0, pos.remainingOz - closeBtc) * 1000) / 1000;
      pos.partialRealizedPnl = round2((pos.partialRealizedPnl || 0) + netPartial);
      this.state.balance = round2(this.state.balance + netPartial);
      this.state.dailyPnl = round2(this.state.dailyPnl + netPartial);
      if (netPartial > 0) this.state.dailyProfit = round2(this.state.dailyProfit + netPartial);
      if (this.state.balance > (this.state.peakBalance || CONFIG.INITIAL_BALANCE)) {
        this.state.peakBalance = this.state.balance;
      }

      if (levelNum === 1) {
        pos.tp1Hit = true;
        if (this.state.settings.beOnTp1 && !pos.beMoved) {
          const lock = (pos.initialRisk || 100) * CONFIG.BE_LOCK_R;
          pos.slPrice = round2(pos.side === 'BUY' ? pos.fillPrice + lock : pos.fillPrice - lock);
          pos.beMoved = true;
          if (this.onLifecycle) this.onLifecycle('BE_LOCKED', pos);
        }
        this.logExecution('TP1_PARTIAL', `TP1 (${pct}%) yopildi @ ${targetPrice} (+$${netPartial})`, { orderId: pos.id });
        if (this.onLifecycle) this.onLifecycle('TP1', pos, targetPrice, netPartial);
      } else if (levelNum === 2) {
        pos.tp2Hit = true;
        const lockPx = pos.side === 'BUY'
          ? Math.max(pos.slPrice, pos.fillPrice + (pos.initialRisk || 100) * 1.0)
          : Math.min(pos.slPrice, pos.fillPrice - (pos.initialRisk || 100) * 1.0);
        pos.slPrice = round2(lockPx);
        pos.beMoved = true;
        this.logExecution('TP2_PARTIAL', `TP2 (${pct}%) yopildi @ ${targetPrice} (+$${netPartial})`, { orderId: pos.id });
        if (this.onLifecycle) this.onLifecycle('TP2', pos, targetPrice, netPartial);
      }
    }

    finalizeOrderClose(activeIndex, exitPrice, totalNetPnl, closeReason, tsMs = Date.now()) {
      this.ensureDailyBucket(tsMs);
      const order = this.state.activeOrders.splice(activeIndex, 1)[0];
      const remPnl = round2(totalNetPnl - (order.partialRealizedPnl || 0));
      const finalTotalPnl = round2(totalNetPnl);

      this.state.balance = round2(this.state.balance + remPnl);
      this.state.dailyPnl = round2(this.state.dailyPnl + remPnl);
      if (finalTotalPnl >= 0) {
        this.state.dailyProfit = round2((this.state.dailyProfit || 0) + Math.max(0, remPnl));
        this.state.consecutiveWins = (this.state.consecutiveWins || 0) + 1;
        this.state.consecutiveLosses = 0;
        this.state.safetyModeActive = false;
      } else {
        this.state.dailyLoss = round2((this.state.dailyLoss || 0) + Math.abs(finalTotalPnl));
        this.state.consecutiveLosses = (this.state.consecutiveLosses || 0) + 1;
        this.state.consecutiveWins = 0;
      }

      if (this.state.balance > (this.state.peakBalance || CONFIG.INITIAL_BALANCE)) {
        this.state.peakBalance = this.state.balance;
      }

      if (closeReason === 'SL' && finalTotalPnl < 0) {
        const isMultiSl = this.state.consecutiveLosses >= (CONFIG.CONSEC_SL_SAFETY || 2);
        this.state.slCooldownUntil = tsMs + (isMultiSl ? (CONFIG.SL2_COOLDOWN_MS || 120 * 60 * 1000) : (CONFIG.SL_COOLDOWN_MS || 15 * 60 * 1000));
        if (isMultiSl) this.state.safetyModeActive = true;
        const haltThreshold = CONFIG.CONSEC_SL_HALT || 2;
        if (this.state.settings.haltOn3Sl && this.state.consecutiveLosses >= haltThreshold) {
          this.state.dailyHalted = true;
          this.state.dailyHaltedReason = `${haltThreshold} ta ketma-ket SL: kun yakunigacha savdo to‘xtatildi`;
        }
      }
      const dailyLimitPct = Math.min(2.0, this.state.settings.dailyLossLimitPct || CONFIG.DAILY_LOSS_LIMIT_PCT);
      if (this.state.dailyPnl <= -((this.state.dailyStartBalance || this.state.balance) * (dailyLimitPct / 100))) {
        this.state.dailyHalted = true;
        this.state.dailyHaltedReason = `Kunlik ${dailyLimitPct}% zarar limiti to‘ldi`;
      }

      const closedTrade = {
        id: order.id,
        instrument: 'BTCUSDT',
        setupType: order.setupType || 'MTF_SNIPER',
        signalId: order.signalId,
        side: order.side,
        orderType: order.orderType,
        tier: order.tier,
        sizeOz: order.sizeOz,
        fillPrice: order.fillPrice,
        exitPrice: round2(exitPrice),
        tp1Price: order.tp1Price,
        tp2Price: order.tp2Price,
        tp3Price: order.tp3Price,
        tpPrice: order.tpPrice,
        slPrice: order.initialSlPrice || order.slPrice,
        rr: order.rr,
        tp1Hit: order.tp1Hit,
        tp2Hit: order.tp2Hit,
        mfeR: round2(order.mfeR || 0),
        maeR: round2(order.maeR || 0),
        pnl: finalTotalPnl,
        closeReason,
        reason: order.reason,
        confidence: order.confidence,
        contextSnapshot: order.contextSnapshot,
        clusterSnapshot: order.clusterSnapshot,
        fibSnapshot: order.fibSnapshot,
        openedAt: order.activatedAt || order.createdAt,
        closedAt: tsMs
      };

      this.state.history.unshift(closedTrade);
      if (this.state.history.length > 300) this.state.history = this.state.history.slice(0, 300);
      this.logExecution('CLOSED', `${order.orderType} ${closeReason} @ ${closedTrade.exitPrice} (${finalTotalPnl >= 0 ? '+' : ''}$${finalTotalPnl})`, { orderId: order.id });
      if (this.onLifecycle) this.onLifecycle(closeReason, closedTrade, exitPrice, finalTotalPnl);
    }

    onLivePrice(market, tsMs = Date.now()) {
      if (!market || !Number.isFinite(market.price)) return false;
      this.ensureDailyBucket(tsMs);
      const buyTriggerPrice = Number.isFinite(market.ask) ? market.ask : market.price;
      const sellTriggerPrice = Number.isFinite(market.bid) ? market.bid : market.price;
      const instCfg = CONFIG.INSTRUMENTS.BTCUSDT;
      let changed = false;

      for (let i = this.state.activeOrders.length - 1; i >= 0; i--) {
        const pos = this.state.activeOrders[i];
        const markPrice = pos.side === 'BUY' ? sellTriggerPrice : buyTriggerPrice;
        const remBtc = pos.remainingOz !== undefined ? pos.remainingOz : pos.sizeOz;
        const rawUnreal = pos.side === 'BUY' ? (markPrice - pos.fillPrice) * remBtc : (pos.fillPrice - markPrice) * remBtc;
        pos.unrealizedPnl = round2(rawUnreal);
        const initRisk = Math.max(10, pos.initialRisk || Math.abs(pos.fillPrice - (pos.initialSlPrice || pos.slPrice)));
        const curR = pos.side === 'BUY' ? (markPrice - pos.fillPrice) / initRisk : (pos.fillPrice - markPrice) / initRisk;
        pos.mfeR = Math.max(pos.mfeR || 0, curR);
        pos.maeR = Math.max(pos.maeR || 0, -curR);
        const beEnabled = this.state.settings.beEnabled !== undefined ? this.state.settings.beEnabled : CONFIG.BE_ENABLED;
        const baseBeTrigR = this.state.settings.beTriggerR || CONFIG.BE_TRIGGER_R || 0.78;
        const beTrigR = Math.max(baseBeTrigR, pos.adaptiveBeTriggerR || baseBeTrigR);
        const beLockR = this.state.settings.beLockR !== undefined ? this.state.settings.beLockR : (CONFIG.BE_LOCK_R || 0.25);
        const tpTarget = pos.tpPrice;
        const holdMs = Math.max(0, tsMs - (pos.activatedAt || pos.createdAt || tsMs));

        if (pos.side === 'BUY') {
          if (markPrice <= pos.slPrice) {
            const reason = pos.beMoved ? 'BE' : 'SL';
            const res = ExecutionHelpers.computeExitPriceAndCosts({
              side: 'BUY', orderType: pos.orderType, fillPrice: pos.fillPrice, targetExitPrice: pos.slPrice,
              sizeBtc: remBtc, holdMs, closeReason: reason, instCfg
            });
            this.finalizeOrderClose(i, res.exitPrice, res.pnl, reason, tsMs);
            changed = true; continue;
          }
          if (markPrice >= tpTarget) {
            const res = ExecutionHelpers.computeExitPriceAndCosts({
              side: 'BUY', orderType: pos.orderType, fillPrice: pos.fillPrice, targetExitPrice: tpTarget,
              sizeBtc: remBtc, holdMs, closeReason: 'TP', instCfg
            });
            this.finalizeOrderClose(i, res.exitPrice, res.pnl, 'TP', tsMs);
            changed = true; continue;
          }
          if (beEnabled && !pos.beMoved && markPrice >= pos.fillPrice + pos.initialRisk * beTrigR) {
            pos.slPrice = round2(pos.fillPrice + pos.initialRisk * beLockR);
            pos.beMoved = true;
            this.logExecution('BE_LOCKED', `${pos.orderType} Smart BE (${beTrigR}R) -> SL ${pos.slPrice}`, { orderId: pos.id });
            if (this.onLifecycle) this.onLifecycle('BE_LOCKED', pos);
            changed = true;
          }
        } else {
          if (markPrice >= pos.slPrice) {
            const reason = pos.beMoved ? 'BE' : 'SL';
            const res = ExecutionHelpers.computeExitPriceAndCosts({
              side: 'SELL', orderType: pos.orderType, fillPrice: pos.fillPrice, targetExitPrice: pos.slPrice,
              sizeBtc: remBtc, holdMs, closeReason: reason, instCfg
            });
            this.finalizeOrderClose(i, res.exitPrice, res.pnl, reason, tsMs);
            changed = true; continue;
          }
          if (markPrice <= tpTarget) {
            const res = ExecutionHelpers.computeExitPriceAndCosts({
              side: 'SELL', orderType: pos.orderType, fillPrice: pos.fillPrice, targetExitPrice: tpTarget,
              sizeBtc: remBtc, holdMs, closeReason: 'TP', instCfg
            });
            this.finalizeOrderClose(i, res.exitPrice, res.pnl, 'TP', tsMs);
            changed = true; continue;
          }
          if (beEnabled && !pos.beMoved && markPrice <= pos.fillPrice - pos.initialRisk * beTrigR) {
            pos.slPrice = round2(pos.fillPrice - pos.initialRisk * beLockR);
            pos.beMoved = true;
            this.logExecution('BE_LOCKED', `${pos.orderType} Smart BE (${beTrigR}R) -> SL ${pos.slPrice}`, { orderId: pos.id });
            if (this.onLifecycle) this.onLifecycle('BE_LOCKED', pos);
            changed = true;
          }
        }
      }

      const expMs = instCfg.limitExpiryMs || 40 * 60 * 1000;
      for (let i = this.state.pendingOrders.length - 1; i >= 0; i--) {
        const ord = this.state.pendingOrders[i];
        if (tsMs - ord.createdAt > expMs) {
          this.state.pendingOrders.splice(i, 1);
          this.logExecution('EXPIRED', `${ord.orderType} muddati tugadi (40 daq)`, { orderId: ord.id });
          changed = true;
          continue;
        }
        const ot = ord.orderType || '';
        let triggered = false;
        if (ot === 'BUY STOP') triggered = buyTriggerPrice >= ord.entryPrice;
        else if (ot === 'SELL STOP') triggered = sellTriggerPrice <= ord.entryPrice;
        else if (ord.side === 'BUY') triggered = buyTriggerPrice <= ord.entryPrice;
        else if (ord.side === 'SELL') triggered = sellTriggerPrice >= ord.entryPrice;

        if (triggered) {
          this.state.pendingOrders.splice(i, 1);
          ord.status = 'ACTIVE';
          ord.activatedAt = tsMs;
          ord.fillPrice = ExecutionHelpers.computeEntryFillPrice(ord.orderType, ord.side, ord.entryPrice, ord.spread || 0, instCfg);
          ord.unrealizedPnl = 0;
          this.state.activeOrders.unshift(ord);
          this.state.dailyTradeCount += 1;
          const effRiskUsed = (CONFIG.WEEKEND_BLOCK_TRADING === false && isWeekendUtc(tsMs))
            ? this.state.riskPct * (CONFIG.WEEKEND_RISK_MULT || 0.5)
            : this.state.riskPct;
          this.state.dailyRiskUsedPct = round2(this.state.dailyRiskUsedPct + effRiskUsed);
          this.logExecution('ACTIVATED', `${ord.orderType} faollashdi @ ${ord.fillPrice}`, { orderId: ord.id });
          if (this.onLifecycle) this.onLifecycle('ACTIVATED', ord);
          changed = true;
        }
      }

      if (changed) {
        this.saveState();
        if (this.onChange) this.onChange(this.state);
      }
      return changed;
    }

    getPropFirmStats() {
      this.ensureDailyBucket();
      const history = this.state.history || [];
      const unrealized = this.state.activeOrders.reduce((acc, o) => acc + (o.unrealizedPnl || 0), 0);
      const equity = round2(this.state.balance + unrealized);
      const totalProfit = round2(equity - CONFIG.INITIAL_BALANCE);
      const totalTrades = history.length;
      const wins = history.filter((h) => h.pnl > 0);
      const losses = history.filter((h) => h.pnl < 0);
      const winRate = totalTrades > 0 ? round2((wins.length / totalTrades) * 100) : 0;
      const grossProfit = wins.reduce((s, t) => s + t.pnl, 0);
      const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
      const profitFactor = grossLoss > 0 ? round2(grossProfit / grossLoss) : grossProfit > 0 ? Infinity : 0;
      const avgRR = totalTrades > 0 ? round2(history.reduce((s, t) => s + (t.rr || 2), 0) / totalTrades) : 0;

      const chrono = history.slice().reverse();
      let eq = CONFIG.INITIAL_BALANCE;
      let peak = CONFIG.INITIAL_BALANCE;
      let maxDrawdownPct = 0;
      for (const t of chrono) {
        eq += t.pnl;
        if (eq > peak) peak = eq;
        const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
        if (dd > maxDrawdownPct) maxDrawdownPct = dd;
      }
      const curDd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
      if (curDd > maxDrawdownPct) maxDrawdownPct = curDd;

      const limitPct = Math.min(2.0, this.state.settings.dailyLossLimitPct || CONFIG.DAILY_LOSS_LIMIT_PCT);
      const dailyLimitUsd = round2((this.state.dailyStartBalance || this.state.balance) * (limitPct / 100));
      const remainingDailyLossUsd = round2(Math.max(0, dailyLimitUsd + Math.min(0, this.state.dailyPnl)));
      const remainingDailyRiskPct = round2(Math.max(0, limitPct - Math.max(0, -this.state.dailyPnl / Math.max(1, this.state.dailyStartBalance) * 100)));
      const maxDailyTrades = Math.min(8, this.state.settings.maxDailyTrades || CONFIG.MAX_DAILY_TRADES || 6);
      const todayTrades = this.state.dailyTradeCount || 0;

      return {
        balance: this.state.balance,
        equity,
        unrealized: round2(unrealized),
        dailyProfit: round2(Math.max(0, this.state.dailyPnl)),
        dailyLoss: round2(Math.max(0, -this.state.dailyPnl)),
        dailyPnl: this.state.dailyPnl,
        totalProfit,
        totalPnl: totalProfit,
        winRate,
        totalTrades,
        totalClosed: totalTrades,
        wins: wins.length,
        winningTrades: wins.length,
        losingTrades: losses.length,
        profitFactor,
        avgRR,
        maxDrawdownPct: round2(maxDrawdownPct),
        consecutiveWins: this.state.consecutiveWins || 0,
        consecutiveLosses: this.state.consecutiveLosses || 0,
        riskUsedPct: round2(this.state.dailyRiskUsedPct || 0),
        remainingDailyRiskPct,
        remainingDailyLossUsd,
        dailyLimitUsd,
        dailyLimitPct: limitPct,
        todayTrades,
        maxDailyTrades,
        remainingTrades: Math.max(0, maxDailyTrades - todayTrades),
        openCount: this.getOpenCount(),
        maxOpen: this.state.settings.maxOpenTrades || CONFIG.MAX_OPEN_TRADES,
        dailyLimitReached: this.isDailyLimitReached(),
        safetyModeActive: Boolean(this.state.safetyModeActive),
        dailyHalted: Boolean(this.state.dailyHalted),
        dailyHaltedReason: this.state.dailyHaltedReason || '',
        slCooldownRemainingSec: Math.max(0, Math.ceil((this.state.slCooldownUntil - Date.now()) / 1000)),
        isWeekend: isWeekendUtc()
      };
    }

    getInstrumentStats() {
      const list = (this.state.history || []);
      const wins = list.filter((h) => h.pnl > 0);
      const pnl = round2(list.reduce((s, h) => s + (h.pnl || 0), 0));
      return {
        instrument: 'BTCUSDT',
        trades: list.length,
        wins: wins.length,
        winRate: list.length > 0 ? round2((wins.length / list.length) * 100) : 0,
        pnl
      };
    }

    getSummary() {
      return this.getPropFirmStats();
    }
  }

  XauApp.ExecutionHelpers = ExecutionHelpers;
  XauApp.VirtualTradingEngine = VirtualTradingEngine;
  VirtualTradingEngine.ExecutionHelpers = ExecutionHelpers;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = VirtualTradingEngine;
  }
})(typeof window !== 'undefined' ? window : globalThis);
