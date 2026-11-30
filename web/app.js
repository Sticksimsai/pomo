// Router and app start-up.
import { $, $$, S, bags, on, emit, chain, refreshBal, renderWallet, openWallet, loadDeck, getStats, store, copy } from './core.js'
import { initSwipe, render, nextCoin, sellFromCard, renderSizes, tickRevealed } from './swipe.js'
import { initPages, showTop, showCoin, showBags, showLaunch, showAbout, refreshPage } from './pages.js'

const TITLES = { swipe: 'hodlr · no more one-night pumps', top: 'The room · hodlr', launch: 'Launch a coin · hodlr', bags: 'Your bags · hodlr', about: 'How it works · hodlr', coin: 'hodlr' }
function route() {
  const p = location.pathname
  const m = /^\/coin\/([1-9A-HJ-NP-Za-km-z]{32,44})\/?$/.exec(p)
  const page = m ? 'coin' : { '/': 'swipe', '/top': 'top', '/launch': 'launch', '/bags': 'bags', '/about': 'about' }[p.replace(/\/$/, '') || '/'] || 'swipe'
  document.body.dataset.page = page
  $$('.page').forEach(el => el.hidden = el.id !== 'page-' + page)
  $$('[data-nav]').forEach(a => a.setAttribute('aria-current', a.dataset.nav === page ? 'page' : 'false'))
  document.title = TITLES[page]
  if (page === 'swipe') render()
  if (page === 'top') showTop()
  if (page === 'launch') showLaunch()
  if (page === 'bags') { showBags(); Promise.all(Object.keys(bags).map(getStats)).then(() => document.body.dataset.page === 'bags' && showBags()) }
  if (page === 'about') showAbout()
  if (page === 'coin') showCoin(m[1])
  window.scrollTo(0, 0)
  // page enter
  const el = $('#page-' + page)
  if (el && !matchMedia('(prefers-reduced-motion:reduce)').matches && route.last !== page) el.animate([{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' })
  route.last = page
}
const go = path => { if (path !== location.pathname) history.pushState(null, '', path); route() }

document.addEventListener('click', e => {
  const a = e.target.closest('a[data-link]')
  if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey && a.origin === location.origin) {
    e.preventDefault(); if ('closeov' in a.dataset) $('#lov').hidden = true; go(a.pathname); return
  }
  const t = e.target.closest('button'); if (!t) return
  if (t.dataset.sz) { S.size = +t.dataset.sz; try { localStorage.setItem('pomo.size', S.size) } catch {} renderSizes() }
  if ('next' in t.dataset) nextCoin()
  if (t.dataset.sell) sellFromCard(t.dataset.sell)
  if (t.dataset.copy) copy(t.dataset.copy, t.dataset.copy.startsWith('http') ? 'Link copied' : 'Address copied')
  if ('reshuffle' in t.dataset) emit('reshuffle')
  if ('close' in t.dataset) t.closest('.sheet').classList.remove('on')
  if ('wallet' in t.dataset) openWallet()
})
document.querySelectorAll('.sheet').forEach(s => s.addEventListener('click', e => { if (e.target === s) s.classList.remove('on') }))
addEventListener('popstate', route)
on('route', route)

$('#walletBtn').onclick = () => chain.address() ? (confirm('Disconnect this wallet?') && chain.disconnect()) : openWallet()
chain.onChange(async a => {
  renderWallet(); if (!a) return
  await refreshBal()
  for (const m of Object.keys(bags)) { const tb = await chain.tokenBalance(m).catch(() => null); if (tb && tb.raw === '0') delete bags[m] }
  store(); emit('bags'); refreshPage()
})
on('bags', renderWallet)

async function tickStats() {
  const held = Object.keys(bags); if (!held.length) return
  await Promise.all(held.map(getStats))
  tickRevealed(); emit('bags')
}

initSwipe(); initPages(); renderWallet(); route(); loadDeck()
setInterval(loadDeck, 30_000); setInterval(tickStats, 10_000); setInterval(refreshBal, 30_000)
setTimeout(() => chain.autoConnect(), 400)
