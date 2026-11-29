// Shared state and helpers for every page: coins, bags, charts, toasts, wallet, trades.
import * as chain from './chain.js'
export { chain }

export const $ = s => document.querySelector(s)
export const $$ = s => [...document.querySelectorAll(s)]
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
export const sleep = ms => new Promise(r => setTimeout(r, ms))
export const RM = matchMedia('(prefers-reduced-motion:reduce)').matches
export const G = '#2bff88'
export const SIZES = [0.1, 0.25, 0.5, 1]

export const fmt$ = v => !v ? '–' : v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? '$' + (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? '$' + (v / 1e3).toFixed(1) + 'K' : '$' + v.toFixed(0)
export const pct = v => (v >= 0 ? '+' : '') + v.toFixed(1) + '%'
export const cls = v => v >= 0 ? 'up' : 'dn'
export const ago = t => { if (!t) return '–'; const m = (Date.now() - t) / 6e4; return m < 1 ? 'now' : m < 60 ? Math.round(m) + 'm' : m < 1440 ? (m / 60).toFixed(1) + 'h' : (m / 1440).toFixed(1) + 'd' }
export const short = a => a.slice(0, 4) + '…' + a.slice(-4)
export const kfmt = n => n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n || 0)

export const ICON = {
  r: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7.5-4.6-9.6-9.3C1 8.4 3 4.5 6.8 4.5c2.2 0 3.6 1.2 5.2 3 1.6-1.8 3-3 5.2-3 3.8 0 5.8 3.9 4.4 7.2C19.5 16.4 12 21 12 21z"/></svg>',
  l: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  u: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linejoin="round"><path d="M6 3.5h12v17l-6-4.2-6 4.2z"/></svg>',
  lock: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="9" width="12" height="8" rx="2"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/></svg>',
  copy: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="9.5" height="9.5" rx="2.2"/><path d="M13 7V5.7A2.2 2.2 0 0 0 10.8 3.5H5.7A2.2 2.2 0 0 0 3.5 5.7v5.1A2.2 2.2 0 0 0 5.7 13H7"/></svg>',
  x: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M17.8 3h3.1l-6.8 7.7L22 21h-6.2l-4.9-6.4L5.3 21H2.2l7.3-8.3L2 3h6.4l4.4 5.8zm-1.1 16.2h1.7L7.4 4.7H5.6z"/></svg>',
}

// ---------- state shared by every page
export const S = { coins: [], loaded: false, size: 0.25, bal: 0, busy: false, revealed: null }
export let bags = {}, saved = {}, activity = []
try {
  bags = JSON.parse(localStorage.getItem('pomo.bags') || '{}')
  saved = JSON.parse(localStorage.getItem('pomo.saved') || '{}')
  activity = JSON.parse(localStorage.getItem('pomo.activity') || '[]')
  S.size = +localStorage.getItem('pomo.size') || 0.25
} catch {}
export const store = () => {
  try {
    localStorage.setItem('pomo.bags', JSON.stringify(bags)); localStorage.setItem('pomo.saved', JSON.stringify(saved))
    localStorage.setItem('pomo.activity', JSON.stringify(activity.slice(0, 200)))
  } catch {}
}
export const log = e => { activity.unshift({ ...e, t: Date.now() }); store() }
export const stats = new Map() // mint -> latest stats, only fetched for coins you hold
export const extra = new Map() // coins opened by address that are not in the deck
export const byMint = m => S.coins.find(c => c.mint === m) || extra.get(m) || bags[m] || saved[m]

// tiny event bus so pages can redraw when bags, wallet or coins change
const subs = {}
export const on = (ev, f) => (subs[ev] ||= []).push(f)
export const emit = (ev, x) => (subs[ev] || []).forEach(f => f(x))

// ---------- toasts
export function toast(t, o = {}) {
  const box = $('#toasts'), d = document.createElement('div')
  d.className = 'toast ' + (o.err ? 'err' : '')
  d.innerHTML = `<span>${esc(t)}</span>${o.href ? `<a href="${esc(o.href)}" target="_blank" rel="noopener">View</a>` : ''}`
  box.appendChild(d); while (box.children.length > 3) box.firstChild.remove()
  setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 260) }, o.ms || (o.href ? 6000 : 2600))
}
export const errMsg = e => {
  const m = String(e?.message || e || '')
  if (/reject|denied|cancel/i.test(m)) return 'Cancelled in your wallet'
  if (/insufficient|0x1\b/i.test(m)) return 'Not enough SOL for that'
  if (/slippage|TooMuchSol|TooLittle|0x1772|6002|6003/i.test(m)) return 'Price moved too fast. Try again.'
  return m.slice(0, 160) || 'Something went wrong'
}
export const copy = (t, label = 'Copied') => navigator.clipboard?.writeText(t).then(() => toast(label), () => toast('Could not copy', { err: true }))

// ---------- charts: shape only, no axis, no numbers
let gid = 0
export function chartSVG(c, W, H, o = {}) {
  const v = c.chart || [], n = v.length
  if (n < 2) return o.empty ? `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true"><line x1="14" x2="${W - 14}" y1="${H * .62}" y2="${H * .62}" stroke="${G}" stroke-width="3" stroke-dasharray="2 8" stroke-linecap="round" opacity=".6"/><circle cx="${W - 14}" cy="${H * .62}" r="5.5" fill="${G}"/></svg>` : ''
  const pad = o.pad ?? 14, top = o.top ?? 18, bot = o.bot ?? 26
  const X = i => pad + i / (n - 1) * (W - pad * 2), Y = y => top + (1 - y) * (H - top - bot)
  const pts = v.map((y, i) => [X(i), Y(y)])
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`
  }
  const [lx, ly] = pts[n - 1], id = 'g' + (gid++)
  const sw = o.thin ? 2 : 3
  return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${G}" stop-opacity=".26"/><stop offset="1" stop-color="${G}" stop-opacity="0"/></linearGradient></defs>
  ${o.grid === false ? '' : [1, 2, 3].map(k => `<line x1="0" x2="${W}" y1="${(top + k * (H - top - bot) / 4).toFixed(0)}" y2="${(top + k * (H - top - bot) / 4).toFixed(0)}" stroke="#fff" stroke-opacity=".05"/>`).join('')}
  <path d="${d} L${lx.toFixed(1)},${H} L${pts[0][0].toFixed(1)},${H}Z" fill="url(#${id})"/>
  <path d="${d}" fill="none" stroke="${G}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
  ${o.dot === false ? '' : `<circle cx="${lx}" cy="${ly}" r="${o.thin ? 3.5 : 5.5}" fill="${G}"/>${RM || o.thin ? '' : `<circle cx="${lx}" cy="${ly}" r="6" fill="none" stroke="${G}" stroke-width="2"><animate attributeName="r" values="6;18" dur="1.6s" repeatCount="indefinite"/><animate attributeName="opacity" values="1;0" dur="1.6s" repeatCount="indefinite"/></circle>`}`}</svg>`
}
export const drawCharts = (root, o = {}) => root.querySelectorAll('[data-chart]').forEach(box => {
  const c = byMint(box.dataset.chart); if (!c) return
  box.innerHTML = chartSVG(c, box.clientWidth || 300, box.clientHeight || 120, { ...o, ...(box.dataset.thin ? { thin: 1, grid: false, top: 6, bot: 6, pad: 4 } : {}) })
})

export const pfp = (c, cls = 'pf') => `<span class="${cls}">${c.image ? `<img src="${esc(c.image)}" alt="" draggable="false" referrerpolicy="no-referrer" loading="lazy">` : esc((c.symbol || '?').slice(0, 2))}</span>`
export const idRow = c => `<div class="id">${pfp(c)}<div><h2>${esc(c.name)}</h2><span class="tk">$${esc(c.symbol)}</span></div></div>`
export const tallyHTML = c => `<div class="tally" data-tally="${esc(c.mint)}">
  <span class="tb like" title="Likes"><i>${ICON.r}</i>${kfmt(c.likes)}</span>
  <span class="tb nah" title="Nahs"><i>${ICON.l}</i>${kfmt(c.nahs)}</span>
  ${c.saves ? `<span class="tb save" title="Saves"><i>${ICON.u}</i>${kfmt(c.saves)}</span>` : ''}${c.launched ? '<span class="tb new">launched on pomo</span>' : ''}</div>`

// community tallies: likes count once a buy confirms, nahs and saves straight away
export function tally(mint, dir) {
  fetch('/api/swipe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mint, dir }) })
    .then(r => r.ok ? r.json() : null).then(t => {
      if (!t) return
      const c = byMint(mint); if (c) Object.assign(c, t)
      $$(`[data-tally="${CSS.escape(mint)}"]`).forEach(box => { box.outerHTML = tallyHTML(c) })
      $$(`[data-tally="${CSS.escape(mint)}"] .tb.${{ r: 'like', l: 'nah', u: 'save' }[dir]}`).forEach(b => b.classList.add('pop'))
    }).catch(() => {})
}

// ---------- numbers (only for coins you hold)
export async function getStats(mint) {
  try {
    const r = await fetch('/api/stats/' + mint); if (!r.ok) return stats.get(mint)
    const s = await r.json(); stats.set(mint, s); return s
  } catch { return stats.get(mint) }
}
export function bagNums(mint) {
  const b = bags[mint], s = stats.get(mint)
  if (!b || !s) return null
  const pnl = b.entryUsd && s.priceUsd ? (s.priceUsd / b.entryUsd - 1) * 100 : 0
  const valSol = s.solUsd ? b.tokens * s.priceUsd / s.solUsd : 0
  return { pnl, valSol, s, b }
}
export function statsGrid(s) {
  return `<div class="grid mono">
      <div><small>Market cap</small><b>${fmt$(s.mcUsd)}</b></div>
      <div><small>Vol 24h</small><b>${fmt$(s.vol24)}</b></div>
      <div><small>1h</small><b class="${cls(s.chg1)}">${pct(s.chg1)}</b></div>
      <div><small>24h</small><b class="${cls(s.chg24)}">${pct(s.chg24)}</b></div>
      <div><small>Buys / sells 24h</small><b>${s.buys24} / ${s.sells24}</b></div>
      <div><small>Age</small><b>${ago(s.createdAt)}</b></div>
    </div>`
}
export const linksHTML = (mint, o = {}) => `<div class="links"><button type="button" data-copy="${esc(mint)}">${ICON.copy}${esc(short(mint))}</button>${o.share ? `<button type="button" data-share="${esc(mint)}">${ICON.x}Post</button>` : ''}<a href="https://pump.fun/coin/${esc(mint)}" target="_blank" rel="noopener">Pump.fun</a><a href="https://solscan.io/token/${esc(mint)}" target="_blank" rel="noopener">Solscan</a></div>`

// ---------- trades
export async function buyCoin(c, sol, onStatus) {
  const sig = await chain.buy(c.mint, sol, onStatus)
  let tb = { raw: '0', ui: 0 }
  for (let i = 0; i < 6 && tb.raw === '0'; i++) { tb = await chain.tokenBalance(c.mint).catch(() => tb); if (tb.raw === '0') await sleep(1500) }
  const s = await getStats(c.mint)
  const entryUsd = tb.ui && s?.solUsd ? sol * s.solUsd / tb.ui : s?.priceUsd || 0
  const prev = bags[c.mint]
  bags[c.mint] = { mint: c.mint, name: c.name, symbol: c.symbol, image: c.image, chart: c.chart,
    sol: +((prev?.sol || 0) + sol).toFixed(3), tokens: tb.ui,
    entryUsd: prev && tb.ui ? (prev.entryUsd * prev.tokens + entryUsd * (tb.ui - prev.tokens)) / tb.ui : entryUsd, t: Date.now() }
  delete saved[c.mint]; log({ type: 'buy', mint: c.mint, symbol: c.symbol, sol, sig }); store(); tally(c.mint, 'r')
  refreshBal(); emit('bags')
  toast(`You're in $${c.symbol}`, { href: 'https://solscan.io/tx/' + sig })
  return sig
}
export async function sellCoin(mint, onStatus) {
  const b = bags[mint]; if (!b) return
  if (!chain.address()) { openWallet(); return }
  const tb = await chain.tokenBalance(mint)
  if (tb.raw === '0') { delete bags[mint]; store(); emit('bags'); toast(`No $${b.symbol} left in this wallet`); return true }
  const n = bagNums(mint)
  const sig = await chain.sell(mint, tb.raw, onStatus)
  delete bags[mint]; log({ type: 'sell', mint, symbol: b.symbol, sol: n ? +n.valSol.toFixed(4) : null, pnl: n ? +n.pnl.toFixed(1) : null, sig }); store()
  toast(`Out of $${b.symbol}${n ? ' · about ' + pct(n.pnl) : ''}`, { href: 'https://solscan.io/tx/' + sig })
  refreshBal(); emit('bags')
  return true
}

// ---------- data
export async function loadDeck() {
  try {
    const j = await (await fetch('/api/deck')).json()
    const first = !S.loaded; S.loaded = true
    if (first) {
      S.coins = j.coins || []
      for (let i = S.coins.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1));[S.coins[i], S.coins[k]] = [S.coins[k], S.coins[i]] }
    } else for (const c of j.coins || []) { const o = S.coins.find(x => x.mint === c.mint); if (o) Object.assign(o, c); else S.coins.push(c) }
    emit('coins', first)
  } catch { if (!S.loaded) setTimeout(loadDeck, 3000) }
}
export async function fetchCoin(mint) {
  const have = byMint(mint); if (have?.chart?.length > 1) return have
  const r = await fetch('/api/coin/' + mint)
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Coin not found')
  const c = await r.json(); extra.set(mint, c); return c
}

// ---------- wallet
export async function refreshBal() { try { S.bal = await chain.solBalance() } catch {} renderWallet() }
export function renderWallet() {
  const a = chain.address()
  $('#walletBtn').textContent = a ? `${S.bal.toFixed(2)} SOL · ${short(a)}` : 'Connect'
  const held = Object.keys(bags).length; $('#bagsN').textContent = held; $('#bagsN').hidden = !held
}
export function openWallet() {
  const ws = chain.listWallets()
  $('#walletList').innerHTML = ws.length ? ws.map((w, i) => `<button type="button" data-w="${i}"><img src="${esc(w.icon)}" alt="">${esc(w.name)}</button>`).join('')
    : `<p>No Solana wallet found in this browser. Install <a href="https://phantom.com" target="_blank" rel="noopener">Phantom</a>, Solflare or Backpack, then reload.</p>`
  $('#walletList').querySelectorAll('[data-w]').forEach(b => b.onclick = async () => {
    try { await chain.connect(ws[+b.dataset.w]); $('#walletSheet').classList.remove('on'); toast('Connected') } catch (e) { toast(errMsg(e), { err: true }) }
  })
  $('#walletSheet').classList.add('on')
}
export const needWallet = () => { if (chain.address()) return false; openWallet(); return true }
