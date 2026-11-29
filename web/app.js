import * as chain from './chain.js'

const $ = s => document.querySelector(s)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const sleep = ms => new Promise(r => setTimeout(r, ms))
const RM = matchMedia('(prefers-reduced-motion:reduce)').matches
const SIZES = [0.1, 0.25, 0.5, 1]
const G = '#2bff88'

const fmt$ = v => !v ? '–' : v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? '$' + (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? '$' + (v / 1e3).toFixed(1) + 'K' : '$' + v.toFixed(0)
const pct = v => (v >= 0 ? '+' : '') + v.toFixed(1) + '%'
const cls = v => v >= 0 ? 'up' : 'dn'
const ago = t => { if (!t) return '–'; const m = (Date.now() - t) / 6e4; return m < 60 ? Math.round(m) + 'm' : m < 1440 ? (m / 60).toFixed(1) + 'h' : (m / 1440).toFixed(1) + 'd' }
const short = a => a.slice(0, 4) + '…' + a.slice(-4)
const kfmt = n => n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n || 0)

const ICON = {
  r: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 21s-7.5-4.6-9.6-9.3C1 8.4 3 4.5 6.8 4.5c2.2 0 3.6 1.2 5.2 3 1.6-1.8 3-3 5.2-3 3.8 0 5.8 3.9 4.4 7.2C19.5 16.4 12 21 12 21z"/></svg>',
  l: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  u: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linejoin="round"><path d="M6 3.5h12v17l-6-4.2-6 4.2z"/></svg>',
}
const WORD = { r: 'like', l: 'nah', u: 'saved' }

// ---------- state
let coins = [], loaded = false, size = 0.25, bal = 0, busy = false, pinned = null
const seen = new Set(), passes = []
let bags = {}, saved = {}
try {
  bags = JSON.parse(localStorage.getItem('pomo.bags') || '{}')
  saved = JSON.parse(localStorage.getItem('pomo.saved') || '{}')
  size = +localStorage.getItem('pomo.size') || 0.25
} catch {}
const store = () => { try { localStorage.setItem('pomo.bags', JSON.stringify(bags)); localStorage.setItem('pomo.saved', JSON.stringify(saved)) } catch {} }
const stats = new Map() // mint -> latest stats, only ever fetched for coins you hold

function deck() {
  let d = coins.filter(c => !seen.has(c.mint) && !bags[c.mint] && !saved[c.mint])
  if (pinned) { const p = byMint(pinned); if (p && !bags[pinned]) d = [p, ...d.filter(c => c.mint !== pinned)] }
  return d
}
const byMint = m => coins.find(c => c.mint === m) || bags[m] || saved[m]

// ---------- toasts
function toast(t, o = {}) {
  const box = $('#toasts'), d = document.createElement('div')
  d.className = 'toast ' + (o.err ? 'err' : '')
  d.innerHTML = `<span>${esc(t)}</span>${o.href ? `<a href="${esc(o.href)}" target="_blank" rel="noopener">View</a>` : ''}`
  box.appendChild(d); while (box.children.length > 3) box.firstChild.remove()
  setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 260) }, o.ms || (o.href ? 6000 : 2600))
}
const errMsg = e => {
  const m = String(e?.message || e || '')
  if (/reject|denied|cancel/i.test(m)) return 'Cancelled in your wallet'
  if (/insufficient|0x1\b/i.test(m)) return 'Not enough SOL for that'
  if (/slippage|TooMuchSol|TooLittle|0x1772|6002|6003/i.test(m)) return 'Price moved too fast. Try again.'
  return m.slice(0, 140) || 'Something went wrong'
}

// ---------- chart: shape only, no axis, no numbers
function chartSVG(c, W, H, mark) {
  const v = c.chart || [], n = v.length
  if (n < 2) return ''
  const pad = 14, top = 18, bot = 26
  const X = i => pad + i / (n - 1) * (W - pad * 2), Y = y => top + (1 - y) * (H - top - bot)
  const pts = v.map((y, i) => [X(i), Y(y)])
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`
  }
  const [lx, ly] = pts[n - 1], id = 'g' + c.mint.slice(0, 6) + Math.round(H)
  return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${G}" stop-opacity=".26"/><stop offset="1" stop-color="${G}" stop-opacity="0"/></linearGradient></defs>
  ${[1, 2, 3].map(k => `<line x1="0" x2="${W}" y1="${(top + k * (H - top - bot) / 4).toFixed(0)}" y2="${(top + k * (H - top - bot) / 4).toFixed(0)}" stroke="#fff" stroke-opacity=".05"/>`).join('')}
  <path d="${d} L${lx.toFixed(1)},${H} L${pts[0][0].toFixed(1)},${H}Z" fill="url(#${id})"/>
  <path d="${d}" fill="none" stroke="${G}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
  ${mark ? `<line x1="${lx}" x2="${lx}" y1="${top}" y2="${H - bot + 8}" stroke="#fff" stroke-opacity=".25" stroke-dasharray="3 4"/>` : ''}
  <circle cx="${lx}" cy="${ly}" r="5.5" fill="${G}"/>${RM ? '' : `<circle cx="${lx}" cy="${ly}" r="6" fill="none" stroke="${G}" stroke-width="2"><animate attributeName="r" values="6;18" dur="1.6s" repeatCount="indefinite"/><animate attributeName="opacity" values="1;0" dur="1.6s" repeatCount="indefinite"/></circle>`}</svg>`
}
const pfp = c => `<span class="pf">${c.image ? `<img src="${esc(c.image)}" alt="" draggable="false" referrerpolicy="no-referrer">` : esc((c.symbol || '?').slice(0, 2))}</span>`
const idRow = c => `<div class="id">${pfp(c)}<div><h2>${esc(c.name)}</h2><span class="tk">$${esc(c.symbol)}</span></div></div>`
const LOCK = `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="9" width="12" height="8" rx="2"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/></svg>`
const tallyHTML = c => `<div class="tally" data-tally="${esc(c.mint)}">
  <span class="tb like" title="Likes"><i>${ICON.r}</i>${kfmt(c.likes)}</span>
  <span class="tb nah" title="Nahs"><i>${ICON.l}</i>${kfmt(c.nahs)}</span>
  ${c.saves ? `<span class="tb save" title="Saves"><i>${ICON.u}</i>${kfmt(c.saves)}</span>` : ''}</div>`

const front = c => `<div class="face">${idRow(c)}${tallyHTML(c)}<div class="chart"></div><div class="lock">${LOCK}Stats unlock once you're in</div></div>`

// ---------- the numbers, on the back of the card and in the bags sheet
function bagNums(mint) {
  const b = bags[mint], s = stats.get(mint)
  if (!b || !s) return null
  const pnl = b.entryUsd && s.priceUsd ? (s.priceUsd / b.entryUsd - 1) * 100 : 0
  const valSol = s.solUsd ? b.tokens * s.priceUsd / s.solUsd : 0
  return { pnl, valSol, s, b }
}
function backHTML(mint, mode) {
  const c = byMint(mint)
  if (mode === 'wait') return `<div class="wait"><i></i><b>Approve in your wallet</b><span style="color:var(--mute)">${size} SOL into $${esc(c.symbol)}</span></div>`
  if (mode === 'sell') return `<div class="wait"><i></i><b>Selling $${esc(c.symbol)}</b><span style="color:var(--mute)">Approve in your wallet</span></div>`
  const n = bagNums(mint)
  if (!n) return `<div class="wait"><i></i><b>You're in</b><span style="color:var(--mute)">Loading the numbers…</span></div>`
  const { s, b, pnl, valSol } = n
  return `<div class="bk">${idRow(c)}
    <div><div class="youre">you're in</div><div class="pnl"><b class="mono ${cls(pnl)}">${pct(pnl)}</b><span class="mono">${valSol.toFixed(3)} SOL · in for ${b.sol} SOL</span></div></div>
    <div class="grid mono">
      <div><small>Market cap</small><b>${fmt$(s.mcUsd)}</b></div>
      <div><small>Vol 24h</small><b>${fmt$(s.vol24)}</b></div>
      <div><small>1h</small><b class="${cls(s.chg1)}">${pct(s.chg1)}</b></div>
      <div><small>24h</small><b class="${cls(s.chg24)}">${pct(s.chg24)}</b></div>
      <div><small>Buys / sells 24h</small><b>${s.buys24} / ${s.sells24}</b></div>
      <div><small>Age</small><b>${ago(s.createdAt)}</b></div>
    </div>
    <div class="links"><button type="button" data-copy="${esc(mint)}">${esc(short(mint))} · copy</button><a href="https://pump.fun/coin/${esc(mint)}" target="_blank" rel="noopener">Pump.fun</a><a href="https://solscan.io/token/${esc(mint)}" target="_blank" rel="noopener">Solscan</a></div>
    <div class="chart"></div>
    <div class="row"><button class="btn ghost" type="button" data-sell="${esc(mint)}">Sell all</button><button class="btn ink" type="button" data-next>Next coin →</button></div></div>`
}

// ---------- the deck
let revealed = null // mint of the top card once it has flipped
function render() {
  const st = $('#stack'), d = deck()
  const top = revealed ? byMint(revealed) : d[0], next = revealed ? d[0] : d[1]
  if (!top) {
    st.innerHTML = !loaded ? `<div class="empty">Loading coins…</div>` : coins.length
      ? `<div class="empty"><b>that's the deck</b><span>You've seen every coin for now.</span><div><button class="pill" type="button" data-reshuffle>Go again</button></div></div>`
      : `<div class="empty"><b>no coins yet</b><span>New coins land here soon.</span></div>`
  } else {
    st.innerHTML = (next ? `<article class="card next" data-mint="${esc(next.mint)}">${front(next)}</article>` : '') +
      `<article class="card top${revealed ? ' flip' : ''}" data-mint="${esc(top.mint)}">${front(top)}<div class="face back">${revealed ? backHTML(revealed, busy || 'stats') : ''}</div><div class="react"></div></article>`
    st.querySelectorAll('.card').forEach(drawChart)
  }
  const off = !top || !!revealed || !!busy
  $('#inBtn').disabled = $('#nahBtn').disabled = $('#saveBtn').disabled = off
  $('#undoBtn').disabled = !passes.length || !!revealed || !!busy
  renderBags()
}
function drawChart(el) {
  const c = byMint(el.dataset.mint)
  if (!c) return
  el.querySelectorAll('.chart').forEach(box => { box.innerHTML = chartSVG(c, box.clientWidth || 380, box.clientHeight || 120, !!bags[c.mint]) })
}
const setBack = mode => { const b = $('#stack .card.top .back'); if (b && revealed) { b.innerHTML = backHTML(revealed, mode); drawChart(b.closest('.card')) } }

// reaction bubble: grows in the middle of the card as you drag, and the matching action bubble lights up
function lean(el, dir, p) {
  const r = el.querySelector('.react')
  el.dataset.lean = p > .35 ? dir || '' : ''
  if (!dir || p <= 0) { r.style.opacity = 0; r.style.transform = 'scale(.4)' }
  else {
    if (r.dataset.dir !== dir) { r.dataset.dir = dir; r.className = 'react ' + dir; r.innerHTML = ICON[dir] + `<b>${WORD[dir]}</b>` }
    r.style.opacity = Math.min(1, p * 1.4); r.style.transform = `scale(${(.4 + .65 * Math.min(1, p)).toFixed(3)}) rotate(${dir === 'r' ? -8 : dir === 'l' ? 8 : 0}deg)`
  }
  $('#inBtn').classList.toggle('hot', dir === 'r' && p >= 1)
  $('#nahBtn').classList.toggle('hot', dir === 'l' && p >= 1)
  $('#saveBtn').classList.toggle('hot', dir === 'u' && p >= 1)
}

function fling(el, dir) {
  lean(el, dir, 1.2)
  el.style.transition = 'transform .34s ease-in, opacity .34s'
  el.style.transform = dir === 'r' ? 'translateX(140%) rotate(18deg)' : dir === 'l' ? 'translateX(-140%) rotate(-18deg)' : 'translateY(-130%) scale(.9)'
  el.style.opacity = '0'
}
function snap(el) { el.style.transition = ''; el.style.transform = ''; lean(el, null, 0) }

// community tallies: likes count once a buy confirms, nahs and saves straight away
function tally(mint, dir) {
  fetch('/api/swipe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mint, dir }) })
    .then(r => r.ok ? r.json() : null).then(t => {
      if (!t) return
      const c = coins.find(x => x.mint === mint); if (c) Object.assign(c, t)
      const box = document.querySelector(`[data-tally="${CSS.escape(mint)}"]`)
      if (box && c) { box.outerHTML = tallyHTML(c); document.querySelector(`[data-tally="${CSS.escape(mint)}"] .tb.${{ r: 'like', l: 'nah', u: 'save' }[dir]}`)?.classList.add('pop') }
    }).catch(() => {})
}

async function swipe(dir) {
  if (busy || revealed) return
  const el = $('#stack .card.top'); if (!el) return
  const c = byMint(el.dataset.mint)
  try { navigator.vibrate?.(dir === 'r' ? [12, 40, 12] : 8) } catch {}
  if (pinned === c.mint) pinned = null
  if (dir === 'l') { seen.add(c.mint); passes.push(c.mint); tally(c.mint, 'l'); fling(el, 'l'); setTimeout(render, RM ? 0 : 280); return }
  if (dir === 'u') {
    saved[c.mint] = { mint: c.mint, name: c.name, symbol: c.symbol, image: c.image, chart: c.chart, t: Date.now() }
    store(); tally(c.mint, 'u'); fling(el, 'u'); toast(`Saved $${c.symbol} for later`); setTimeout(render, RM ? 0 : 280); return
  }
  // like = buy
  if (!chain.address()) { snap(el); openWallet(); return }
  if (bal && bal < size + 0.01) { snap(el); toast(`You need a bit more than ${size} SOL in your wallet`, { err: true }); return }
  lean(el, 'r', 1); await sleep(RM ? 0 : 260)
  busy = 'wait'; revealed = c.mint; render()
  try {
    const sig = await chain.buy(c.mint, size, s => { if (s === 'sent') { busy = 'stats'; setBack('stats') } })
    let tb = { raw: '0', ui: 0 }
    for (let i = 0; i < 6 && tb.raw === '0'; i++) { tb = await chain.tokenBalance(c.mint).catch(() => tb); if (tb.raw === '0') await sleep(1500) }
    const s = await getStats(c.mint)
    const entryUsd = tb.ui && s?.solUsd ? size * s.solUsd / tb.ui : s?.priceUsd || 0
    const prev = bags[c.mint]
    bags[c.mint] = { mint: c.mint, name: c.name, symbol: c.symbol, image: c.image, chart: c.chart,
      sol: +((prev?.sol || 0) + size).toFixed(3), tokens: tb.ui,
      entryUsd: prev && tb.ui ? (prev.entryUsd * prev.tokens + entryUsd * (tb.ui - prev.tokens)) / tb.ui : entryUsd, t: Date.now() }
    delete saved[c.mint]; store(); tally(c.mint, 'r')
    busy = false; setBack('stats'); renderBags(); refreshBal()
    toast(`You're in $${c.symbol}`, { href: 'https://solscan.io/tx/' + sig })
  } catch (e) {
    busy = false; revealed = null; pinned = c.mint; render(); toast(errMsg(e), { err: true })
  }
}

function undo() {
  if (busy || revealed) return
  const m = passes.pop(); if (!m) return
  seen.delete(m); pinned = m; render()
  const el = $('#stack .card.top')
  if (el && !RM) el.animate([{ transform: 'translateX(-130%) rotate(-16deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.34,1.3,.64,1)' })
}

function nextCoin() {
  const el = $('#stack .card.top'); if (!el || busy) return
  seen.add(revealed); revealed = null
  el.classList.remove('flip'); el.style.transition = 'transform .35s ease-in, opacity .35s'
  el.style.transform = 'translateX(140%) rotate(18deg) rotateY(180deg)'; el.style.opacity = '0'
  setTimeout(render, RM ? 0 : 280)
}

async function sellAll(mint) {
  if (busy) return
  const b = bags[mint]; if (!b) return
  if (!chain.address()) { openWallet(); return }
  const onCard = revealed === mint
  busy = 'sell'; if (onCard) setBack('sell'); renderBags()
  try {
    const tb = await chain.tokenBalance(mint)
    if (tb.raw === '0') { delete bags[mint]; store(); toast(`No $${b.symbol} left in this wallet`) }
    else {
      const n = bagNums(mint)
      const sig = await chain.sell(mint, tb.raw)
      delete bags[mint]; store()
      toast(`Out of $${b.symbol}${n ? ' · about ' + pct(n.pnl) : ''}`, { href: 'https://solscan.io/tx/' + sig })
      refreshBal()
    }
    busy = false
    if (onCard) nextCoin(); else render()
  } catch (e) { busy = false; if (onCard) setBack('stats'); renderBags(); toast(errMsg(e), { err: true }) }
}

// ---------- drag
let drag = null
const stack = $('#stack')
const dirOf = (dx, dy) => dy < -60 && Math.abs(dy) > Math.abs(dx) * 1.2 ? 'u' : dx > 0 ? 'r' : dx < 0 ? 'l' : null
stack.addEventListener('pointerdown', e => {
  const el = e.target.closest('.card.top')
  if (!el || revealed || busy || e.target.closest('button,a')) return
  drag = { el, x: e.clientX, y: e.clientY, dx: 0, dy: 0 }
  el.setPointerCapture(e.pointerId); el.style.transition = 'none'
})
stack.addEventListener('pointermove', e => {
  if (!drag) return
  const dx = drag.dx = e.clientX - drag.x, dy = drag.dy = e.clientY - drag.y
  drag.el.style.transform = `translate(${dx}px,${dy * .6}px) rotate(${dx / 20}deg)`
  const dir = dirOf(dx, dy), p = dir === 'u' ? -dy / 110 : Math.abs(dx) / 110
  lean(drag.el, dir, p)
  const nx = $('#stack .card.next'), q = Math.min(1, Math.max(Math.abs(dx), -dy) / 140)
  if (nx) { nx.style.transition = 'none'; nx.style.transform = `translateY(${16 * (1 - q)}px) scale(${.94 + .06 * q})`; nx.style.opacity = .45 + .55 * q }
})
const end = () => {
  if (!drag) return
  const { el, dx, dy } = drag; drag = null
  const nx = $('#stack .card.next'); if (nx) nx.style.cssText = ''
  const dir = dirOf(dx, dy)
  if (dir === 'u' && dy < -110) swipe('u'); else if (dir === 'r' && dx > 110) swipe('r'); else if (dir === 'l' && dx < -110) swipe('l'); else snap(el)
}
stack.addEventListener('pointerup', end); stack.addEventListener('pointercancel', end)

// tapping an action bubble nudges the card first, so it feels like the swipe
function tap(dir) {
  const el = $('#stack .card.top'); if (!el || busy || revealed) return
  if (!RM) { el.style.transition = 'transform .16s'; el.style.transform = dir === 'r' ? 'translateX(26px) rotate(3deg)' : dir === 'l' ? 'translateX(-26px) rotate(-3deg)' : 'translateY(-22px)'; lean(el, dir, .9) }
  setTimeout(() => swipe(dir), RM ? 0 : 150)
}
$('#inBtn').onclick = () => tap('r')
$('#nahBtn').onclick = () => tap('l')
$('#saveBtn').onclick = () => tap('u')
$('#undoBtn').onclick = undo
document.addEventListener('keydown', e => {
  if ($('.sheet.on') || e.target.matches('input,textarea')) return
  const k = { ArrowRight: 'r', ArrowLeft: 'l', ArrowUp: 'u' }[e.key]
  if (k) { e.preventDefault(); if (revealed && k === 'r') nextCoin(); else tap(k) }
  if (e.key === 'z' || e.key === 'Backspace') undo()
})
document.addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t) return
  if (t.dataset.sz) { size = +t.dataset.sz; try { localStorage.setItem('pomo.size', size) } catch {} renderSizes() }
  if ('next' in t.dataset) nextCoin()
  if (t.dataset.sell) sellAll(t.dataset.sell)
  if (t.dataset.copy) navigator.clipboard?.writeText(t.dataset.copy).then(() => toast('Address copied'), () => toast('Could not copy', { err: true }))
  if ('reshuffle' in t.dataset) { seen.clear(); passes.length = 0; render() }
  if ('close' in t.dataset) t.closest('.sheet').classList.remove('on')
  if (t.dataset.reveal) { $('#bags').classList.remove('on'); if (!busy) { revealed = t.dataset.reveal; render() } }
  if (t.dataset.unsave) { const m = t.dataset.unsave; delete saved[m]; store(); seen.delete(m); pinned = m; $('#bags').classList.remove('on'); render() }
  if (t.dataset.drop) { delete saved[t.dataset.drop]; store(); renderBags() }
})
document.querySelectorAll('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target === s) s.classList.remove('on') }))

function renderSizes() {
  $('#sizes').innerHTML = SIZES.map(v => `<button type="button" data-sz="${v}" aria-pressed="${size === v}">${v} SOL</button>`).join('')
  $('#inSize').textContent = size
}

// ---------- bags (coins you hold) and saved coins
function renderBags() {
  const held = Object.values(bags).sort((a, b) => b.t - a.t), sv = Object.values(saved).sort((a, b) => b.t - a.t)
  $('#bagsBtn').hidden = !held.length && !sv.length; $('#bagsN').textContent = held.length + sv.length
  if (!$('#bags').classList.contains('on')) return
  $('#bagList').innerHTML = (held.length ? '<h4>Holding</h4>' + held.map(b => {
    const n = bagNums(b.mint)
    return `<div class="bag">${pfp(b)}<div class="t"><b>$${esc(b.symbol)}</b><small class="mono">${n ? fmt$(n.s.mcUsd) + ' mcap' : 'loading…'}</small></div>
      <div class="v mono">${n ? `<b class="${cls(n.pnl)}">${pct(n.pnl)}</b><br><small>${n.valSol.toFixed(3)} SOL</small>` : ''}</div>
      <button class="s" type="button" data-reveal="${esc(b.mint)}">Open</button><button class="s" type="button" data-sell="${esc(b.mint)}" ${busy ? 'disabled' : ''}>Sell</button></div>`
  }).join('') : '') +
  (sv.length ? '<h4>Saved</h4>' + sv.map(b => `<div class="bag">${pfp(b)}<div class="t"><b>$${esc(b.symbol)}</b><small>${esc(b.name)}</small></div>
      <button class="s" type="button" data-unsave="${esc(b.mint)}">Back to deck</button><button class="s" type="button" data-drop="${esc(b.mint)}" aria-label="Remove">×</button></div>`).join('') : '') ||
  '<p style="color:var(--mute)">Nothing yet. Like a coin to get in, or swipe up to save it.</p>'
}
$('#bagsBtn').onclick = () => { $('#bags').classList.add('on'); renderBags(); Promise.all(Object.keys(bags).map(getStats)).then(renderBags) }

// ---------- data
async function getStats(mint) {
  try {
    const r = await fetch('/api/stats/' + mint); if (!r.ok) return stats.get(mint)
    const s = await r.json(); stats.set(mint, s); return s
  } catch { return stats.get(mint) }
}
async function loadDeck() {
  try {
    const j = await (await fetch('/api/deck')).json()
    const first = !loaded; loaded = true
    if (first) {
      coins = j.coins || []
      for (let i = coins.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1));[coins[i], coins[k]] = [coins[k], coins[i]] }
      render()
    } else {
      for (const c of j.coins || []) { const o = coins.find(x => x.mint === c.mint); if (o) Object.assign(o, c); else coins.push(c) }
      if (!drag && !busy) document.querySelectorAll('#stack .card').forEach(drawChart)
    }
  } catch { if (!loaded) setTimeout(loadDeck, 3000) }
}
async function tickStats() {
  const held = Object.keys(bags); if (!held.length) return
  await Promise.all(held.map(getStats))
  if (revealed && !busy) setBack('stats')
  renderBags()
}

// ---------- wallet
async function refreshBal() { try { bal = await chain.solBalance() } catch {} renderWallet() }
function renderWallet() { const a = chain.address(); $('#walletBtn').textContent = a ? `${bal.toFixed(2)} SOL · ${short(a)}` : 'Connect' }
function openWallet() {
  const ws = chain.listWallets()
  $('#walletList').innerHTML = ws.length ? ws.map((w, i) => `<button type="button" data-w="${i}"><img src="${esc(w.icon)}" alt="">${esc(w.name)}</button>`).join('')
    : `<p>No Solana wallet found in this browser. Install <a href="https://phantom.com" target="_blank" rel="noopener">Phantom</a>, Solflare or Backpack, then reload.</p>`
  $('#walletList').querySelectorAll('[data-w]').forEach(b => b.onclick = async () => {
    try { await chain.connect(ws[+b.dataset.w]); $('#walletSheet').classList.remove('on'); toast('Connected') } catch (e) { toast(errMsg(e), { err: true }) }
  })
  $('#walletSheet').classList.add('on')
}
$('#walletBtn').onclick = () => chain.address() ? (confirm('Disconnect this wallet?') && chain.disconnect()) : openWallet()
chain.onChange(async a => {
  renderWallet(); if (!a) return
  await refreshBal()
  for (const m of Object.keys(bags)) { const tb = await chain.tokenBalance(m).catch(() => null); if (tb && tb.raw === '0') delete bags[m] }
  store(); renderBags()
})

renderSizes(); render(); loadDeck()
setInterval(loadDeck, 30_000); setInterval(tickStats, 10_000); setInterval(refreshBal, 30_000)
setTimeout(() => chain.autoConnect(), 400)
addEventListener('resize', () => document.querySelectorAll('#stack .card').forEach(drawChart))
