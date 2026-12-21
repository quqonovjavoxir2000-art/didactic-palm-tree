'use strict';

// Binance Futures Perpetual + Gate Fallback + Macro/Crypto News + Live Fundamental Adapter (100% BTCUSDT)

async function fetchJsonSafe(url, opts = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    clearTimeout(id);
    if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
    return await res.json();
  } catch (err) {
    clearTimeout(id);
    throw err;
  }
}

async function fetchTextSafe(url, timeoutMs = 7000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: controller.signal });
    clearTimeout(id);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (err) {
    clearTimeout(id);
    throw err;
  }
}

async function fetchBinanceCandles(interval = '5m', limit = 1000) {
  const ivMap = { '5': '5m', '5m': '5m', '15': '15m', '15m': '15m', '60': '1h', '1h': '1h', '240': '4h', '4h': '4h' };
  const bIv = ivMap[String(interval)] || '5m';
  let rem = Math.min(55000, Math.max(10, Number(limit) || 1000));
  let endTime = null;
  const chunks = [];

  while (rem > 0) {
    const batch = Math.min(1000, rem);
    let qs = `symbol=BTCUSDT&interval=${bIv}&limit=${batch}`;
    if (endTime) qs += `&endTime=${endTime}`;
    let rows;
    try {
      rows = await fetchJsonSafe(`https://fapi.binance.com/fapi/v1/klines?${qs}`, {}, 4000);
    } catch (_) {
      rows = await fetchJsonSafe(`https://data-api.binance.vision/api/v3/klines?${qs}`, {}, 8000);
    }
    if (!Array.isArray(rows) || !rows.length) break;
    chunks.push(rows);
    rem -= rows.length;
    endTime = Number(rows[0][0]) - 1;
    if (rows.length < batch) break;
  }

  const out = [];
  for (let c = chunks.length - 1; c >= 0; c--) {
    for (const k of chunks[c]) {
      const time = Math.floor(Number(k[0]) / 1000);
      const open = parseFloat(k[1]);
      const high = parseFloat(k[2]);
      const low = parseFloat(k[3]);
      const close = parseFloat(k[4]);
      const volume = parseFloat(k[5]);
      const buyVolume = parseFloat(k[9]);
      const sellVolume = Math.max(0, volume - buyVolume);
      const delta = buyVolume - sellVolume;
      const deltaPct = volume > 0 ? (delta / volume) * 100 : 0;
      out.push({
        time, t: time, o: open, h: high, l: low, c: close, v: volume,
        open, high, low, close, volume, buyVolume, sellVolume,
        delta, deltaPct: Number(deltaPct.toFixed(2)), isTickExact: true
      });
    }
  }
  return out;
}

async function fetchBtcQuote() {
  let bt, t24;
  try {
    [bt, t24] = await Promise.all([
      fetchJsonSafe('https://fapi.binance.com/fapi/v1/ticker/bookTicker?symbol=BTCUSDT', {}, 3500),
      fetchJsonSafe('https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=BTCUSDT', {}, 3500)
    ]);
  } catch (_) {
    [bt, t24] = await Promise.all([
      fetchJsonSafe('https://data-api.binance.vision/api/v3/ticker/bookTicker?symbol=BTCUSDT', {}, 6000),
      fetchJsonSafe('https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT', {}, 6000)
    ]);
  }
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

async function fetchFuturesMetrics() {
  const res = {
    symbol: 'BTCUSDT', source: 'BinanceFutures', available: false,
    fundingRate: 0, fundingRatePct: 0, openInterest: 0, oiChangePct: 0,
    longAccountPct: 50, shortAccountPct: 50, longShortRatio: 1, ts: Date.now()
  };

  try {
    const [prem, oi, oiHist, ls] = await Promise.allSettled([
      fetchJsonSafe('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT', {}, 4000),
      fetchJsonSafe('https://fapi.binance.com/fapi/v1/openInterest?symbol=BTCUSDT', {}, 4000),
      fetchJsonSafe('https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=5m&limit=12', {}, 4000),
      fetchJsonSafe('https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=5m&limit=3', {}, 4000)
    ]);
    if (prem.status === 'fulfilled') {
      res.fundingRate = parseFloat(prem.value.lastFundingRate || 0);
      res.fundingRatePct = Number((res.fundingRate * 100).toFixed(4));
      res.available = true;
    }
    if (oi.status === 'fulfilled') {
      res.openInterest = Number(parseFloat(oi.value.openInterest || 0).toFixed(2));
      res.available = true;
    }
    if (oiHist.status === 'fulfilled' && Array.isArray(oiHist.value) && oiHist.value.length >= 2) {
      const p0 = parseFloat(oiHist.value[0].sumOpenInterest || 0);
      const p1 = parseFloat(oiHist.value[oiHist.value.length - 1].sumOpenInterest || 0);
      if (p0 > 0) res.oiChangePct = Number((((p1 - p0) / p0) * 100).toFixed(3));
    }
    if (ls.status === 'fulfilled' && Array.isArray(ls.value) && ls.value.length) {
      const last = ls.value[ls.value.length - 1];
      res.longAccountPct = Number((parseFloat(last.longAccount || 0.5) * 100).toFixed(2));
      res.shortAccountPct = Number((parseFloat(last.shortAccount || 0.5) * 100).toFixed(2));
      res.longShortRatio = Number(parseFloat(last.longShortRatio || 1).toFixed(3));
      res.available = true;
    }
  } catch (_) {}

  if (!res.available) {
    try {
      const g = await fetchJsonSafe('https://api.gateio.ws/api/v4/futures/usdt/contracts/BTC_USDT', { headers: { 'User-Agent': 'Mozilla/5.0' } }, 5000);
      if (g) {
        res.source = 'GatePerpFallback';
        res.fundingRate = parseFloat(g.funding_rate || 0);
        res.fundingRatePct = Number((res.fundingRate * 100).toFixed(4));
        const qm = parseFloat(g.quanto_multiplier || 0.0001) || 0.0001;
        res.openInterest = Number((parseFloat(g.position_size || 0) * qm).toFixed(2));
        res.available = true;
      }
      try {
        const gs = await fetchJsonSafe('https://api.gateio.ws/api/v4/futures/usdt/contract_stats?contract=BTC_USDT&interval=5m&limit=6', { headers: { 'User-Agent': 'Mozilla/5.0' } }, 5000);
        if (Array.isArray(gs) && gs.length >= 2) {
          const prevOi = parseFloat(gs[0].open_interest || 0);
          const curOi = parseFloat(gs[gs.length - 1].open_interest || 0);
          if (prevOi > 0) res.oiChangePct = Number((((curOi - prevOi) / prevOi) * 100).toFixed(3));
          const lsr = parseFloat(gs[gs.length - 1].lsr_account || 0);
          if (lsr > 0) {
            res.longShortRatio = Number(lsr.toFixed(3));
            const lr = lsr / (1 + lsr);
            res.longAccountPct = Number((lr * 100).toFixed(2));
            res.shortAccountPct = Number(((1 - lr) * 100).toFixed(2));
          }
        }
      } catch (_) {}
    } catch (_) {}
  }

  return res;
}

async function fetchMacroNews() {
  const nowMs = Date.now();
  const events = [];
  let source = 'ForexFactory';
  try {
    const ff = await fetchJsonSafe('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {}, 7000);
    for (const ev of (ff || [])) {
      if (ev.country === 'USD' && ev.impact === 'High') {
        const timeMs = Date.parse(ev.date);
        if (Number.isFinite(timeMs)) {
          events.push({ title: String(ev.title || ''), country: 'USD', impact: 'HIGH', timeMs, forecast: String(ev.forecast || ''), previous: String(ev.previous || '') });
        }
      }
    }
  } catch (_) {
    source = 'ScheduleFallback';
  }
  events.sort((a, b) => a.timeMs - b.timeMs);
  let macroGuardActive = false;
  let activeTitle = '';
  let nextEvent = null;
  for (const e of events) {
    const diffMin = (e.timeMs - nowMs) / 60000;
    if (diffMin >= -20 && diffMin <= 20) {
      macroGuardActive = true;
      activeTitle = e.title;
    }
    if (!nextEvent && diffMin >= -20) nextEvent = e;
  }
  return {
    source,
    macroGuardActive,
    guardReason: macroGuardActive ? `WAIT (Yangilik kutilmoqda - Yuqori Volatillik: ${activeTitle})` : '',
    nextEvent,
    upcoming: events.filter((e) => e.timeMs - nowMs >= -1200000).slice(0, 6),
    ts: nowMs
  };
}

async function fetchCryptoNews() {
  const nowMs = Date.now();
  const items = [];
  let source = 'RSS';
  const cpKey = (process.env.CRYPTOPANIC_API_KEY || '').trim();
  if (cpKey) {
    try {
      const cp = await fetchJsonSafe(`https://cryptopanic.com/api/v1/posts/?auth_token=${encodeURIComponent(cpKey)}&currencies=BTC&kind=news&public=true`, {}, 6000);
      if (cp && Array.isArray(cp.results)) {
        source = 'CryptoPanic';
        for (const r of cp.results.slice(0, 10)) {
          items.push({ title: String(r.title || ''), domain: String(r.domain || ''), votesPos: Number(r.votes && r.votes.positive) || 0, votesNeg: Number(r.votes && r.votes.negative) || 0 });
        }
      }
    } catch (_) {}
  }
  if (!items.length) {
    for (const rssUrl of ['https://cointelegraph.com/rss/tag/bitcoin', 'https://www.coindesk.com/arc/outboundfeeds/rss/']) {
      if (items.length >= 8) break;
      try {
        const xml = await fetchTextSafe(rssUrl, 5000);
        const matches = [...xml.matchAll(/<item[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/gi)].slice(0, 8);
        for (const m of matches) {
          const title = String(m[1] || '').replace(/<[^>]+>/g, '').trim();
          if (title) items.push({ title, domain: new URL(rssUrl).hostname, votesPos: 0, votesNeg: 0 });
        }
      } catch (_) {}
    }
  }

  const bullWords = ['etf', 'inflow', 'approval', 'approved', 'bullish', 'surge', 'rally', 'soars', 'breakout', 'adopt', 'institutional', 'blackrock', 'fidelity', 'microstrategy', 'reserve', 'rate cut', 'dovish', 'accumulation', 'ath', 'rebound'];
  const bearWords = ['hack', 'hacked', 'exploit', 'sec lawsuit', 'ban', 'banned', 'crash', 'liquidation', 'plunge', 'dump', 'bearish', 'fraud', 'bankrupt', 'insolvent', 'rate hike', 'hawkish', 'selloff', 'outflow', 'war', 'tariff'];
  let sum = 0;
  for (const it of items) {
    const txt = (it.title + ' ' + it.domain).toLowerCase();
    let b = 0; let s = 0;
    for (const w of bullWords) if (txt.includes(w)) b++;
    for (const w of bearWords) if (txt.includes(w)) s++;
    if (it.votesPos > it.votesNeg) b++; else if (it.votesNeg > it.votesPos) s++;
    sum += (b - s) * 1.5;
  }
  const sentimentScore = Math.max(-10, Math.min(10, Math.round(sum)));
  const label = sentimentScore >= 2 ? 'Bullish' : sentimentScore <= -2 ? 'Bearish' : 'Neutral';
  const summaryUz = sentimentScore >= 2
    ? `Kripto yangiliklar oqimi ijobiy (+${sentimentScore})`
    : sentimentScore <= -2
      ? `Kripto yangiliklar xavotirli (${sentimentScore})`
      : `Kripto yangiliklar neytral (${sentimentScore})`;

  return { source, analyzer: 'LexiconFallback', sentimentScore, label, summaryUz, headlines: items.slice(0, 6), ts: nowMs };
}

async function fetchFundamentalData() {
  const nowMs = Date.now();
  let fngValue = null; let fngPrevValue = null; let fngClass = 'Neutral';
  let btcDominancePct = null; let marketCapUsd = null; let marketCapChange24hPct = null; let volume24hUsd = null;
  const sources = [];

  try {
    const fng = await fetchJsonSafe('https://api.alternative.me/fng/?limit=2', { headers: { 'User-Agent': 'Mozilla/5.0' } }, 5000);
    if (fng && Array.isArray(fng.data) && fng.data.length) {
      fngValue = parseInt(fng.data[0].value, 10);
      fngClass = String(fng.data[0].value_classification || 'Neutral');
      if (fng.data.length >= 2) fngPrevValue = parseInt(fng.data[1].value, 10);
      sources.push('AlternativeMe_FnG');
    }
  } catch (_) {}

  try {
    const cp = await fetchJsonSafe('https://api.coinpaprika.com/v1/global', { headers: { 'User-Agent': 'Mozilla/5.0' } }, 5000);
    if (cp && cp.market_cap_usd) {
      btcDominancePct = Number(parseFloat(cp.bitcoin_dominance_percentage || 0).toFixed(2));
      marketCapUsd = Number(cp.market_cap_usd);
      marketCapChange24hPct = Number(parseFloat(cp.market_cap_change_24h || 0).toFixed(2));
      volume24hUsd = Number(cp.volume_24h_usd || 0);
      sources.push('CoinPaprika');
    }
  } catch (_) {}

  if (btcDominancePct === null) {
    try {
      const cg = await fetchJsonSafe('https://api.coingecko.com/api/v3/global', { headers: { 'User-Agent': 'Mozilla/5.0' } }, 5000);
      if (cg && cg.data) {
        if (cg.data.market_cap_percentage && cg.data.market_cap_percentage.btc) btcDominancePct = Number(parseFloat(cg.data.market_cap_percentage.btc).toFixed(2));
        if (cg.data.total_market_cap && cg.data.total_market_cap.usd) marketCapUsd = Number(cg.data.total_market_cap.usd);
        if (cg.data.market_cap_change_percentage_24h_usd !== undefined) marketCapChange24hPct = Number(parseFloat(cg.data.market_cap_change_percentage_24h_usd).toFixed(2));
        sources.push('CoinGecko');
      }
    } catch (_) {}
  }

  let score = 0; const notes = [];
  if (fngValue !== null) {
    if (fngValue <= 22) { score += 2; notes.push(`Extreme Fear (${fngValue})`); }
    else if (fngValue <= 40) { score += 1; notes.push(`Fear (${fngValue})`); }
    else if (fngValue >= 78) { score -= 2; notes.push(`Extreme Greed (${fngValue})`); }
    else if (fngValue >= 62) { score += 1; notes.push(`Greed (${fngValue})`); }
    else notes.push(`F&G (${fngValue})`);
  }
  if (marketCapChange24hPct !== null) {
    if (marketCapChange24hPct >= 2.0) { score += 3; notes.push(`MCap +${marketCapChange24hPct}%`); }
    else if (marketCapChange24hPct >= 0.5) { score += 1; notes.push(`MCap +${marketCapChange24hPct}%`); }
    else if (marketCapChange24hPct <= -2.5) { score -= 3; notes.push(`MCap ${marketCapChange24hPct}%`); }
    else if (marketCapChange24hPct <= -0.5) { score -= 1; notes.push(`MCap ${marketCapChange24hPct}%`); }
  }
  if (btcDominancePct !== null) {
    if (btcDominancePct >= 54) score += 1;
    notes.push(`BTC.D ${btcDominancePct}%`);
  }
  const fundamentalScore = Math.max(-10, Math.min(10, score));
  const bias = fundamentalScore >= 2 ? 'BULLISH' : fundamentalScore <= -2 ? 'BEARISH' : 'NEUTRAL';
  const shortSummary = (fngValue !== null || btcDominancePct !== null)
    ? `F&G: ${fngValue ?? '--'} (${fngClass}) • BTC.D: ${btcDominancePct ?? '--'}% • MCap: ${marketCapChange24hPct ?? '--'}%`
    : 'Fundamental kutilyapti';
  return {
    available: sources.length > 0, sources, fngValue, fngPrevValue, fngClass, btcDominancePct,
    marketCapUsd, marketCapChange24hPct, volume24hUsd, fundamentalScore, bias, shortSummary,
    summaryUz: notes.length ? `Fundamental (${bias}): ${notes.join(' • ')}` : 'Fundamental neytral.', ts: nowMs
  };
}

module.exports = {
  fetchBinanceCandles,
  fetchBtcQuote,
  fetchFuturesMetrics,
  fetchMacroNews,
  fetchCryptoNews,
  fetchFundamentalData
};
