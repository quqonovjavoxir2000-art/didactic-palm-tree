param([switch]$NoBrowser, [int]$Port = 8088)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

# Load .env variables if present
foreach ($envFile in @((Join-Path $Root ".env"), (Join-Path $Root "server\.env"))) {
  if (Test-Path $envFile) {
    Get-Content $envFile | ForEach-Object {
      $line = $_.Trim()
      if ($line -and -not $line.StartsWith('#') -and $line.Contains('=')) {
        $idx = $line.IndexOf('=')
        $k = $line.Substring(0, $idx).Trim()
        $v = $line.Substring($idx + 1).Trim()
        if ($k -and $v -and -not [Environment]::GetEnvironmentVariable($k)) {
          [Environment]::SetEnvironmentVariable($k, $v, "Process")
        }
      }
    }
  }
}

$Listener = [System.Net.HttpListener]::new()
$Listener.Prefixes.Add("http://localhost:$Port/")
$Listener.Start()

Write-Host "BTC/USDT Binance Futures AI Prop-Trading Terminal (Multi-Thread): http://localhost:$Port/" -ForegroundColor Green
Write-Host "To'xtatish uchun Ctrl+C bosing." -ForegroundColor Yellow

if (-not $NoBrowser) {
  Start-Process "http://localhost:$Port/"
}

$Shared = [hashtable]::Synchronized(@{
  Root = $Root
  MimeTypes = @{
    '.html' = 'text/html; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.js'   = 'application/javascript; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'
    '.webmanifest' = 'application/manifest+json; charset=utf-8'
    '.svg'  = 'image/svg+xml'
    '.png'  = 'image/png'
    '.ico'  = 'image/x-icon'
  }
  Cache = [System.Collections.Concurrent.ConcurrentDictionary[string, object]]::new()
  FapiDnsOk = $null
  FapiDnsTs = [int64]0
})

$RequestHandler = {
  param($Context, $Shared)
  $ErrorActionPreference = 'Stop'

  function Get-Cached([string]$key, [int]$ttlMs) {
    $entry = $null
    if ($Shared.Cache.TryGetValue($key, [ref]$entry)) {
      $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
      if (($now - $entry.ts) -lt $ttlMs) { return $entry.json }
    }
    return $null
  }

  function Set-Cached([string]$key, [string]$json) {
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $Shared.Cache[$key] = @{ ts = $now; json = $json }
  }

  function Test-FapiDns() {
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    if ($null -ne $Shared.FapiDnsOk -and ($now - $Shared.FapiDnsTs) -lt 300000) {
      return $Shared.FapiDnsOk
    }
    $ok = $false
    try {
      $ar = [System.Net.Dns]::BeginGetHostAddresses("fapi.binance.com", $null, $null)
      if ($ar.AsyncWaitHandle.WaitOne(1000)) {
        $ips = [System.Net.Dns]::EndGetHostAddresses($ar)
        $ok = ($ips -and $ips.Count -gt 0)
      }
    } catch { $ok = $false }
    $Shared.FapiDnsOk = $ok
    $Shared.FapiDnsTs = $now
    return $ok
  }

  function Get-QueryParam($query, $name, $default) {
    $m = [regex]::Match($query, "(?:\?|&)$name=([^&]+)")
    if ($m.Success) { return [Uri]::UnescapeDataString($m.Groups[1].Value) }
    return $default
  }

  function Fetch-BinanceCandles($interval, $limit) {
    $ivMap = @{ '5m'='5m'; '5'='5m'; '15m'='15m'; '15'='15m'; '1h'='1h'; '60'='1h'; '4h'='4h'; '240'='4h' }
    $bIv = if ($ivMap.ContainsKey($interval)) { $ivMap[$interval] } else { '5m' }
    $limInt = [Math]::Min(55000, [Math]::Max(10, [int]$limit))
    $cacheKey = "candles_${bIv}_${limInt}"
    $ttl = if ($limInt -le 20) { 3500 } elseif ($limInt -le 1200) { 10000 } else { 180000 }
    $cached = Get-Cached $cacheKey $ttl
    if ($cached) { return $cached }

    $rem = $limInt
    $endTime = $null
    $chunks = New-Object System.Collections.Generic.List[object]
    while ($rem -gt 0) {
      $batch = [Math]::Min(1000, $rem)
      $qs = "symbol=BTCUSDT&interval=$bIv&limit=$batch"
      if ($endTime) { $qs += "&endTime=$endTime" }
      $rows = $null
      if (Test-FapiDns) {
        try { $rows = Invoke-RestMethod -Uri "https://fapi.binance.com/fapi/v1/klines?$qs" -TimeoutSec 5 } catch {}
      }
      if (-not $rows) {
        $rows = Invoke-RestMethod -Uri "https://data-api.binance.vision/api/v3/klines?$qs" -TimeoutSec 8
      }
      if (-not $rows -or $rows.Count -eq 0) { break }
      $chunks.Add($rows)
      $rem -= $rows.Count
      $firstOpen = [int64]$rows[0][0]
      $endTime = $firstOpen - 1
      if ($rows.Count -lt $batch) { break }
    }

    $list = New-Object System.Collections.Generic.List[object]
    for ($cIdx = $chunks.Count - 1; $cIdx -ge 0; $cIdx--) {
      foreach ($k in $chunks[$cIdx]) {
        $v = [double]$k[5]
        $tbv = [double]$k[9]
        $sv = [Math]::Max(0.0, $v - $tbv)
        $delta = $tbv - $sv
        $dpct = if ($v -gt 0) { ($delta / $v) * 100.0 } else { 0.0 }
        $list.Add([pscustomobject]@{
          t = [int64]([int64]$k[0] / 1000)
          o = [double]$k[1]; h = [double]$k[2]; l = [double]$k[3]; c = [double]$k[4]; v = $v
          buyVolume = $tbv; sellVolume = $sv; delta = $delta; deltaPct = [Math]::Round($dpct, 2); isTickExact = $true
        })
      }
    }
    $json = ($list | ConvertTo-Json -Compress)
    Set-Cached $cacheKey $json
    return $json
  }

  function Fetch-BtcQuote() {
    $cached = Get-Cached "quote_btc" 1400
    if ($cached) { return $cached }
    $bt = $null; $t24 = $null
    if (Test-FapiDns) {
      try {
        $bt  = Invoke-RestMethod -Uri "https://fapi.binance.com/fapi/v1/ticker/bookTicker?symbol=BTCUSDT" -TimeoutSec 3
        $t24 = Invoke-RestMethod -Uri "https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=BTCUSDT" -TimeoutSec 3
      } catch { $bt = $null }
    }
    if (-not $bt -or -not $t24) {
      $bt  = Invoke-RestMethod -Uri "https://data-api.binance.vision/api/v3/ticker/bookTicker?symbol=BTCUSDT" -TimeoutSec 4
      $t24 = Invoke-RestMethod -Uri "https://data-api.binance.vision/api/v3/ticker/24hr?symbol=BTCUSDT" -TimeoutSec 4
    }
    $json = (@{
      symbol = "BINANCE:BTCUSDT"; last = [double]$t24.lastPrice; bid = [double]$bt.bidPrice; ask = [double]$bt.askPrice
      high24 = [double]$t24.highPrice; low24 = [double]$t24.lowPrice
      changePct = [double]$t24.priceChangePercent; ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    } | ConvertTo-Json -Compress)
    Set-Cached "quote_btc" $json
    return $json
  }

  function Fetch-FuturesMetrics() {
    $cached = Get-Cached "metrics_btc" 15000
    if ($cached) { return $cached }
    $fundingRate = 0.0; $markPrice = 0.0; $nextFundingTime = 0
    $oiBtc = 0.0; $oiChangePct = 0.0
    $longRatio = 0.5; $shortRatio = 0.5; $lsRatio = 1.0
    $sourceOk = $false; $metricsSrc = "BinanceFutures"

    if (Test-FapiDns) {
      try {
        $prem = Invoke-RestMethod -Uri "https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT" -TimeoutSec 4
        $fundingRate = [double]$prem.lastFundingRate; $markPrice = [double]$prem.markPrice
        $nextFundingTime = [int64]$prem.nextFundingTime; $sourceOk = $true
      } catch {}
      try {
        $oiNow = Invoke-RestMethod -Uri "https://fapi.binance.com/fapi/v1/openInterest?symbol=BTCUSDT" -TimeoutSec 4
        $oiBtc = [double]$oiNow.openInterest
        $oiHist = Invoke-RestMethod -Uri "https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=5m&limit=12" -TimeoutSec 4
        if ($oiHist -and $oiHist.Count -ge 2) {
          $prevOi = [double]$oiHist[0].sumOpenInterest; $curOi = [double]$oiHist[-1].sumOpenInterest
          if ($prevOi -gt 0) { $oiChangePct = (($curOi - $prevOi) / $prevOi) * 100.0 }
        }
        $sourceOk = $true
      } catch {}
      try {
        $ls = Invoke-RestMethod -Uri "https://fapi.binance.com/futures/data/globalLongShortAccountRatio?symbol=BTCUSDT&period=5m&limit=3" -TimeoutSec 4
        if ($ls -and $ls.Count -gt 0) {
          $latestLs = $ls[-1]; $longRatio = [double]$latestLs.longAccount; $shortRatio = [double]$latestLs.shortAccount; $lsRatio = [double]$latestLs.longShortRatio
        }
        $sourceOk = $true
      } catch {}
    }
    if (-not $sourceOk) {
      try {
        $g = Invoke-RestMethod -Uri "https://api.gateio.ws/api/v4/futures/usdt/contracts/BTC_USDT" -TimeoutSec 4 -Headers @{ "User-Agent" = "Mozilla/5.0" }
        if ($g) {
          $metricsSrc = "GatePerpFallback"; $fundingRate = [double]$g.funding_rate; $markPrice = [double]$g.mark_price
          $nextFundingTime = [int64]$g.funding_next_apply * 1000
          $quanto = [double]$g.quanto_multiplier; if ($quanto -le 0) { $quanto = 0.0001 }
          $oiBtc = [double]$g.position_size * $quanto; $sourceOk = $true
        }
        try {
          $gs = Invoke-RestMethod -Uri "https://api.gateio.ws/api/v4/futures/usdt/contract_stats?contract=BTC_USDT&interval=5m&limit=6" -TimeoutSec 4 -Headers @{ "User-Agent" = "Mozilla/5.0" }
          if ($gs -and $gs.Count -ge 2) {
            $prevOi = [double]$gs[0].open_interest; $curOi = [double]$gs[-1].open_interest
            if ($prevOi -gt 0) { $oiChangePct = (($curOi - $prevOi) / $prevOi) * 100.0 }
            $lsrVal = [double]$gs[-1].lsr_account
            if ($lsrVal -gt 0) { $lsRatio = $lsrVal; $longRatio = $lsrVal / (1.0 + $lsrVal); $shortRatio = 1.0 - $longRatio }
          }
        } catch {}
      } catch {}
    }
    if (-not $sourceOk) {
      try {
        $d = Invoke-RestMethod -Uri "https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=future" -TimeoutSec 4 -Headers @{ "User-Agent" = "Mozilla/5.0" }
        $perp = $d.result | Where-Object { $_.instrument_name -eq "BTC-PERPETUAL" } | Select-Object -First 1
        if ($perp) {
          $metricsSrc = "DeribitPerpFallback"; $fundingRate = [double]$perp.funding_8h
          $markPrice = [double]$perp.mark_price; $oiBtc = [double]$perp.open_interest; $sourceOk = $true
        }
      } catch {}
    }
    $json = (@{
      symbol = "BTCUSDT"; source = $metricsSrc; available = $sourceOk
      fundingRate = $fundingRate; fundingRatePct = [Math]::Round($fundingRate * 100.0, 4); markPrice = $markPrice
      nextFundingTime = $nextFundingTime; openInterest = [Math]::Round($oiBtc, 2); oiChangePct = [Math]::Round($oiChangePct, 3)
      longAccountPct = [Math]::Round($longRatio * 100.0, 2); shortAccountPct = [Math]::Round($shortRatio * 100.0, 2)
      longShortRatio = [Math]::Round($lsRatio, 3); ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    } | ConvertTo-Json -Compress)
    Set-Cached "metrics_btc" $json
    return $json
  }

  function Fetch-MacroNews() {
    $cached = Get-Cached "macro_news" 300000
    if ($cached) { return $cached }
    $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $events = New-Object System.Collections.Generic.List[object]
    $src = "ForexFactory"
    try {
      $ff = Invoke-RestMethod -Uri "https://nfs.faireconomy.media/ff_calendar_thisweek.json" -TimeoutSec 6
      foreach ($ev in $ff) {
        if ($ev.country -eq "USD" -and $ev.impact -eq "High") {
          $dt = [DateTimeOffset]::Parse($ev.date)
          $events.Add([pscustomobject]@{ title = "$($ev.title)"; country = "USD"; impact = "HIGH"; timeMs = $dt.ToUnixTimeMilliseconds(); forecast = "$($ev.forecast)"; previous = "$($ev.previous)" })
        }
      }
    } catch {
      $src = "ScheduleFallback"; $utcNow = [DateTimeOffset]::UtcNow
      for ($d = 0; $d -le 5; $d++) {
        $day = $utcNow.UtcDateTime.Date.AddDays($d)
        if ($day.DayOfWeek -eq 'Saturday' -or $day.DayOfWeek -eq 'Sunday') { continue }
        $evDt = [DateTimeOffset]::new($day.Year, $day.Month, $day.Day, 13, 30, 0, [TimeSpan]::Zero)
        $events.Add([pscustomobject]@{ title = "AQSH Makro Ma'lumotlar (CPI/PPI/NFP)"; country = "USD"; impact = "HIGH"; timeMs = $evDt.ToUnixTimeMilliseconds(); forecast = ""; previous = "" })
      }
    }
    $sorted = $events | Sort-Object timeMs
    $guardActive = $false; $activeTitle = ""; $nextEv = $null
    foreach ($e in $sorted) {
      $diffMin = ($e.timeMs - $nowMs) / 60000.0
      if ($diffMin -ge -20.0 -and $diffMin -le 20.0) { $guardActive = $true; $activeTitle = $e.title }
      if (-not $nextEv -and $diffMin -ge -20.0) { $nextEv = $e }
    }
    $json = (@{
      source = $src; macroGuardActive = $guardActive
      guardReason = if ($guardActive) { "WAIT (Yangilik kutilmoqda - Yuqori Volatillik: $activeTitle)" } else { "" }
      nextEvent = $nextEv; upcoming = @($sorted | Where-Object { ($_.timeMs - $nowMs) -ge -1200000 } | Select-Object -First 6); ts = $nowMs
    } | ConvertTo-Json -Depth 5 -Compress)
    Set-Cached "macro_news" $json
    return $json
  }

  function Fetch-CryptoNews() {
    $cached = Get-Cached "crypto_news" 180000
    if ($cached) { return $cached }
    $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $items = New-Object System.Collections.Generic.List[object]
    $src = "RSS"
    $cpKey = [Environment]::GetEnvironmentVariable("CRYPTOPANIC_API_KEY")
    if ($cpKey) {
      try {
        $cp = Invoke-RestMethod -Uri "https://cryptopanic.com/api/v1/posts/?auth_token=$cpKey&currencies=BTC&kind=news&public=true" -TimeoutSec 6
        if ($cp.results) {
          $src = "CryptoPanic"
          foreach ($r in ($cp.results | Select-Object -First 10)) {
            $items.Add([pscustomobject]@{ title = "$($r.title)"; domain = "$($r.domain)"; publishedAt = "$($r.published_at)"; votesPos = [int]($r.votes.positive); votesNeg = [int]($r.votes.negative) })
          }
        }
      } catch {}
    }
    if ($items.Count -eq 0) {
      foreach ($rssUrl in @("https://cointelegraph.com/rss/tag/bitcoin", "https://www.coindesk.com/arc/outboundfeeds/rss/")) {
        if ($items.Count -ge 8) { break }
        try {
          $rssResp = Invoke-WebRequest -Uri $rssUrl -TimeoutSec 5 -UseBasicParsing -Headers @{ "User-Agent" = "Mozilla/5.0" }
          [xml]$xml = $rssResp.Content
          foreach ($node in ($xml.rss.channel.item | Select-Object -First 8)) {
            $t = "$($node.title)"
            if ($t) { $items.Add([pscustomobject]@{ title = $t; domain = ([Uri]$rssUrl).Host; publishedAt = "$($node.pubDate)"; votesPos = 0; votesNeg = 0 }) }
          }
        } catch {}
      }
    }
    $bullWords = @('etf','inflow','approval','approved','bullish','surge','rally','soars','breakout','adopt','institutional','blackrock','fidelity','microstrategy','reserve','rate cut','dovish','accumulation','all-time high','ath','rebound')
    $bearWords = @('hack','hacked','exploit','sec lawsuit','ban','banned','crash','liquidation','plunge','dump','bearish','fraud','bankrupt','insolvent','cpi hot','rate hike','hawkish','selloff','outflow','war','tariff')
    $scoreSum = 0.0
    foreach ($it in $items) {
      $txt = ($it.title + " " + $it.domain).ToLower()
      $b = 0; $s = 0
      foreach ($w in $bullWords) { if ($txt.Contains($w)) { $b += 1 } }
      foreach ($w in $bearWords) { if ($txt.Contains($w)) { $s += 1 } }
      if ($it.votesPos -gt $it.votesNeg) { $b += 1 } elseif ($it.votesNeg -gt $it.votesPos) { $s += 1 }
      $scoreSum += ($b - $s) * 1.5
    }
    $score = [Math]::Max(-10, [Math]::Min(10, [Math]::Round($scoreSum)))
    $lbl = if ($score -ge 2) { "Bullish" } elseif ($score -le -2) { "Bearish" } else { "Neutral" }
    $summary = if ($score -ge 2) { "Kripto yangiliklar oqimi ijobiy (+$score): ETF/institutsional talab ustun." } elseif ($score -le -2) { "Kripto yangiliklar xavotirli ($score): salbiy bosim kuzatilmoqda." } else { "Kripto yangiliklar neytral ($score): keskin katalizator yo'q." }
    $analysis = @{ score = $score; label = $lbl; summaryUz = $summary; analyzer = "LexiconFallback" }

    $geminiKey = [Environment]::GetEnvironmentVariable("GEMINI_API_KEY")
    $openaiKey = [Environment]::GetEnvironmentVariable("OPENAI_API_KEY")
    if ($items.Count -gt 0 -and ($geminiKey -or $openaiKey)) {
      $headlinesTxt = (($items | Select-Object -First 8 | ForEach-Object { "- " + $_.title }) -join "`n")
      $prompt = "Analyze these BTC headlines and reply ONLY valid JSON: {`"score`": <integer -10..10>, `"label`": `"Bullish|Bearish|Neutral`", `"summaryUz`": `"<1 concise Uzbek sentence>`"}.`n$headlinesTxt"
      if ($openaiKey) {
        try {
          $oBody = @{ model = "gpt-4o-mini"; temperature = 0.2; messages = @(@{ role = "user"; content = $prompt }) } | ConvertTo-Json -Depth 5
          $oRes = Invoke-RestMethod -Method Post -Uri "https://api.openai.com/v1/chat/completions" -Headers @{ Authorization = "Bearer $openaiKey" } -ContentType "application/json" -Body $oBody -TimeoutSec 8
          $rawTxt = $oRes.choices[0].message.content
          if ($rawTxt -match '\{[\s\S]*\}') { $j = $matches[0] | ConvertFrom-Json; $analysis = @{ score = [Math]::Max(-10, [Math]::Min(10, [int]$j.score)); label = "$($j.label)"; summaryUz = "$($j.summaryUz)"; analyzer = "OpenAI" } }
        } catch {}
      } elseif ($geminiKey) {
        try {
          $gBody = @{ contents = @(@{ parts = @(@{ text = $prompt }) }) } | ConvertTo-Json -Depth 6
          $gRes = Invoke-RestMethod -Method Post -Uri "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=$geminiKey" -ContentType "application/json" -Body $gBody -TimeoutSec 8
          $rawTxt = $gRes.candidates[0].content.parts[0].text
          if ($rawTxt -match '\{[\s\S]*\}') { $j = $matches[0] | ConvertFrom-Json; $analysis = @{ score = [Math]::Max(-10, [Math]::Min(10, [int]$j.score)); label = "$($j.label)"; summaryUz = "$($j.summaryUz)"; analyzer = "Gemini" } }
        } catch {}
      }
    }
    $json = (@{
      source = $src; analyzer = $analysis.analyzer; sentimentScore = $analysis.score; label = $analysis.label
      summaryUz = $analysis.summaryUz; headlines = @($items | Select-Object -First 6); ts = $nowMs
    } | ConvertTo-Json -Depth 5 -Compress)
    Set-Cached "crypto_news" $json
    return $json
  }

  function Fetch-FundamentalData() {
    $cached = Get-Cached "fundamental_data" 300000
    if ($cached) { return $cached }
    $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $fngVal = $null; $fngPrev = $null; $fngClass = "Neutral"
    $btcDom = $null; $mcapUsd = $null; $mcapChg24 = $null; $vol24Usd = $null
    $sources = New-Object System.Collections.Generic.List[string]

    try {
      $fng = Invoke-RestMethod -Uri "https://api.alternative.me/fng/?limit=2" -TimeoutSec 5 -Headers @{ "User-Agent" = "Mozilla/5.0" }
      if ($fng -and $fng.data -and $fng.data.Count -ge 1) {
        $fngVal = [int]$fng.data[0].value; $fngClass = "$($fng.data[0].value_classification)"
        if ($fng.data.Count -ge 2) { $fngPrev = [int]$fng.data[1].value }
        $sources.Add("AlternativeMe_FnG")
      }
    } catch {}
    try {
      $cp = Invoke-RestMethod -Uri "https://api.coinpaprika.com/v1/global" -TimeoutSec 5 -Headers @{ "User-Agent" = "Mozilla/5.0" }
      if ($cp -and $cp.market_cap_usd) {
        $btcDom = [Math]::Round([double]$cp.bitcoin_dominance_percentage, 2)
        $mcapUsd = [double]$cp.market_cap_usd; $mcapChg24 = [Math]::Round([double]$cp.market_cap_change_24h, 2)
        $vol24Usd = [double]$cp.volume_24h_usd; $sources.Add("CoinPaprika")
      }
    } catch {}
    if ($null -eq $btcDom) {
      try {
        $cg = Invoke-RestMethod -Uri "https://api.coingecko.com/api/v3/global" -TimeoutSec 5 -Headers @{ "User-Agent" = "Mozilla/5.0" }
        if ($cg -and $cg.data) {
          if ($cg.data.market_cap_percentage -and $cg.data.market_cap_percentage.btc) { $btcDom = [Math]::Round([double]$cg.data.market_cap_percentage.btc, 2) }
          if ($cg.data.total_market_cap -and $cg.data.total_market_cap.usd) { $mcapUsd = [double]$cg.data.total_market_cap.usd }
          if ($null -ne $cg.data.market_cap_change_percentage_24h_usd) { $mcapChg24 = [Math]::Round([double]$cg.data.market_cap_change_percentage_24h_usd, 2) }
          $sources.Add("CoinGecko")
        }
      } catch {}
    }

    $score = 0; $notes = New-Object System.Collections.Generic.List[string]
    if ($null -ne $fngVal) {
      if ($fngVal -le 22) { $score += 2; $notes.Add("Extreme Fear ($fngVal)") }
      elseif ($fngVal -le 40) { $score += 1; $notes.Add("Fear ($fngVal)") }
      elseif ($fngVal -ge 78) { $score -= 2; $notes.Add("Extreme Greed ($fngVal)") }
      elseif ($fngVal -ge 62) { $score += 1; $notes.Add("Greed ($fngVal)") }
      else { $notes.Add("F&G ($fngVal)") }
    }
    if ($null -ne $mcapChg24) {
      if ($mcapChg24 -ge 2.0) { $score += 3; $notes.Add("MCap +$mcapChg24%") }
      elseif ($mcapChg24 -ge 0.5) { $score += 1; $notes.Add("MCap +$mcapChg24%") }
      elseif ($mcapChg24 -le -2.5) { $score -= 3; $notes.Add("MCap $mcapChg24%") }
      elseif ($mcapChg24 -le -0.5) { $score -= 1; $notes.Add("MCap $mcapChg24%") }
    }
    if ($null -ne $btcDom) {
      if ($btcDom -ge 54.0) { $score += 1 }
      $notes.Add("BTC.D $btcDom%")
    }
    $score = [Math]::Max(-10, [Math]::Min(10, $score))
    $bias = if ($score -ge 2) { "BULLISH" } elseif ($score -le -2) { "BEARISH" } else { "NEUTRAL" }
    $shortSum = if ($null -ne $fngVal -or $null -ne $btcDom) { "F&G: $($fngVal) ($($fngClass)) • BTC.D: $($btcDom)% • MCap: $($mcapChg24)%" } else { "Fundamental kutilyapti" }
    $summaryUz = if ($notes.Count -gt 0) { "Fundamental ($bias): " + ($notes -join " • ") } else { "Fundamental neytral." }

    $json = (@{
      available = ($sources.Count -gt 0); sources = @($sources); fngValue = $fngVal; fngPrevValue = $fngPrev; fngClass = $fngClass
      btcDominancePct = $btcDom; marketCapUsd = $mcapUsd; marketCapChange24hPct = $mcapChg24; volume24hUsd = $vol24Usd
      fundamentalScore = $score; bias = $bias; shortSummary = $shortSum; summaryUz = $summaryUz; ts = $nowMs
    } | ConvertTo-Json -Depth 4 -Compress)
    Set-Cached "fundamental_data" $json
    return $json
  }

  function Send-Json($res, $json, $status = 200) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $res.StatusCode = $status
    $res.Headers.Add("Access-Control-Allow-Origin", "*")
    $res.ContentType = "application/json; charset=utf-8"
    $res.ContentLength64 = $bytes.Length
    $res.OutputStream.Write($bytes, 0, $bytes.Length)
  }

  $ReqPath = $Context.Request.Url.AbsolutePath
  $Query = $Context.Request.Url.Query
  try {
    if ($ReqPath -eq '/api/btc/candles' -or $ReqPath -eq '/api/forex/candles') {
      $iv = Get-QueryParam $Query "interval" "5m"
      $lim = [int](Get-QueryParam $Query "limit" "1000")
      Send-Json $Context.Response (Fetch-BinanceCandles $iv $lim) 200; return
    }
    if ($ReqPath -eq '/api/btc/quote' -or $ReqPath -eq '/api/forex/quote') {
      Send-Json $Context.Response (Fetch-BtcQuote) 200; return
    }
    if ($ReqPath -eq '/api/btc/futures-metrics') {
      Send-Json $Context.Response (Fetch-FuturesMetrics) 200; return
    }
    if ($ReqPath -eq '/api/news/macro') {
      Send-Json $Context.Response (Fetch-MacroNews) 200; return
    }
    if ($ReqPath -eq '/api/news/crypto') {
      Send-Json $Context.Response (Fetch-CryptoNews) 200; return
    }
    if ($ReqPath -eq '/api/news/fundamental') {
      Send-Json $Context.Response (Fetch-FundamentalData) 200; return
    }

    if ($ReqPath -eq '/') { $ReqPath = '/index.html' }
    $SafeRel = $ReqPath.TrimStart('/').Replace('/', '\')
    $FilePath = Join-Path $Shared.Root $SafeRel
    if ((Test-Path $FilePath -PathType Leaf)) {
      $Ext = [System.IO.Path]::GetExtension($FilePath).ToLower()
      $ContentType = if ($Shared.MimeTypes.ContainsKey($Ext)) { $Shared.MimeTypes[$Ext] } else { 'application/octet-stream' }
      $Bytes = [System.IO.File]::ReadAllBytes($FilePath)
      $Context.Response.ContentType = $ContentType
      $Context.Response.ContentLength64 = $Bytes.Length
      $Context.Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
    } else {
      $Context.Response.StatusCode = 404
    }
  } catch {
    try {
      $errJson = (@{ error = $_.Exception.Message } | ConvertTo-Json -Compress)
      Send-Json $Context.Response $errJson 502
    } catch {}
  } finally {
    try { $Context.Response.Close() } catch {}
  }
}

$Pool = [runspacefactory]::CreateRunspacePool(1, 8)
$Pool.Open()
$Jobs = New-Object System.Collections.Generic.List[object]

try {
  while ($Listener.IsListening) {
    $Context = $Listener.GetContext()
    # Reclaim completed worker handles cleanly
    for ($i = $Jobs.Count - 1; $i -ge 0; $i--) {
      if ($Jobs[$i].Handle.IsCompleted) {
        try { $Jobs[$i].Ps.EndInvoke($Jobs[$i].Handle) } catch {}
        try { $Jobs[$i].Ps.Dispose() } catch {}
        $Jobs.RemoveAt($i)
      }
    }
    $ps = [powershell]::Create()
    $ps.RunspacePool = $Pool
    [void]$ps.AddScript($RequestHandler).AddArgument($Context).AddArgument($Shared)
    $handle = $ps.BeginInvoke()
    $Jobs.Add([pscustomobject]@{ Ps = $ps; Handle = $handle })
  }
} finally {
  $Listener.Stop()
  foreach ($j in $Jobs) { try { $j.Ps.Dispose() } catch {} }
  $Pool.Close(); $Pool.Dispose()
}
