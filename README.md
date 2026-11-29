# pomo

**Pick One, Move On.** The opposite of FOMO, for Pump.fun: one coin at a time, chart only, no number-chasing.

- The deck shows each coin's name, ticker, image and its chart shape. No market cap, no price, no % change, no axis.
- Swipe right (or tap the heart) to like it, which buys at your chosen size. Swipe left (or ✕) for nah. Swipe up to save it for later.
  Undo brings back the last coin you passed. Keyboard: ← → ↑, Z to undo.
- Each card shows community bubbles: how many people liked (bought), passed and saved it. One count per visitor, coin and
  direction per day. Counts live in `data/tallies.json`; on Render they reset on each deploy unless you attach a disk and
  point `TALLY_FILE` at it.
- Once you're in, the card flips and the numbers unlock: your PnL, market cap, 1h / 24h change, volume, buys and sells, age.
- **Bags** lists every coin you hold (live numbers, one-tap sell) and every coin you saved (send it back to the deck).

Trades go straight to Pump.fun from the user's own wallet (Phantom, Solflare, Backpack or any Wallet Standard wallet):
the bonding curve while a coin is on it, its PumpSwap pool after it graduates. Pomo takes no fee.

## Which coins show up

1. **Hand-picked coins**, always in the deck: `server/list.js`, or `POMO_LIST` (comma-separated mints) on the server.
2. **Live Pump.fun feed**: the busiest SOL pairs on Pump.fun's bonding curve and on PumpSwap, refreshed every 3 minutes.
   A coin only gets in if all of these hold:
   - its bonding-curve account exists on-chain and is owned by the Pump.fun program (so look-alike tokens never show up)
   - at least $25K traded in 24h, at least $15K market cap, and its pool is at least 30 minutes old
   - it isn't on `POMO_BLOCK`

   Tune with `FEED_MIN_VOL`, `FEED_MIN_MC`, `FEED_MIN_AGE` (minutes) and `FEED_MAX` (default 40). `FEED=off` shows only the
   hand-picked list. `/api/status` shows how many coins are in, and how many were rejected for not being real Pump.fun coins.

## How the numbers stay hidden

`/api/deck` sends only the chart shape, scaled to 0..1. Prices and stats come from `/api/stats/:mint`, which the app
calls only for coins in your bags. (Anyone can still look a coin up on Pump.fun; this keeps the app itself chart-first.)

## Deploy (Render)

1. New Blueprint from this repo (`render.yaml`), or any Node 20+ host. No database needed.
2. Set `RPC_URL` to your Helius mainnet URL in the dashboard. It's used for wallet trades and the on-chain coin check.
3. Optional: `POMO_LIST`, `POMO_BLOCK`, the `FEED_*` settings above, and `TALLY_FILE` if you attach a disk.

Market data comes from GeckoTerminal's free API (no key). Charts are 5-minute candles over the last 8 hours.

## Develop

```
npm install
npm run build && npm start    # http://localhost:3000
```

Memecoins are extremely risky. Nothing here is financial advice.
