// Hodlr server: serves the app, keeps a deck of coins launched on Hodlr (DECK=all adds the wider Pump.fun feed) and proxies RPC so the key stays private.
// Coins come from two places: the hand-picked list (always shown) and a live Pump.fun feed. Every feed coin is checked
// on-chain: its bonding-curve account must exist and belong to the Pump.fun program, so look-alike tokens never get in.
// The deck endpoint sends only the chart shape (scaled 0..1, no prices). Numbers come from /api/stats, which the app
// calls once you are in a coin.
import express from 'express'
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LIST } from './list.js'
import { createRequire } from 'node:module'
import { PublicKey, Connection } from '@solana/web3.js'
// Pump's SDK loads through CommonJS on the server; its ESM build does not import cleanly under Node
const { canonicalPumpPoolPda, bondingCurvePda, PUMP_PROGRAM_ID } = createRequire(import.meta.url)('@pump-fun/pump-sdk')

const PORT = process.env.PORT || 3000
const RPC_URL = process.env.RPC_URL || 'https://api.mainnet-beta.solana.com'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const WSOL = 'So11111111111111111111111111111111111111112'
const csv = v => String(v || '').split(',').map(s => s.trim()).filter(m => B58.test(m))
const listed = () => (process.env.DECK || 'launches') !== 'all' ? [] : [...new Set([...LIST, ...csv(process.env.POMO_LIST)])]
const BLOCK = new Set(csv(process.env.POMO_BLOCK))
const connection = new Connection(RPC_URL, 'confirmed')

// Live feed rules. FEED=off shows only the hand-picked list.
// DECK=launches (default): the deck is only coins launched through Hodlr's own launch page.
// DECK=all brings back the hand-picked list and the live Pump.fun feed.
// Hodlr's own coin: always in the deck (first) once it is live on Pump.fun, wherever it was launched from
const OFFICIAL = (process.env.OFFICIAL_MINT || 'H7ZkwjP4aXT1pztYkGKAuk24JxJtWjqWvk4kBGydpump').trim()
const ONLY_LAUNCHES = (process.env.DECK || 'launches') !== 'all'
const FEED = !ONLY_LAUNCHES && process.env.FEED !== 'off'
const RULES = {
  minVol24: +process.env.FEED_MIN_VOL || 25_000,   // USD traded in the last 24h
  minMc: +process.env.FEED_MIN_MC || 15_000,       // USD market cap
  minAgeMin: +process.env.FEED_MIN_AGE || 30,      // minutes since the coin was created
  activeMin: +process.env.FEED_ACTIVE_MIN || 60,   // must have traded in the last N minutes
  max: +process.env.FEED_MAX || 150,               // coins in the deck from the feed
}

const app = express()
app.disable('x-powered-by')
const smallJson = express.json({ limit: '200kb' })
app.use((req, res, next) => req.path === '/api/metadata' ? next() : smallJson(req, res, next))

const hits = new Map()
const limited = (key, max, ms) => {
  const now = Date.now(), h = (hits.get(key) || []).filter(t => now - t < ms)
  h.push(now); hits.set(key, h)
  if (hits.size > 20_000) hits.clear()
  return h.length > max
}
const ip = req => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim()

// ---------- GeckoTerminal (free, no key, about 30 calls a minute per IP), so calls are spaced out
// Chart and pool data: CoinGecko's on-chain API when CHART_API_KEY is set (same data as GeckoTerminal, with a real rate
// limit), otherwise GeckoTerminal's free keyless API (about 30 calls a minute, shared by IP).
const CG_KEY = (process.env.CHART_API_KEY || '').trim()
const cg = { mode: CG_KEY ? 'checking' : 'free', base: 'https://api.geckoterminal.com/api/v2/networks/solana', headers: {}, gapMs: 3200, rpm: 0, error: null }
async function setupCoinGecko() {
  if (!CG_KEY) return
  // a paid key answers on pro-api; a Demo key only on api.coingecko.com
  try {
    const r = await fetch('https://pro-api.coingecko.com/api/v3/key', { headers: { 'x-cg-pro-api-key': CG_KEY, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
    if (r.ok) {
      const j = await r.json(); const rpm = num(j.api_key_rate_limit_request_per_minute) || num(j.rate_limit_request_per_minute) || 500
      Object.assign(cg, { mode: 'pro', plan: j.plan, rpm, base: 'https://pro-api.coingecko.com/api/v3/onchain/networks/solana', headers: { 'x-cg-pro-api-key': CG_KEY }, gapMs: Math.ceil(60_000 / (rpm * .7)) })
      return
    }
  } catch (e) { cg.error = e.message }
  const r = await fetch('https://api.coingecko.com/api/v3/ping', { headers: { 'x-cg-demo-api-key': CG_KEY }, signal: AbortSignal.timeout(10_000) }).catch(() => null)
  if (r?.ok) Object.assign(cg, { mode: 'demo', rpm: 100, base: 'https://api.coingecko.com/api/v3/onchain/networks/solana', headers: { 'x-cg-demo-api-key': CG_KEY }, gapMs: 1500 })
  else Object.assign(cg, { mode: 'free', error: 'CHART_API_KEY was not accepted by CoinGecko' })
}
const GT_FREE = 'https://api.geckoterminal.com/api/v2/networks/solana'
let gtAt = 0
const wait = ms => new Promise(r => setTimeout(r, ms))
async function gt(p, tries = 2) {
  for (let i = 0; i < tries; i++) {
    const gap = cg.gapMs - (Date.now() - gtAt)
    if (gap > 0) await wait(gap)
    gtAt = Date.now()
    const r = await fetch(cg.base + p, { headers: { accept: 'application/json', 'user-agent': 'hodlr/1.0', ...cg.headers }, signal: AbortSignal.timeout(12_000) })
    if (r.ok) return r.json()
    if (r.status !== 429 || i === tries - 1) throw new Error((cg.mode === 'free' ? 'geckoterminal ' : 'coingecko ') + r.status)
    await wait(cg.mode === 'pro' ? 2000 : 9000)
  }
}
const num = v => Number(v) || 0

const state = { coins: new Map(), feed: new Set(), solUsd: 0, updated: 0, error: null, feedAt: 0, feedError: null, rejected: 0 }
const asked = new Map() // mint -> last time someone holding it asked for stats, so those prices stay fresh
const launchedRecent = () => launches.filter(l => Date.now() - l.at < 3 * 864e5).map(l => l.mint)
const keep = () => new Set([...(OFFICIAL ? [OFFICIAL] : []), ...listed(), ...(ONLY_LAUNCHES ? [] : state.feed), ...(ONLY_LAUNCHES ? launches.map(l => l.mint) : launchedRecent()), ...[...asked].filter(([, t]) => Date.now() - t < 5 * 60_000).map(([m]) => m)].filter(m => !BLOCK.has(m)))

// ---------- swipe tallies: likes (counted once a buy confirms), nahs and saves.
// Kept in memory and saved to a small file. On Render the file resets on each deploy unless a disk is attached (TALLY_FILE).
// DATA_DIR keeps tallies, launches and self-hosted coin metadata. On Render attach a disk and point DATA_DIR at it,
// otherwise these reset on every deploy.
const DATA_DIR = process.env.DATA_DIR || path.join(root, 'data')
fs.mkdirSync(path.join(DATA_DIR, 'meta'), { recursive: true })
const TALLY_FILE = process.env.TALLY_FILE || path.join(DATA_DIR, 'tallies.json')
const LAUNCH_FILE = path.join(DATA_DIR, 'launches.json')
let launches = [] // coins launched through Hodlr: { mint, name, symbol, image, creator, sig, at }
try { launches = JSON.parse(fs.readFileSync(LAUNCH_FILE, 'utf8')) } catch {}
const saveLaunches = () => fs.writeFile(LAUNCH_FILE, JSON.stringify(launches.slice(0, 500)), () => {})
let tallies = {}
try { tallies = JSON.parse(fs.readFileSync(TALLY_FILE, 'utf8')) } catch {}
let tallyDirty = false
setInterval(() => {
  if (!tallyDirty) return
  tallyDirty = false
  fs.mkdir(path.dirname(TALLY_FILE), { recursive: true }, () => fs.writeFile(TALLY_FILE, JSON.stringify(tallies), () => {}))
}, 15_000)
const voted = new Map() // ip|mint|dir -> day, so one visitor cannot stack a tally
const tallyOf = m => ({ likes: tallies[m]?.r || 0, nahs: tallies[m]?.l || 0, saves: tallies[m]?.u || 0 })

// Prices and stats for every tracked coin come from DexScreener (generous rate limit, 30 coins per call), which leaves
// GeckoTerminal's small free allowance for charts and the feed.
const DS = 'https://api.dexscreener.com/tokens/v1/solana/'
// A launched coin goes into the deck at once: identity from its launch record, chart from its bonding curve
function seedLaunches() {
  // the official coin goes in once it exists on Pump.fun; DexScreener fills in its name and image after its first trades
  if (OFFICIAL && !state.coins.has(OFFICIAL) && verified.get(OFFICIAL)) {
    let poolId = ''
    try { poolId = bondingCurvePda(new PublicKey(OFFICIAL)).toBase58() } catch {}
    state.coins.set(OFFICIAL, { mint: OFFICIAL, name: 'Hodlr', symbol: 'HODLR', image: '', poolId, dex: 'pump-fun', createdAt: Date.now(), chart: [], official: true })
  }
  for (const l of launches) {
    if (BLOCK.has(l.mint) || state.coins.has(l.mint)) continue
    let poolId = ''
    try { poolId = bondingCurvePda(new PublicKey(l.mint)).toBase58() } catch {}
    state.coins.set(l.mint, { mint: l.mint, name: l.name, symbol: l.symbol, image: l.image || '', poolId, dex: 'pump-fun', createdAt: l.at, chart: [] })
  }
}
async function refreshTokens() {
  if (OFFICIAL && !verified.get(OFFICIAL)) { verified.delete(OFFICIAL); await isPumpCoin([OFFICIAL]).catch(() => []) }
  seedLaunches()
  const ok = keep()
  for (const m of [...state.coins.keys()]) if (!ok.has(m)) state.coins.delete(m)
  const mints = [...ok]
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30)
    const r = await fetch(DS + chunk.join(','), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
    if (!r.ok) throw new Error('dexscreener ' + r.status)
    const pairs = await r.json()
    for (const mint of chunk) {
      const mine = (Array.isArray(pairs) ? pairs : []).filter(p => p.baseToken?.address === mint)
      // the coin's own Pump.fun market first (curve or PumpSwap), SOL-quoted, then the deepest pool
      const pick = mine.filter(p => /^pump/i.test(p.dexId) && p.quoteToken?.address === WSOL).sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0]
        || mine.sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0]
      if (!pick) continue
      const prev = state.coins.get(mint) || {}
      state.coins.set(mint, {
        ...prev, mint, name: (prev.official ? pick.baseToken.name : prev.name) || pick.baseToken.name, symbol: (prev.official ? pick.baseToken.symbol : prev.symbol) || pick.baseToken.symbol,
        image: prev.image || pick.info?.imageUrl || '', dsImage: pick.info?.imageUrl || prev.dsImage || '',
        priceUsd: num(pick.priceUsd), mcUsd: num(pick.marketCap) || num(pick.fdv), vol24: num(pick.volume?.h24),
        poolId: (/pumpswap/i.test(pick.dexId || '') ? pick.pairAddress : prev.poolId) || pick.pairAddress, dex: pick.dexId, createdAt: prev.createdAt || pick.pairCreatedAt || 0,
        chg1: num(pick.priceChange?.h1), chg24: num(pick.priceChange?.h24),
        buys24: num(pick.txns?.h24?.buys), sells24: num(pick.txns?.h24?.sells), pricedAt: Date.now(),
      })
      if (!state.solUsd && num(pick.priceNative)) state.solUsd = num(pick.priceUsd) / num(pick.priceNative)
    }
  }
  await refreshSol()
}

// SOL price from Jupiter (keeps GeckoTerminal's limited calls for charts), with GeckoTerminal as a fallback
let solAt = 0
async function refreshSol() {
  if (state.solUsd && Date.now() - solAt < 60_000) return
  try {
    const r = await fetch(`https://lite-api.jup.ag/price/v3?ids=${WSOL}`, { signal: AbortSignal.timeout(8000) })
    const v = num((await r.json())?.[WSOL]?.usdPrice)
    if (v) { state.solUsd = v; solAt = Date.now(); return }
  } catch {}
  const sp = await gt(`/simple/networks/solana/token_price/${WSOL}`, 1).catch(() => null)
  const prices = sp?.data?.attributes?.token_prices || {}
  const v = num(prices[WSOL] ?? Object.values(prices)[0])
  if (v) { state.solUsd = v; solAt = Date.now() }
}

// ---------- live Pump.fun feed
// Candidates: the busiest pools on Pump.fun's bonding curve and on PumpSwap (where coins go when they graduate).
const verified = new Map() // mint -> true / false, from the on-chain check
async function isPumpCoin(mints) {
  const todo = mints.filter(m => !verified.has(m))
  for (let i = 0; i < todo.length; i += 100) {
    const chunk = todo.slice(i, i + 100)
    const infos = await connection.getMultipleAccountsInfo(chunk.map(m => bondingCurvePda(new PublicKey(m))))
    chunk.forEach((m, k) => verified.set(m, !!infos[k] && infos[k].owner.equals(PUMP_PROGRAM_ID)))
  }
  if (verified.size > 20_000) verified.clear()
  return mints.filter(m => verified.get(m))
}
const poolCoin = (p, tok, prev = {}) => {
  const a = p.attributes
  return {
    ...prev, mint: tok.address, name: tok.name, symbol: tok.symbol,
    image: tok.image_url && !/missing/.test(tok.image_url) ? tok.image_url : prev.image || '',
    priceUsd: num(a.base_token_price_usd), mcUsd: num(a.market_cap_usd) || num(a.fdv_usd), vol24: num(a.volume_usd?.h24),
    poolId: a.address, dex: p.relationships?.dex?.data?.id || '', createdAt: Date.parse(a.pool_created_at) || prev.createdAt || 0,
    chg24: num(a.price_change_percentage?.h24), chg1: num(a.price_change_percentage?.h1),
    buys24: num(a.transactions?.h24?.buys), sells24: num(a.transactions?.h24?.sells), pricedAt: Date.now(), src: 'feed',
  }
}
// Candidates come from Pump.fun's own coin lists (free, hundreds of coins). GeckoTerminal's pool lists are the fallback.
const PF = 'https://frontend-api-v3.pump.fun'
async function pumpList(qs) {
  const r = await fetch(`${PF}/coins?${qs}&includeNsfw=false`, { headers: { accept: 'application/json', 'user-agent': 'hodlr/1.0', origin: 'https://pump.fun' }, signal: AbortSignal.timeout(12_000) })
  if (!r.ok) throw new Error('pump.fun ' + r.status + ' ' + (await r.text().catch(() => '')).slice(0, 120).replace(/\s+/g, ' '))
  const j = await r.json(); return Array.isArray(j) ? j : []
}
const pfCoin = (x, prev = {}) => ({
  ...prev, mint: x.mint, name: x.name, symbol: x.symbol, image: x.image_uri || prev.image || '',
  mcUsd: num(x.usd_market_cap) || num(x.market_cap_usd) || prev.mcUsd || 0, vol24: num(x.volume_24h_usd) || prev.vol24 || 0,
  priceUsd: num(x.price_usd) || prev.priceUsd || 0, createdAt: x.created_timestamp || prev.createdAt || 0,
  // GeckoTerminal indexes a curve coin by its bonding-curve account and a graduated one by its PumpSwap pool
  poolId: x.complete ? (x.pump_swap_pool || x.pool_address) : x.bonding_curve, dex: x.complete ? 'pumpswap' : 'pump-fun',
  src: 'feed', pricedAt: prev.pricedAt || Date.now(),
})
async function refreshFeedPump() {
  const now = Date.now(), seen = new Map()
  const lists = ['sort=market_cap&order=DESC', 'sort=last_trade_timestamp&order=DESC']
  for (const q of lists) for (let off = 0; off < 300; off += 50) {
    const rows = await pumpList(`offset=${off}&limit=50&${q}`)
    for (const x of rows) {
      const mc = num(x.usd_market_cap) || num(x.market_cap_usd), age = (now - (x.created_timestamp || now)) / 6e4, idle = (now - (x.last_trade_timestamp || 0)) / 6e4
      if (x.program !== 'pump' || x.nsfw || x.is_banned || x.hidden || x.security_verdict?.verdict === 'deny') continue
      if (BLOCK.has(x.mint) || mc < RULES.minMc || age < RULES.minAgeMin || idle > RULES.activeMin) continue
      if (x.volume_24h_usd != null && num(x.volume_24h_usd) < RULES.minVol24) continue
      seen.set(x.mint, x)
    }
    if (rows.length < 50) break
  }
  if (!seen.size) throw new Error('pump.fun lists returned nothing usable')
  const real = new Set(await isPumpCoin([...seen.keys()]))
  state.rejected = seen.size - real.size
  state.rejectedSample = [...seen.values()].filter(x => !real.has(x.mint)).slice(0, 8).map(x => ({ mint: x.mint, symbol: x.symbol }))
  const picked = [...seen.values()].filter(x => real.has(x.mint)).sort((a, b) => (num(b.usd_market_cap) || 0) - (num(a.usd_market_cap) || 0)).slice(0, RULES.max)
  state.feed = new Set(picked.map(x => x.mint))
  for (const x of picked) if (!listed().includes(x.mint)) state.coins.set(x.mint, pfCoin(x, state.coins.get(x.mint)))
  for (const m of [...state.coins.keys()]) if (!keep().has(m)) state.coins.delete(m)
  state.feedAt = Date.now(); state.feedError = null; state.feedSource = 'pump.fun'
}
async function refreshFeed() {
  try { const r = await refreshFeedPump(); state.pumpError = null; return r } catch (e) { state.pumpError = e.message; console.warn('pump.fun list', e.message) }
  return refreshFeedGT()
}
async function refreshFeedGT() {
  state.feedSource = cg.mode === 'free' ? 'geckoterminal' : 'coingecko'

  const found = new Map()
  let failed = 0
  const pages = cg.mode === 'pro' ? 10 : cg.mode === 'demo' ? 3 : 2
  for (const dex of ['pump-fun', 'pumpswap']) {
    for (let page = 1; page <= pages; page++) {
      const j = await gt(`/dexes/${dex}/pools?sort=h24_volume_usd_desc&page=${page}&include=base_token`).catch(e => { state.feedError = e.message; return null })
      if (!j?.data) { failed++; continue }
      const toks = new Map((j.included || []).filter(x => x.type === 'token').map(x => [x.id, x.attributes]))
      for (const p of j.data) {
        const tok = toks.get(p.relationships?.base_token?.data?.id), a = p.attributes
        if (!tok || p.relationships?.quote_token?.data?.id !== 'solana_' + WSOL) continue // SOL pairs only
        const mc = num(a.market_cap_usd) || num(a.fdv_usd), age = (Date.now() - Date.parse(a.pool_created_at)) / 6e4
        if (BLOCK.has(tok.address) || num(a.volume_usd?.h24) < RULES.minVol24 || mc < RULES.minMc || !(age >= RULES.minAgeMin)) continue
        const prev = found.get(tok.address)
        if (!prev || num(a.volume_usd?.h24) > num(prev.p.attributes.volume_usd?.h24)) found.set(tok.address, { p, tok })
      }
    }
  }
  if (!found.size) throw new Error(state.feedError || 'no candidates')
  const real = new Set(await isPumpCoin([...found.keys()]))
  state.rejected = found.size - real.size
  state.rejectedSample = [...found.keys()].filter(m => !real.has(m)).slice(0, 8).map(m => ({ mint: m, symbol: found.get(m).tok.symbol }))
  // SOL price from the pools themselves (USD price / SOL price), in case the price lookup comes back empty
  const ratios = [...found.values()].map(({ p }) => num(p.attributes.base_token_price_usd) / num(p.attributes.base_token_price_native_currency)).filter(x => x > 1 && x < 10_000).sort((a, b) => a - b)
  if (ratios.length && !state.solUsd) state.solUsd = ratios[Math.floor(ratios.length / 2)]
  const picked = [...found.values()].filter(x => real.has(x.tok.address))
    .sort((x, y) => num(y.p.attributes.volume_usd?.h24) - num(x.p.attributes.volume_usd?.h24)).slice(0, RULES.max)
  state.feed = failed && state.feed.size ? new Set([...state.feed, ...picked.map(x => x.tok.address)].slice(0, RULES.max)) : new Set(picked.map(x => x.tok.address))
  for (const { p, tok } of picked) if (!listed().includes(tok.address)) state.coins.set(tok.address, poolCoin(p, tok, state.coins.get(tok.address)))
  for (const m of [...state.coins.keys()]) if (!keep().has(m)) state.coins.delete(m)
  state.feedAt = Date.now(); state.feedError = failed ? `${failed} of ${pages * 2} pages failed, kept what loaded` : null
}

// Five-minute candles, closes only, scaled to 0..1 so the deck shows the shape and nothing else
const MIN_POINTS = 12
async function refreshChart(c) {
  if (!c.poolId) return
  const closes = async agg => {
    const o = await gt(`/pools/${c.poolId}/ohlcv/minute?aggregate=${agg}&limit=96&currency=usd`)
    return (o?.data?.attributes?.ohlcv_list || []).map(r => [r[0], num(r[4])]).filter(x => x[1] > 0).sort((a, b) => a[0] - b[0]).map(x => x[1])
  }
  // five-minute candles; young coins without enough of them get one-minute candles instead
  const young = c.createdAt && Date.now() - c.createdAt < 8 * 3600e3
  let v = await closes(young ? 1 : 5)
  if (!young && v.length < MIN_POINTS) v = await closes(1)
  c.chartAt = Date.now()
  if (v.length < 2) return
  const lo = Math.min(...v), hi = Math.max(...v), d = hi - lo || 1
  c.chart = v.map(x => +((x - lo) / d).toFixed(4))
}

// Snapshot of coins and charts, so a restart picks up where it left off instead of re-fetching every chart
const SNAP = path.join(DATA_DIR, 'snapshot.json')
try {
  const snap = JSON.parse(fs.readFileSync(SNAP, 'utf8'))
  if (Date.now() - snap.at < 6 * 3600e3) { for (const c of snap.coins) state.coins.set(c.mint, c); state.feed = new Set(snap.feed); state.solUsd = snap.solUsd || 0 }
} catch {}
setInterval(() => fs.writeFile(SNAP, JSON.stringify({ at: Date.now(), coins: [...state.coins.values()], feed: [...state.feed], solUsd: state.solUsd }), () => {}), 60_000)

let busy = false, lastTokens = 0, lastFeed = 0
async function loop() {
  if (busy) return
  busy = true
  try {
    // feed every 3 minutes; after a failure, try again in about a minute
    if (FEED && Date.now() - lastFeed > 180_000) {
      lastFeed = Date.now()
      await refreshFeed().catch(e => { state.feedError = e.message; lastFeed = Date.now() - 120_000; console.warn('feed', e.message) })
    }
    if (Date.now() - lastTokens > 30_000) { lastTokens = Date.now(); await refreshTokens().catch(e => { state.error = e.message }) }
    // charts: anything never drawn first, then the stalest, at most every few minutes per coin
    const due = [...state.coins.values()].filter(c => Date.now() - (c.chartAt || 0) > (ONLY_LAUNCHES && Date.now() - (c.createdAt || 0) < 864e5 ? 60_000 : cg.mode === 'pro' ? 300_000 : 900_000)).sort((a, b) => ((a.chartAt ? 1 : 0) - (b.chartAt ? 1 : 0)) || ((a.chartAt || 0) - (b.chartAt || 0)) || ((b.mcUsd || 0) - (a.mcUsd || 0))).slice(0, cg.mode === 'pro' ? 12 : 2)
    for (const c of due) await refreshChart(c).catch(e => { state.error = e.message })
    state.updated = Date.now(); state.error = null
  } catch (e) { state.error = e.message; console.warn('loop', e.message) }
  busy = false
}

// ---------- API
// The deck: identity and chart shape only. No price, market cap, volume or change.
app.get('/api/deck', (req, res) => {
  let coins = ONLY_LAUNCHES
    ? launches.filter(l => state.coins.has(l.mint) && !BLOCK.has(l.mint)).map(l => pubCoin(state.coins.get(l.mint)))
    : [...state.coins.values()].filter(c => c.chart?.length >= MIN_POINTS).map(pubCoin)
  const off = OFFICIAL && state.coins.get(OFFICIAL)
  if (off) coins = [{ ...pubCoin(off), official: true }, ...coins.filter(c => c.mint !== OFFICIAL)]
  res.json({ updated: state.updated, coins })
})

// Stats for one coin. The app asks for these only for coins you hold.
app.get('/api/stats/:mint', (req, res) => {
  if (limited('stats:' + ip(req), 120, 60_000)) return res.status(429).json({ error: 'rate limited' })
  const c = state.coins.get(req.params.mint)
  if (B58.test(req.params.mint) && asked.size < 5000) asked.set(req.params.mint, Date.now())
  if (!c) return res.status(404).json({ error: 'not found' })
  res.json({
    mint: c.mint, priceUsd: c.priceUsd, mcUsd: c.mcUsd, vol24: c.vol24, chg1: c.chg1, chg24: c.chg24,
    buys24: c.buys24, sells24: c.sells24, createdAt: c.createdAt, graduated: !/pump-?fun$/i.test(c.dex || ''),
    solUsd: state.solUsd, pricedAt: c.pricedAt,
  })
})

const pubCoin = c => ({ mint: c.mint, name: c.name, symbol: c.symbol, image: c.mint === OFFICIAL ? '/pfp.png' : c.image || c.dsImage ? '/img/' + c.mint : '', chart: c.chart || [], ...tallyOf(c.mint),
  launched: launches.some(l => l.mint === c.mint) })

// One coin by address, for the coin page. Identity, chart shape and tallies only: numbers stay behind /api/stats.
// Unknown coins are looked up once, and only real Pump.fun coins are added.
app.get('/api/coin/:mint', async (req, res) => {
  const m = req.params.mint
  if (!B58.test(m) || BLOCK.has(m)) return res.status(404).json({ error: 'not found' })
  let c = state.coins.get(m)
  if (!c) {
    if (limited('lookup:' + ip(req), 20, 60_000)) return res.status(429).json({ error: 'rate limited' })
    try {
      if (!(await isPumpCoin([m])).length) return res.status(404).json({ error: 'Not a Pump.fun coin' })
      asked.set(m, Date.now()); lastTokens = 0
      await refreshTokens(); c = state.coins.get(m)
      if (c && !c.chart) await refreshChart(c).catch(() => {})
    } catch (e) { return res.status(502).json({ error: 'Lookup failed, try again' }) }
  }
  if (!c) return res.status(404).json({ error: 'not found' })
  res.json(pubCoin(c))
})

// Most liked / most saved / newest launches on Hodlr
app.get('/api/top', (req, res) => {
  const all = [...state.coins.values()].filter(c => ONLY_LAUNCHES || c.chart?.length >= MIN_POINTS).map(pubCoin)
  res.json({
    liked: [...all].filter(c => c.likes).sort((a, b) => b.likes - a.likes).slice(0, 24),
    saved: [...all].filter(c => c.saves).sort((a, b) => b.saves - a.saves).slice(0, 24),
    launches: launches.slice(0, 24).map(l => ({ ...l, ...(state.coins.get(l.mint) ? pubCoin(state.coins.get(l.mint)) : tallyOf(l.mint)) })),
    totals: Object.values(tallies).reduce((a, t) => ({ likes: a.likes + (t.r || 0), nahs: a.nahs + (t.l || 0), saves: a.saves + (t.u || 0) }), { likes: 0, nahs: 0, saves: 0 }),
  })
})

// ---------- launching
// Metadata goes to Pump.fun's own IPFS upload first (what pump.fun itself uses), and is hosted here if that fails.
const xLink = v => {
  v = String(v || '').trim(); if (!v) return ''
  if (!/^https?:\/\//i.test(v)) v = 'https://' + v
  try {
    const u = new URL(v), h = u.hostname.toLowerCase().replace(/^(www|mobile|m)\./, ''), p = u.pathname.replace(/\/+$/, '')
    if ((h === 'x.com' || h === 'twitter.com') && /^\/[A-Za-z0-9_]/.test(p)) return ('https://x.com' + p).slice(0, 200)
  } catch {}
  return null
}
const base = req => (process.env.BASE_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers.host}`).replace(/\/$/, '')
app.post('/api/metadata', express.json({ limit: '4mb' }), async (req, res) => {
  if (limited('meta:' + ip(req), 10, 3600_000)) return res.status(429).json({ error: 'Too many uploads, try again later' })
  const b = req.body || {}
  const name = String(b.name || '').trim().slice(0, 32), symbol = String(b.symbol || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10)
  if (!name || !symbol) return res.status(400).json({ error: 'Name and ticker are required' })
  if (!B58.test(b.mint || '')) return res.status(400).json({ error: 'Missing coin address' })
  const m = /^data:(image\/(png|jpeg|gif|webp));base64,(.+)$/.exec(b.image || '')
  if (!m) return res.status(400).json({ error: 'Add an image: PNG, JPG, GIF or WEBP' })
  const image = Buffer.from(m[3], 'base64'), mime = m[1]
  if (image.length > 2_000_000) return res.status(400).json({ error: 'Image must be under 2 MB' })
  const twitter = xLink(b.twitter)
  if (twitter === null) return res.status(400).json({ error: 'The X link has to be an x.com or twitter.com link' })
  const description = String(b.description || '').trim().slice(0, 500), website = `${base(req)}/coin/${b.mint}`
  // 1. Pump.fun's IPFS upload
  try {
    const fd = new FormData()
    fd.append('file', new Blob([image], { type: mime }), 'image.' + m[2])
    for (const [k, v] of Object.entries({ name, symbol, description, twitter, telegram: '', website, showName: 'true' })) fd.append(k, v)
    const r = await fetch('https://pump.fun/api/ipfs', { method: 'POST', body: fd, signal: AbortSignal.timeout(20_000) })
    const j = r.ok ? await r.json() : null
    if (j?.metadataUri) return res.json({ uri: j.metadataUri, image: j.metadata?.image || '', host: 'ipfs' })
  } catch {}
  // 2. hosted here, only with a persistent disk (DATA_DIR), so a coin's image and details never vanish on a redeploy
  if (!process.env.DATA_DIR) return res.status(502).json({ error: 'Could not upload the image to Pump.fun. Nothing was launched, try again in a minute.' })
  const id = crypto.randomBytes(9).toString('base64url'), dir = path.join(DATA_DIR, 'meta')
  fs.writeFileSync(path.join(dir, id + '.img'), image)
  const meta = { name, symbol, description, image: `${base(req)}/m/${id}.img`, showName: true, createdOn: base(req), twitter: twitter || undefined, website, _mime: mime }
  fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify(meta))
  res.json({ uri: `${base(req)}/m/${id}.json`, image: meta.image, host: 'hodlr' })
})
// Coin images through Hodlr: a coin's own image is often on ipfs.io, which is slow and fails a lot, so try several
// gateways plus DexScreener's copy, keep the first real image on disk, and serve it from here with a long cache.
const IMG_DIR = path.join(DATA_DIR, 'img'); fs.mkdirSync(IMG_DIR, { recursive: true })
const GATEWAYS = ['https://ipfs.io/ipfs/', 'https://dweb.link/ipfs/', 'https://gateway.pinata.cloud/ipfs/', 'https://w3s.link/ipfs/', 'https://4everland.io/ipfs/']
const imgMiss = new Map(), imgBusy = new Map()
function imgSources(c) {
  const out = []
  for (const u of [c.image, c.dsImage]) {
    if (!/^https:\/\//.test(u || '')) continue
    const cid = /\/ipfs\/([A-Za-z0-9]{40,})/.exec(u)?.[1] || /^https:\/\/([a-z0-9]{50,})\.ipfs\./.exec(u)?.[1]
    if (cid) GATEWAYS.forEach(g => out.push(g + cid)); else out.push(u)
  }
  return [...new Set(out)]
}
async function grabImage(c) {
  for (const u of imgSources(c)) {
    try {
      const r = await fetch(u, { headers: { 'user-agent': 'hodlr/1.0', accept: 'image/*' }, signal: AbortSignal.timeout(8000), redirect: 'follow' })
      const type = (r.headers.get('content-type') || '').split(';')[0]
      if (!r.ok || !/^image\/(png|jpeg|jpg|gif|webp|avif|svg\+xml)$/.test(type)) continue
      const buf = Buffer.from(await r.arrayBuffer())
      if (buf.length < 64 || buf.length > 4_000_000) continue
      fs.writeFileSync(path.join(IMG_DIR, c.mint + '.bin'), buf); fs.writeFileSync(path.join(IMG_DIR, c.mint + '.type'), type)
      return true
    } catch {}
  }
  return false
}
app.get('/img/:mint', async (req, res) => {
  const mint = req.params.mint
  if (!B58.test(mint)) return res.sendStatus(404)
  const file = path.join(IMG_DIR, mint + '.bin')
  const send = () => { res.set('cache-control', 'public, max-age=86400').type(fs.readFileSync(path.join(IMG_DIR, mint + '.type'), 'utf8')); res.sendFile(file) }
  if (fs.existsSync(file)) return send()
  const c = state.coins.get(mint) || launches.find(l => l.mint === mint)
  if (!c || Date.now() - (imgMiss.get(mint) || 0) < 600_000) return res.set('cache-control', 'public, max-age=600').sendStatus(404)
  if (!imgBusy.has(mint)) imgBusy.set(mint, grabImage({ ...c, mint }).finally(() => imgBusy.delete(mint)))
  if (await imgBusy.get(mint)) return send()
  imgMiss.set(mint, Date.now()); res.set('cache-control', 'public, max-age=600').sendStatus(404)
})
app.get('/m/:file', (req, res) => {
  const f = /^([A-Za-z0-9_-]{6,20})\.(json|img)$/.exec(req.params.file)
  if (!f) return res.status(404).end()
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'meta', f[1] + '.json'), 'utf8'))
    res.set('cache-control', 'public, max-age=31536000, immutable')
    if (f[2] === 'json') { const { _mime, ...pub } = meta; return res.json(pub) }
    res.type(meta._mime).send(fs.readFileSync(path.join(DATA_DIR, 'meta', f[1] + '.img')))
  } catch { res.status(404).end() }
})
// The app reports a confirmed launch; it is recorded only once the coin is on Pump.fun on-chain
app.post('/api/launched', async (req, res) => {
  const { mint, sig, name, symbol, image, creator } = req.body || {}
  if (![mint, creator].every(v => B58.test(v || ''))) return res.status(400).json({ error: 'bad request' })
  let ok = false
  for (let i = 0; i < 6 && !ok; i++) { verified.delete(mint); ok = (await isPumpCoin([mint]).catch(() => [])).length > 0; if (!ok) await wait(2000) }
  if (!ok) return res.status(400).json({ error: 'Coin not found on Pump.fun yet' })
  if (!launches.some(l => l.mint === mint)) {
    launches.unshift({ mint, sig: String(sig || '').slice(0, 100), name: String(name || '').slice(0, 32), symbol: String(symbol || '').slice(0, 10),
      image: /^https:\/\//.test(image || '') ? String(image).slice(0, 300) : '', creator, at: Date.now() })
    saveLaunches()
  }
  seedLaunches(); const sc = state.coins.get(mint); if (sc) sc.chartAt = 0
  lastTokens = 0
  res.json({ ok: true })
})

// One tally per visitor, coin and direction per day. r = like (sent after a buy confirms), l = nah, u = save.
app.post('/api/swipe', (req, res) => {
  const { mint, dir } = req.body || {}
  if (!state.coins.has(mint) || !['r', 'l', 'u'].includes(dir)) return res.status(400).json({ error: 'bad request' })
  if (limited('swipe:' + ip(req), 60, 60_000)) return res.status(429).json({ error: 'rate limited' })
  const day = new Date().toISOString().slice(0, 10), key = `${ip(req)}|${mint}|${dir}`
  if (voted.get(key) !== day) {
    if (voted.size > 100_000) voted.clear()
    voted.set(key, day)
    const t = (tallies[mint] ||= {}); t[dir] = (t[dir] || 0) + 1; tallyDirty = true
  }
  res.json(tallyOf(mint))
})

app.get('/api/status', (req, res) => res.json({
  listed: listed().length, feed: FEED ? state.feed.size : 'off', feedSource: state.feedSource, chartData: { source: cg.mode === 'free' ? 'geckoterminal (free)' : 'coingecko ' + cg.mode, plan: cg.plan, rpm: cg.rpm || 30, error: cg.error }, pumpError: state.pumpError, rules: RULES, rejectedNotPump: state.rejected, rejectedSample: state.rejectedSample || [], feedAt: state.feedAt, feedError: state.feedError,
  tracked: state.coins.size, charted: [...state.coins.values()].filter(c => c.chart).length,
  solUsd: state.solUsd, updated: state.updated, error: state.error,
}))

// RPC proxy: only the read and send methods the app needs
const RPC_ALLOW = new Set(['getLatestBlockhash', 'sendTransaction', 'getAccountInfo', 'getMultipleAccounts', 'getSignatureStatuses',
  'getBalance', 'getTokenAccountsByOwner', 'getParsedTokenAccountsByOwner', 'getEpochInfo', 'getSlot', 'simulateTransaction',
  'getMinimumBalanceForRentExemption', 'getFeeForMessage', 'getTokenAccountBalance', 'getRecentPrioritizationFees',
  'getBlockHeight', 'isBlockhashValid', 'getGenesisHash', 'getVersion'])
app.post('/api/rpc', async (req, res) => {
  if (limited('rpc:' + ip(req), 600, 60_000)) return res.status(429).json({ error: 'rate limited' })
  const calls = Array.isArray(req.body) ? req.body : [req.body]
  if (!calls.length || calls.length > 50 || calls.some(c => !RPC_ALLOW.has(c?.method))) return res.status(400).json({ error: 'method not allowed' })
  try {
    const r = await fetch(RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req.body) })
    res.status(r.status).type('application/json').send(await r.text())
  } catch (e) { res.status(502).json({ error: e.message }) }
})

app.get('/healthz', (req, res) => res.json({ ok: true, coins: state.coins.size }))

app.use(express.static(path.join(root, 'dist'), { index: 'index.html', maxAge: '1h' }))
app.get(/^\/(?!api|m\/).*/, (req, res) => res.sendFile(path.join(root, 'dist', 'index.html')))

app.listen(PORT, () => {
  console.log(`hodlr on :${PORT}, ${listed().length} hand-picked coins, live feed ${FEED ? 'on' : 'off'}`)
  if (!process.env.RPC_URL) console.warn('RPC_URL not set: using the public mainnet RPC, which is slow and rate limited')
})
setupCoinGecko().catch(e => { cg.error = e.message }).finally(() => { console.log('chart data:', cg.mode, cg.plan || '', cg.rpm || ''); loop(); setInterval(loop, 7000) })
