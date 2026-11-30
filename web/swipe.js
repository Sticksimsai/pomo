// The deck: one coin at a time, chart only. Like = buy, nah = pass, up = save.
import { $, $$, esc, sleep, RM, SIZES, S, bags, saved, store, byMint, on, emit, toast, errMsg, chartSVG, idRow, tallyHTML, tally,
  ICON, pct, cls, bagNums, statsGrid, linksHTML, getStats, buyCoin, sellCoin, chain, needWallet, pfp, fmt$, kfmt, burstAt, countUp } from './core.js'

const WORD = { r: 'like', l: 'nah', u: 'saved' }
const seen = new Set(), passes = []
let pinned = null, drag = null, lastTop = null
const counted = new Set()
const session = { swiped: 0, liked: 0, nahs: 0, saves: 0 }

export function deck() {
  let d = S.coins.filter(c => !seen.has(c.mint) && !bags[c.mint] && !saved[c.mint])
  if (pinned) { const p = byMint(pinned); if (p && !bags[pinned]) d = [p, ...d.filter(c => c.mint !== pinned)] }
  return d
}
export const pin = m => { seen.delete(m); pinned = m; render() }

const front = c => `<div class="face">${idRow(c)}${tallyHTML(c)}<div class="chart" data-chart="${esc(c.mint)}"></div><div class="lock">${ICON.lock}Stats unlock once you're in</div></div>`

function backHTML(mint, mode) {
  const c = byMint(mint)
  if (mode === 'wait') return `<div class="wait"><i></i><b>approve in your wallet</b><span>${S.size} SOL into $${esc(c.symbol)}</span></div>`
  if (mode === 'sell') return `<div class="wait"><i></i><b>selling $${esc(c.symbol)}</b><span>Approve in your wallet</span></div>`
  const n = bagNums(mint)
  if (!n) return `<div class="wait"><i></i><b>you're in</b><span>Loading the numbers…</span></div>`
  return `<div class="bk">${idRow(c)}
    <div><div class="youre">you're in</div><div class="pnl"><b class="mono ${cls(n.pnl)}">${pct(n.pnl)}</b><span class="mono">${n.valSol.toFixed(3)} SOL · in for ${n.b.sol} SOL</span></div></div>
    ${statsGrid(n.s)}${linksHTML(mint)}
    <div class="chart" data-chart="${esc(mint)}"></div>
    <div class="row"><button class="btn ghost" type="button" data-sell="${esc(mint)}">Sell all</button><button class="btn ink" type="button" data-next>Next coin →</button></div></div>`
}

function drawChart(el, draw) {
  el.querySelectorAll('[data-chart]').forEach(box => { const c = byMint(box.dataset.chart); if (c) box.innerHTML = chartSVG(c, box.clientWidth || 380, box.clientHeight || 120, { draw, empty: true }) + ((c.chart || []).length < 2 ? '<span class="cnote">The chart starts with the first trade</span>' : '') })
}
export function render() {
  const st = $('#stack'); if (!st) return
  const d = deck(), top = S.revealed ? byMint(S.revealed) : d[0], next = S.revealed ? d[0] : d[1]
  if (!top) {
    st.innerHTML = !S.loaded ? `<div class="empty"><i class="spin"></i>Loading coins…</div>` : S.coins.length
      ? `<div class="empty"><b>that's the deck</b><span>You've seen every coin launched on Hodlr so far. New ones land whenever someone launches.</span><div class="row2"><button class="pill" type="button" data-reshuffle>Go again</button><a class="pill" href="/launch" data-link>Launch a coin</a></div></div>`
      : `<div class="empty"><b>no coins yet</b><span>Every coin here is launched on Hodlr. Be the first.</span><div class="row2"><a class="pill" href="/launch" data-link>Launch a coin</a></div></div>`
  } else {
    st.innerHTML = (next ? `<article class="card next" data-mint="${esc(next.mint)}">${front(next)}</article>` : '') +
      `<article class="card top${S.revealed ? ' flip' : ''}" data-mint="${esc(top.mint)}">${front(top)}<div class="face back">${S.revealed ? backHTML(S.revealed, S.busy || 'stats') : ''}</div><div class="react"></div></article>`
    const fresh = !S.revealed && top.mint !== lastTop; lastTop = S.revealed ? lastTop : top.mint
    st.querySelectorAll('.card').forEach(el => drawChart(el, fresh && el.classList.contains('top')))
    // a new card swings up into place
    if (fresh && !RM) st.querySelector('.card.top')?.animate([{ transform: 'perspective(1400px) translateY(90px) rotateX(38deg) scale(.86)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 650, easing: 'cubic-bezier(.34,1.45,.64,1)' })
  }
  const off = !top || !!S.revealed || !!S.busy
  $('#inBtn').disabled = $('#nahBtn').disabled = $('#saveBtn').disabled = off
  $('#undoBtn').disabled = !passes.length || !!S.revealed || !!S.busy
  renderSide()
}
const setBack = mode => {
  const b = $('#stack .card.top .back'); if (!b || !S.revealed) return
  b.innerHTML = backHTML(S.revealed, mode); drawChart(b.closest('.card'))
  // the first time the numbers show for a coin, count them up
  const n = mode === 'stats' && bagNums(S.revealed), el = b.querySelector('.pnl b')
  if (n && el && !counted.has(S.revealed)) { counted.add(S.revealed); countUp(el, n.pnl, v => pct(v), 1100); b.querySelectorAll('.grid > div').forEach((d, i) => d.style.setProperty('--i', i)); b.classList.add('reveal') }
}

// desktop side panels: up next (names and shapes only) and your session
function renderSide() {
  const q = $('#upNext'); if (!q) return
  const d = deck().slice(S.revealed ? 0 : 1, (S.revealed ? 0 : 1) + 6)
  q.innerHTML = d.length ? d.map((c, i) => `<div class="qi"><span class="qn mono">${i + 1}</span>${pfp(c, 'pf sm')}<div class="qt"><b>${esc(c.name)}</b><small>$${esc(c.symbol)}</small></div><div class="spark" data-chart="${esc(c.mint)}" data-thin="1"></div></div>`).join('')
    : '<p class="mute">Nothing queued.</p>'
  q.querySelectorAll('[data-chart]').forEach(box => { const c = byMint(box.dataset.chart); if (c) box.innerHTML = chartSVG(c, box.clientWidth || 70, box.clientHeight || 28, { thin: 1, grid: false, top: 4, bot: 4, pad: 3 }) })
  $('#sess').innerHTML = [['Swiped', session.swiped], ['Liked', session.liked], ['Nah', session.nahs], ['Saved', session.saves]].map(([k, v]) => `<div><b class="mono">${v}</b><small>${k}</small></div>`).join('')
  const held = Object.values(bags).sort((a, b) => b.t - a.t).slice(0, 5)
  $('#sideBags').innerHTML = held.length ? held.map(b => { const n = bagNums(b.mint)
    return `<a class="qi" href="/coin/${esc(b.mint)}" data-link>${pfp(b, 'pf sm')}<div class="qt"><b>$${esc(b.symbol)}</b><small class="mono">${n ? fmt$(n.s.mcUsd) : '…'}</small></div><b class="mono ${n ? cls(n.pnl) : ''}">${n ? pct(n.pnl) : ''}</b></a>` }).join('') + `<a class="more" href="/bags" data-link>All bags →</a>`
    : '<p class="mute">Like a coin and it shows up here, with its numbers.</p>'
}

// reaction bubble: grows in the middle of the card as you drag, and the matching action bubble lights up
function lean(el, dir, p) {
  const r = el.querySelector('.react'); if (!r) return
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

async function swipe(dir) {
  if (S.busy || S.revealed) return
  const el = $('#stack .card.top'); if (!el) return
  const c = byMint(el.dataset.mint)
  try { navigator.vibrate?.(dir === 'r' ? [12, 40, 12] : 8) } catch {}
  if (pinned === c.mint) pinned = null
  if (dir === 'l') { seen.add(c.mint); passes.push(c.mint); session.swiped++; session.nahs++; tally(c.mint, 'l'); fling(el, 'l'); setTimeout(render, RM ? 0 : 280); return }
  if (dir === 'u') {
    burstAt($('#saveBtn'), { icon: ICON.u, color: '#fff', n: 10, spread: 120 })
    saved[c.mint] = { mint: c.mint, name: c.name, symbol: c.symbol, image: c.image, chart: c.chart, t: Date.now() }
    session.swiped++; session.saves++; store(); tally(c.mint, 'u'); fling(el, 'u'); toast(`Saved $${c.symbol} for later`); setTimeout(render, RM ? 0 : 280); return
  }
  if (needWallet()) { snap(el); return }
  if (S.bal && S.bal < S.size + 0.01) { snap(el); toast(`You need a bit more than ${S.size} SOL in your wallet`, { err: true }); return }
  lean(el, 'r', 1); burstAt(el.querySelector('.react')); burstAt($('#inBtn'), { n: 8, spread: 110 }); await sleep(RM ? 0 : 260)
  S.busy = 'wait'; S.revealed = c.mint; render()
  try {
    await buyCoin(c, S.size, s => { if (s === 'sent') { S.busy = 'stats'; setBack('stats') } })
    session.swiped++; session.liked++; burstAt($('#stack .card.top'), { n: 18, spread: 260 })
    S.busy = false; setBack('stats'); renderSide()
  } catch (e) { S.busy = false; S.revealed = null; pinned = c.mint; render(); toast(errMsg(e), { err: true }) }
}

function undo() {
  if (S.busy || S.revealed) return
  const m = passes.pop(); if (!m) return
  seen.delete(m); pinned = m; session.swiped = Math.max(0, session.swiped - 1); session.nahs = Math.max(0, session.nahs - 1); render()
  const el = $('#stack .card.top')
  if (el && !RM) el.animate([{ transform: 'translateX(-130%) rotate(-16deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.34,1.3,.64,1)' })
}
export function nextCoin() {
  const el = $('#stack .card.top'); if (!el || S.busy) return
  seen.add(S.revealed); S.revealed = null
  el.classList.remove('flip'); el.style.transition = 'transform .35s ease-in, opacity .35s'
  el.style.transform = 'translateX(140%) rotate(18deg) rotateY(180deg)'; el.style.opacity = '0'
  setTimeout(render, RM ? 0 : 280)
}
export async function sellFromCard(mint) {
  if (S.busy) return
  const onCard = S.revealed === mint
  S.busy = 'sell'; if (onCard) setBack('sell')
  try { await sellCoin(mint); S.busy = false; if (onCard) nextCoin() }
  catch (e) { S.busy = false; if (onCard) setBack('stats'); toast(errMsg(e), { err: true }) }
}
export const showHeld = mint => { if (S.busy) return; S.revealed = mint; render() }

function tap(dir) {
  const el = $('#stack .card.top'); if (!el || S.busy || S.revealed) return
  if (!RM) { el.style.transition = 'transform .16s'; el.style.transform = dir === 'r' ? 'translateX(26px) rotate(3deg)' : dir === 'l' ? 'translateX(-26px) rotate(-3deg)' : 'translateY(-22px)'; lean(el, dir, .9) }
  setTimeout(() => swipe(dir), RM ? 0 : 150)
}
export function renderSizes() {
  $$('[data-sizes]').forEach(box => { box.innerHTML = SIZES.map(v => `<button type="button" data-sz="${v}" aria-pressed="${S.size === v}">${v} SOL</button>`).join('') })
  $$('[data-insize]').forEach(e => { e.textContent = S.size })
}

export function initSwipe() {
  const stack = $('#stack')
  const dirOf = (dx, dy) => dy < -60 && Math.abs(dy) > Math.abs(dx) * 1.2 ? 'u' : dx > 0 ? 'r' : dx < 0 ? 'l' : null
  stack.addEventListener('pointerdown', e => {
    const el = e.target.closest('.card.top')
    if (!el || S.revealed || S.busy || e.target.closest('button,a')) return
    drag = { el, x: e.clientX, y: e.clientY, dx: 0, dy: 0 }
    el.setPointerCapture(e.pointerId); el.style.transition = 'none'
  })
  stack.addEventListener('pointermove', e => {
    if (!drag) return
    const dx = drag.dx = e.clientX - drag.x, dy = drag.dy = e.clientY - drag.y
    drag.el.style.transform = `translate(${dx}px,${dy * .6}px) rotate(${dx / 20}deg)`
    const dir = dirOf(dx, dy); lean(drag.el, dir, dir === 'u' ? -dy / 110 : Math.abs(dx) / 110)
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
  $('#inBtn').onclick = () => tap('r'); $('#nahBtn').onclick = () => tap('l'); $('#saveBtn').onclick = () => tap('u'); $('#undoBtn').onclick = undo
  document.addEventListener('keydown', e => {
    if (!document.body.dataset.page?.startsWith('swipe') || $('.sheet.on') || e.target.matches('input,textarea')) return
    const k = { ArrowRight: 'r', ArrowLeft: 'l', ArrowUp: 'u' }[e.key]
    if (k) { e.preventDefault(); if (S.revealed && k === 'r') nextCoin(); else tap(k) }
    if (e.key === 'z' || e.key === 'Backspace') undo()
  })
  on('coins', first => { if (first || (!drag && !S.busy)) render(); renderTape() })
  on('bags', () => { if (!S.busy) { if (S.revealed) setBack('stats'); renderSide() } })
  on('reshuffle', () => { seen.clear(); passes.length = 0; render() })
  addEventListener('resize', () => document.body.dataset.page === 'swipe' && render())
  renderSizes(); render()
}
export const tickRevealed = () => { if (S.revealed && !S.busy) setBack('stats'); renderSide() }

// ticker tape: names and like counts scrolling under the header (no prices)
function renderTape() {
  const el = $('#tapeIn'); if (!el || !S.coins.length) return
  const items = S.coins.slice(0, 24).map(c => `<span>${pfp(c, 'pf xs')}<b>$${esc(c.symbol)}</b><i class="tl">${ICON.r}${kfmt(c.likes)}</i></span>`).join('')
  el.innerHTML = items + items
}
