(function (global) {
  'use strict';

  const XauApp = (global.XauApp = global.XauApp || {});

  const BTCUSDT_CFG = {
    id: 'BTCUSDT',
    symbol: 'BINANCE:BTCUSDT',
    display: 'BTC/USDT',
    type: 'FUTURES_PERP',
    unit: 'BTC',
    pricePrecision: 2,
    qtyPrecision: 3,
    sessionMode: '24_7',
    spreadDefault: 0.1,
    spreadPct: 0.00002,
    maxSpreadPct: 0.0015,
    makerFeePct: 0.0002,   // 0.02% Binance Futures Maker (LIMIT)
    takerFeePct: 0.0005,   // 0.05% Binance Futures Taker (MARKET / STOP)
    commissionPct: 0.0005,
    slippagePct: 0.00015,
    fundingDailyPct: 0.0003,
    slAtrMult: 2.2,
    minSlAtrMult: 1.9,
    maxSlAtrMult: 4.0,
    minSlAbs: 180,
    minSlPct: 0.0065,
    maxSlPct: 0.018,
    beTriggerR: 0.78,
    beLockR: 0.25,
    trailingAtrMult: 1.4,
    minRvol: 0.72,
    minDelta: 12,
    minAdx: 19,
    minAdx15: 19,
    minAdx1h: 20,
    minAtrPct: 0.0005,
    minAtr1hPct: 0.42,
    limitOffsetAtrMult: 0.55,
    cooldownBars: 1,
    slCooldownBars: 3,
    limitExpiryBars: 8,
    limitExpiryMs: 40 * 60 * 1000
  };

  XauApp.CONFIG = {
    SYMBOL: 'BINANCE:BTCUSDT',
    DISPLAY_SYMBOL: 'BTC/USDT PERP',
    DEFAULT_INSTRUMENT: 'BTCUSDT',
    INSTRUMENTS: {
      BTCUSDT: BTCUSDT_CFG
    },
    TIMEFRAMES: ['5m', '15m', '1h', '4h'],
    DEFAULT_TIMEFRAME: '5m',
    HISTORICAL_LIMIT: 1000,

    // API Endpoints (100% BTC/USDT Binance Futures + Live Macro/Crypto News)
    CANDLES_API: '/api/btc/candles',
    QUOTE_API: '/api/btc/quote',
    FUTURES_METRICS_API: '/api/btc/futures-metrics',
    MACRO_NEWS_API: '/api/news/macro',
    CRYPTO_NEWS_API: '/api/news/crypto',
    FUNDAMENTAL_API: '/api/news/fundamental',
    BINANCE_FAPI_REST: 'https://fapi.binance.com',
    BINANCE_VISION_REST: 'https://data-api.binance.vision',
    BINANCE_FAPI_WS: 'wss://fstream.binance.com',

    // Indicator parameters
    EMA_MICRO: 20,
    EMA_FAST: 50,
    EMA_SLOW: 200,
    RSI_PERIOD: 14,
    RSI_OVERBOUGHT: 72,
    RSI_OVERSOLD: 28,
    STOCH_RSI_PERIOD: 14,
    ADX_PERIOD: 14,
    ATR_PERIOD: 14,
    MIN_ADX_TREND: 19,
    SUPERTREND_PERIOD: 10,
    SUPERTREND_MULT_HTF: 2.8,
    SUPERTREND_MULT_LTF: 2.6,

    // SMC & S/R parameters
    SWING_LOOKBACK: 3,
    SWING_LOOKBACK_HTF: 4,
    OB_MAX_ACTIVE: 8,
    FVG_MAX_ACTIVE: 8,
    SR_MAX_LEVELS: 6,

    // Fibonacci & OTE parameters
    FIB_LEVELS: [0.0, 0.236, 0.382, 0.5, 0.618, 0.65, 0.705, 0.786, 1.0, 1.272, 1.618],
    OTE_MIN: 0.382,
    OTE_PRIMARY_MIN: 0.618,
    OTE_PRIMARY_MAX: 0.705,
    OTE_MAX: 0.786,

    // Signal Scoring (0-100): 85-100 STRONG, 70-84 QUALITY, 0-69 NO TRADE
    MIN_SIGNAL_SCORE: 70,
    STRONG_SIGNAL_SCORE: 85,
    SCORE_WEIGHTS: {
      trend4h: 11,
      trend1h: 9,
      setup15m: 9,
      entry5m: 9,
      fib: 7,
      ote: 6,
      ob: 6,
      fvg: 5,
      chochBos: 6,
      cluster: 10,
      deltaRvol: 5,
      rsi: 4,
      futuresMetrics: 5,
      newsSentiment: 4,
      fundamental: 4
    },

    // Baseline validated thresholds (C2 Prop Quant + Supertrend tuned)
    MIN_RVOL_MANDATORY: 0.72,
    MIN_DELTA_MANDATORY: 12,
    MIN_ADX_15M: 19,
    MIN_ADX_1H: 20,
    MIN_ATR_1H_PCT: 0.42,
    WEEKEND_BLOCK_TRADING: true,
    WEEKEND_RISK_MULT: 0.5,
    BUY_LIMIT_MIN_SCORE: 80,

    // Funding & Sentiment thresholds
    FUNDING_EXTREME_HIGH: 0.0003,  // +0.03%
    FUNDING_EXTREME_LOW: -0.0003,  // -0.03%
    LS_CROWD_EXTREME: 0.65,        // >65% Long or Short account ratio
    MACRO_BLOCK_WINDOW_MIN: 20,    // +/- 20 daqiqa HIGH impact news himoyasi

    // Order Mode: AUTO | LIMIT_ONLY | MARKET_ONLY | ALL
    DEFAULT_ORDER_MODE: 'AUTO',

    // Prop Firm Risk Management
    BACKTEST_PARITY_MODE: true,
    SMC_WINDOW_BARS: 80,
    INITIAL_BALANCE: 10000.0,
    DEFAULT_RISK_PCT: 0.5,
    DAILY_LOSS_LIMIT_PCT: 2.0,
    MAX_DAILY_TRADES: 6,
    MAX_OPEN_TRADES: 5,
    MAX_PENDING_ORDERS: 1,
    MAX_UNPROTECTED_TRADES: 2,
    MAX_LEVERAGE: 20,
    MIN_RR: 2.0,
    MAX_RR: 5.5,
    SL_ATR_MULT: 2.2,
    SL_COOLDOWN_MS: 15 * 60 * 1000,
    SL2_COOLDOWN_MS: 120 * 60 * 1000,
    SL_COOLDOWN_BARS: 3,
    SL2_COOLDOWN_BARS: 24,
    ZONE_DEDUP_ATR_MULT: 0.9,
    CONSEC_SL_SAFETY: 2,
    CONSEC_SL_HALT: 2,
    SAFETY_MIN_SCORE: 80,
    SAFETY_RISK_MULT: 0.7,
    HALT_ON_3_SL: true,

    // Execution fee defaults (Binance Futures BTCUSDT)
    MAKER_FEE_PCT: 0.0002,
    TAKER_FEE_PCT: 0.0005,
    SLIPPAGE_PCT: 0.00015,

    // Single Take Profit (1:2+ R:R) + Smart Breakeven Management
    SINGLE_TP_MODE: true,
    PARTIAL_TP_PCTS: { tp1: 0, tp2: 100, tp3: 0 },
    BE_ON_TP1: false,
    BE_ENABLED: true,
    BE_TRIGGER_R: 0.78,
    BE_TRIGGER_SUPER_R: 0.96,
    BE_LOCK_R: 0.25,
    TRAILING_ENABLED: false,
    TRAILING_ATR_MULT: 1.4,

    // Persistence keys
    STORAGE_KEY: 'btcusdt_prop_sniper_v10',
    AI_SETTINGS_KEY: 'btcusdt_ai_settings_v6',
    STRATEGY_SETTINGS_KEY: 'btcusdt_strategy_cfg_v4'
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = XauApp;
  }
})(typeof window !== 'undefined' ? window : globalThis);
