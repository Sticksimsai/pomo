# hodlr

**Pick One, Hold On.** The opposite of FOMO, for Pump.fun: one coin at a time, chart only, no number-chasing.

- The deck shows each coin's name, ticker, image and its chart shape. No market cap, no price, no % change, no axis.
- Swipe right (or tap the heart) to like it, which buys at your chosen size. Swipe left (or ✕) for nah. Swipe up to save it for later.
  Undo brings back the last coin you passed. Keyboard: ← → ↑, Z to undo.
- Each card shows community bubbles: how many people liked (bought), passed and saved it. One count per visitor, coin and
  direction per day. Counts live in `data/tallies.json`; on Render they reset on each deploy unless you attach a disk and
  point `TALLY_FILE` at it.
- Once you're in, the card flips and the numbers unlock: your PnL, market cap, 1h / 24h change, volume, buys and sells, age.
- **Bags** lists every coin you hold (live numbers, one-tap sell) and every coin you saved (send it back to the deck).

Trades go straight to Pump.fun from the user's own wallet (Phantom, Solflare, Backpack or any Wallet Standard wallet):
the bonding curve while a coin is on it, its PumpSwap pool after it graduates. Hodlr takes no fee.

## Which coins are shown

Hodlr's own coin (`OFFICIAL_MINT`, set in `server/index.js` by default) is always first in the deck once it is live on
Pump.fun, wherever it was launched from, and its address sits in the copyable CA bar at the top of every page (`web/index.html`).

By default the deck shows only coins launched through Hodlr's own launch page (`DECK=launches`). A coin joins the deck
the moment its launch is confirmed on-chain, and its chart fills in from its first trades. Set `DECK=all` on the server to
bring back the hand-picked list and the live Pump.fun feed described below.

## Pages

- **Swipe** (`/`): the deck. On desktop, an "up next" list (names and chart shapes only), your session and your bags sit either side.
- **The room** (`/top`): most liked, most saved and coins launched on Hodlr, with the community like / nah / save counts. Still no numbers.
- **Launch** (`/launch`): create a coin on Pump.fun from your own wallet, with an optional first buy in the same transaction.
  Live preview of how it shows up in the deck. The coin's website is set to its Hodlr coin page.
- **Coin page** (`/coin/<address>`): one coin, shareable. Like / nah / save from there; numbers unlock once you hold it.
- **Bags** (`/bags`): everything you hold with live numbers, your saved coins and your activity (buys, sells, launches).
- **How it works** (`/about`).

## Launching

Image and details go to Pump.fun's own IPFS upload, the same one pump.fun uses. If that upload fails, Hodlr hosts them itself,
but only when `DATA_DIR` points at a persistent disk; without one the launch stops before anything is created on-chain, so a
coin can never end up with an image link that breaks on the next deploy. Hodlr takes no fee on launches or trades.

## Which coins show up

1. **Hand-picked coins**, always in the deck: `server/list.js`, or `POMO_LIST` (comma-separated mints) on the server.
2. **Live Pump.fun feed**: Pump.fun's own coin lists (top by market cap and most recently traded, up to 300 candidates),
   refreshed every 3 minutes, with GeckoTerminal's pool lists as a fallback. NSFW, banned, hidden and non-Pump (e.g. Meteora)
   coins are skipped. A coin only gets in if all of these hold:
   - its bonding-curve account exists on-chain and is owned by the Pump.fun program (so look-alike tokens never show up)
   - at least $15K market cap, at least 30 minutes old, traded in the last hour, and at least $25K volume when Pump.fun reports it
   - it isn't on `POMO_BLOCK`

   Tune with `FEED_MIN_VOL`, `FEED_MIN_MC`, `FEED_MIN_AGE` (minutes) and `FEED_MAX` (default 150), `FEED_ACTIVE_MIN` (default 60). `FEED=off` shows only the
   hand-picked list. `/api/status` shows how many coins are in, and how many were rejected for not being real Pump.fun coins.

## How the numbers stay hidden

`/api/deck` sends only the chart shape, scaled to 0..1. Prices and stats come from `/api/stats/:mint`, which the app
calls only for coins in your bags. (Anyone can still look a coin up on Pump.fun; this keeps the app itself chart-first.)

## Deploy (Render)

1. New Blueprint from this repo (`render.yaml`), or any Node 20+ host. No database needed.
2. Set `RPC_URL` to your Helius mainnet URL in the dashboard. It's used for wallet trades and the on-chain coin check.
3. Recommended: attach a 1 GB disk (mount path `/var/data`) and set `DATA_DIR=/var/data`. Like / nah / save counts, the list of
   coins launched on Hodlr and any self-hosted coin images then survive deploys.
4. Optional: `POMO_LIST`, `POMO_BLOCK` and the `FEED_*` settings above.

Prices and stats come from DexScreener. Charts and pool lists come from CoinGecko's on-chain API when `CHART_API_KEY` is set
(a paid key is detected automatically and the request rate follows your plan; a Demo key works too, more slowly). Without a key
Hodlr falls back to GeckoTerminal's free API, about 30 calls a minute. `/api/status` shows which source and plan are in use.

## Develop

```
npm install
npm run build && npm start    # http://localhost:3000
```

Memecoins are extremely risky. Nothing here is financial advice.
