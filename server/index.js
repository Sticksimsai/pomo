// Pomo server: serves the app, keeps a live deck of Pump.fun coins and proxies RPC so the key stays private.
// Coins come from two places: the hand-picked list (always shown) and a live Pump.fun feed. Every feed coin is checked
// on-chain: its bonding-curve account must exist and belong to the Pump.fun program, so look-alike tokens never get in.
// The deck endpoint sends only the chart shape (scaled 0..1, no prices). Numbers come from /api/stats, which the app
// calls once you are in a coin.
import express from 'express'
import fs from 'node:fs'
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
const listed = () => [...new Set([...LIST, ...csv(process.env.POMO_LIST)])]
const BLOCK = new Set(csv(process.env.POMO_BLOCK))
const connection = new Connection(RPC_URL, 'confirmed')

// Live feed rules. FEED=off shows only the hand-picked list.
const FEED = process.env.FEED !== 'off'
const RULES = {
  minVol24: +process.env.FEED_MIN_VOL || 25_000,   // USD traded in the last 24h
  minMc: +process.env.FEED_MIN_MC || 15_000,       // USD market cap
  minAgeMin: +process.env.FEED_MIN_AGE || 30,      // minutes since the coin's pool was created
  max: +process.env.FEED_MAX || 40,                // coins in the deck from the feed
}

const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '200kb' }))

const hits = new Map()
const limited = (key, max, ms) => {
  const now = Date.now(), h = (hits.get(key) || []).filter(t => now - t < ms)
  h.push(now); hits.set(key, h)
  if (hits.size > 20_000) hits.clear()
  return h.length > max
}
const ip = req => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim()

// ---------- GeckoTerminal (free, no key, about 30 calls a minute per IP), so calls are spaced out
const GT = 'https://api.geckoterminal.com/api/v2/networks/solana'
let gtAt = 0
const wait = ms => new Promise(r => setTimeout(r, ms))
async function gt(p, tries = 2) {
  for (let i = 0; i < tries; i++) {
    const gap = 3200 - (Date.now() - gtAt)
    if (gap > 0) await wait(gap)
    gtAt = Date.now()
    const r = await fetch(GT + p, { headers: { accept: 'application/json', 'user-agent': 'pomo/1.0' }, signal: AbortSignal.timeout(12_000) })
    if (r.ok) return r.json()
    if (r.status !== 429 || i === tries - 1) throw new Error('geckoterminal ' + r.status)
    await wait(9000)
  }
}
const num = v => Number(v) || 0

const state = { coins: new Map(), feed: new Set(), solUsd: 0, updated: 0, error: null, feedAt: 0, feedError: null, rejected: 0 }
const asked = new Map() // mint -> last time someone holding it asked for stats, so those prices stay fresh
const keep = () => new Set([...listed(), ...state.feed, ...[...asked].filter(([, t]) => Date.now() - t < 5 * 60_000).map(([m]) => m)].filter(m => !BLOCK.has(m)))

// ---------- swipe tallies: likes (counted once a buy confirms), nahs and saves.
// Kept in memory and saved to a small file. On Render the file resets on each deploy unless a disk is attached (TALLY_FILE).
const TALLY_FILE = process.env.TALLY_FILE || path.join(root, 'data', 'tallies.json')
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

// Fresh prices for the hand-picked coins and for any coin someone is holding
async function refreshTokens() {
  const ok = keep()
  for (const m of [...state.coins.keys()]) if (!ok.has(m)) state.coins.delete(m)
  const mints = [...new Set([...listed(), ...[...asked].filter(([, t]) => Date.now() - t < 5 * 60_000).map(([m]) => m)])].filter(m => !BLOCK.has(m))
  for (let i = 0; i < mints.length; i += 30) {
    const j = await gt(`/tokens/multi/${mints.slice(i, i + 30).join(',')}?include=top_pools`)
    const pools = new Map((j.included || []).filter(x => x.type === 'pool').map(x => [x.id, x]))
    for (const t of j.data || []) {
      const a = t.attributes, mint = a.address
      if (!mints.includes(mint)) continue
      const top = (t.relationships?.top_pools?.data || []).map(p => pools.get(p.id)).filter(Boolean)
      // prefer the coin's own Pump.fun market (curve or PumpSwap) for the chart
      const pool = top.find(p => /pump/i.test(p.relationships?.dex?.data?.id || '')) || top[0]
      const prev = state.coins.get(mint) || {}
      state.coins.set(mint, {
        ...prev, mint, name: a.name, symbol: a.symbol,
        image: a.image_url && !/missing/.test(a.image_url) ? a.image_url : '',
        priceUsd: num(a.price_usd), mcUsd: num(a.market_cap_usd) || num(a.fdv_usd), vol24: num(a.volume_usd?.h24),
        // with no pool listed, fall back to the coin's canonical PumpSwap pool
        poolId: pool?.attributes?.address || prev.poolId || canonicalPumpPoolPda(new PublicKey(mint)).toBase58(),
        dex: pool?.relationships?.dex?.data?.id || prev.dex || 'pumpswap',
        createdAt: Date.parse(pool?.attributes?.pool_created_at) || prev.createdAt || 0,
        chg24: num(pool?.attributes?.price_change_percentage?.h24), chg1: num(pool?.attributes?.price_change_percentage?.h1),
        buys24: num(pool?.attributes?.transactions?.h24?.buys), sells24: num(pool?.attributes?.transactions?.h24?.sells),
        pricedAt: Date.now(),
      })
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
async function refreshFeed() {
  const found = new Map()
  let failed = 0
  for (const dex of ['pump-fun', 'pumpswap']) {
    for (const page of [1, 2]) {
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
  state.feedAt = Date.now(); state.feedError = failed ? `${failed} of 4 pages failed, kept what loaded` : null
}

// Five-minute candles, closes only, scaled to 0..1 so the deck shows the shape and nothing else
async function refreshChart(c) {
  if (!c.poolId) return
  const o = await gt(`/pools/${c.poolId}/ohlcv/minute?aggregate=5&limit=96&currency=usd`)
  const closes = (o?.data?.attributes?.ohlcv_list || []).map(r => [r[0], num(r[4])]).filter(x => x[1] > 0).sort((a, b) => a[0] - b[0]).map(x => x[1])
  if (closes.length < 2) return
  const lo = Math.min(...closes), hi = Math.max(...closes), d = hi - lo || 1
  c.chart = closes.map(v => +((v - lo) / d).toFixed(4))
  c.chartAt = Date.now()
}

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
    if (Date.now() - lastTokens > 30_000) { lastTokens = Date.now(); await refreshTokens() }
    // charts: anything never drawn first, then the stalest, at most every few minutes per coin
    const due = [...state.coins.values()].filter(c => Date.now() - (c.chartAt || 0) > 300_000).sort((a, b) => (a.chartAt || 0) - (b.chartAt || 0)).slice(0, 2)
    for (const c of due) await refreshChart(c).catch(e => { state.error = e.message })
    state.updated = Date.now(); state.error = null
  } catch (e) { state.error = e.message; console.warn('loop', e.message) }
  busy = false
}

// ---------- API
// The deck: identity and chart shape only. No price, market cap, volume or change.
app.get('/api/deck', (req, res) => {
  const coins = [...state.coins.values()].filter(c => c.chart?.length > 1)
    .map(c => ({ mint: c.mint, name: c.name, symbol: c.symbol, image: c.image, chart: c.chart, ...tallyOf(c.mint) }))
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
  listed: listed().length, feed: FEED ? state.feed.size : 'off', rules: RULES, rejectedNotPump: state.rejected, rejectedSample: state.rejectedSample || [], feedAt: state.feedAt, feedError: state.feedError,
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
app.get(/^\/(?!api).*/, (req, res) => res.sendFile(path.join(root, 'dist', 'index.html')))

app.listen(PORT, () => {
  console.log(`pomo on :${PORT}, ${listed().length} hand-picked coins, live feed ${FEED ? 'on' : 'off'}`)
  if (!process.env.RPC_URL) console.warn('RPC_URL not set: using the public mainnet RPC, which is slow and rate limited')
})
loop(); setInterval(loop, 7000)
