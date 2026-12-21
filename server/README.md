# XAU/USD Forex Snayper — 24/7 VPS / Cloud Backend

Ushbu backend kompyuter va brauzeringiz o'chiq bo'lganda ham serverda (Ubuntu/Debian VPS, Render, Railway yoki boshqa Node.js xosting) **24/7** ishlab, real **Forex Spot `OANDA:XAUUSD` + Swissquote** narxlarini kuzatadi va Telegram botga to'liq hisobot yuborib turadi.

## Imkoniyatlar
- **24/7 Avtonom Tahlil:** `js/config.js`, `js/indicators.js`, `js/smc.js`, `js/signals.js` modullaridan to'g'ridan-to'g'ri foydalanadi.
- **UZT Qishki Sessiya:** Faqat **London (`13:00–22:00 UZT`)** va **Nyu-York (`18:00–03:00 UZT`)** sessiyalarida (`13:00–03:00 UZT`, Du–Ju) signal beradi.
- **Telegram To'liq Hayot Sikli (Lifecycle):**
  1. **Yangi Signal (`BUY LIMIT` / `SELL LIMIT`)**: Barcha tasdiqlangan shartlar (15m Trend, 5m CHOCH, Liquidity Sweep, OTE zona, Delta & RVOL, StochRSI), Entry, SL va `1:2`–`1:5` TP darajalari bilan.
  2. **Faollashganda (`LIMIT → ACTIVE`)**: Narx `Entry` chizig'iga tegsa darhol xabar beradi.
  3. **Breakeven (`+1.2R → +0.15R BE`)**: SL himoyaga ko'chganda xabar beradi.
  4. **Yopilganda (`TP` / `SL` / `BE+`)**: Bitim natijasini darhol yuboradi.
- **Telegram Buyruqlar:** `/price`, `/session`, `/orders`, `/status`, `/help`.

## Serverga (VPS) O'rnatish (Ubuntu / Debian)
```bash
# 1. Node.js 20+ o'rnatilganiga ishonch hosil qiling
node -v

# 2. Loyiha papkasini serverga ko'chirib, bog'liqliklarni o'rnating
cd /opt/xau-sniper/server
npm install

# 3. .env faylini yarating va Telegram Token + Chat ID kiriting
cp .env.example .env
nano .env

# 4. Tekshirish uchun ishga tushirish
npm start
```

## 24/7 Fon Rejimida Ishlatish (`systemd` yoki `pm2`)
```bash
# systemd orqali:
sudo cp /opt/xau-sniper/server/xau-sniper.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now xau-sniper
sudo journalctl -u xau-sniper -f
```
