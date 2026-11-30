// Every page other than the deck.
import { $, $$, esc, sleep, S, bags, saved, activity, store, byMint, on, emit, toast, errMsg, chartSVG, idRow, tallyHTML, tally, ICON,
  pct, cls, fmt$, ago, short, kfmt, bagNums, statsGrid, linksHTML, getStats, buyCoin, sellCoin, fetchCoin, chain, needWallet, pfp, log, copy, extra, burst, burstAt, kinetic, countUp, RM } from './core.js'
import { renderSizes, pin } from './swipe.js'

const mini = (c, i) => `<a class="mc rise" style="--i:${i}" href="/coin/${esc(c.mint)}" data-link>
  ${i != null ? `<span class="rank mono">${i + 1}</span>` : ''}
  <div class="mch">${pfp(c, 'pf sm')}<div class="qt"><b>${esc(c.name)}</b><small>$${esc(c.symbol)}</small></div></div>
  <div class="mcc" data-chart="${esc(c.mint)}"></div>
  <div class="mcf"><span class="tb like"><i>${ICON.r}</i>${kfmt(c.likes)}</span><span class="tb nah"><i>${ICON.l}</i>${kfmt(c.nahs)}</span>${c.saves ? `<span class="tb save"><i>${ICON.u}</i>${kfmt(c.saves)}</span>` : ''}</div></a>`
const drawMinis = root => root.querySelectorAll('[data-chart]').forEach(box => { const c = byMint(box.dataset.chart); if (c) box.innerHTML = chartSVG(c, box.clientWidth || 240, box.clientHeight || 90, { grid: false, top: 8, bot: 8, pad: 6, thin: 1 }) })

// ---------- Top
let topTab = 'liked', topData = null
export async function showTop() {
  const el = $('#page-top')
  el.innerHTML = `<div class="ph"><h1 class="disp">the room</h1><p>What everyone on Hodlr is liking, saving and launching. Still no numbers here: open a coin and get in to see them.</p></div>
    <div class="totals" id="totals"></div>
    <div class="tabs" role="tablist">${[['liked', 'Most liked'], ['saved', 'Most saved'], ['launches', 'Launched on Hodlr']].map(([k, l]) => `<button role="tab" type="button" data-top="${k}" aria-selected="${topTab === k}">${l}</button>`).join('')}</div>
    <div class="mgrid" id="topGrid"><div class="empty-s"><i class="spin"></i></div></div>`
  kinetic(el.querySelector('.ph h1'))
  try { topData = await (await fetch('/api/top')).json() } catch { topData = null }
  drawTop()
}
function drawTop() {
  if (!topData) { $('#topGrid').innerHTML = '<p class="mute">Could not load. Try again in a moment.</p>'; return }
  const t = topData.totals
  $('#totals').innerHTML = `<span class="tb like big"><i>${ICON.r}</i><em>0</em> likes</span><span class="tb nah big"><i>${ICON.l}</i><em>0</em> nahs</span><span class="tb save big"><i>${ICON.u}</i><em>0</em> saves</span>`
  const em = $('#totals').querySelectorAll('em'); [t.likes, t.nahs, t.saves].forEach((v, i) => countUp(em[i], v, x => kfmt(Math.round(x)), 1000))
  const list = topData[topTab] || []
  for (const c of list) if (!byMint(c.mint)) extra.set(c.mint, c)
  $('#topGrid').innerHTML = list.length ? list.map((c, i) => mini(c, i)).join('')
    : `<div class="empty-s"><b>nothing yet</b><span>${topTab === 'launches' ? 'Be the first to launch a coin on Hodlr.' : 'Start swiping and this fills up.'}</span><a class="pill" href="${topTab === 'launches' ? '/launch' : '/'}" data-link>${topTab === 'launches' ? 'Launch a coin' : 'Start swiping'}</a></div>`
  requestAnimationFrame(() => drawMinis($('#topGrid')))
}

// ---------- Coin page
let coinMint = null
export async function showCoin(mint) {
  coinMint = mint
  const el = $('#page-coin')
  el.innerHTML = `<div class="coinwrap"><div class="empty-s"><i class="spin"></i>Loading coin…</div></div>`
  let c
  try { c = await fetchCoin(mint) } catch (e) { el.innerHTML = `<div class="coinwrap"><div class="empty-s"><b>coin not found</b><span>${esc(e.message)}</span><a class="pill" href="/" data-link>Back to the deck</a></div></div>`; return }
  if (coinMint !== mint) return
  drawCoin(c)
  if (bags[mint]) getStats(mint).then(() => coinMint === mint && drawCoin(c))
}
function drawCoin(c) {
  const held = bags[c.mint], n = held && bagNums(c.mint)
  $('#page-coin').innerHTML = `<div class="coinwrap">
    <div class="coincard face">${idRow(c)}${tallyHTML(c)}<div class="chart" data-chart="${esc(c.mint)}"></div>
      ${held ? '' : `<div class="lock">${ICON.lock}Stats unlock once you're in</div>`}</div>
    <aside class="coinside">
      ${held ? (n ? `<div class="youre">you're in</div><div class="pnl"><b class="mono ${cls(n.pnl)}">${pct(n.pnl)}</b><span class="mono">${n.valSol.toFixed(3)} SOL · in for ${n.b.sol} SOL</span></div>${statsGrid(n.s)}
          <div class="row"><button class="btn ghost" type="button" data-csell="${esc(c.mint)}">Sell all</button><button class="btn ink" type="button" data-cbuy="${esc(c.mint)}">Add <span class="mono">${S.size}</span> SOL</button></div>`
        : `<div class="wait"><i></i><b>you're in</b><span>Loading the numbers…</span></div>`)
      : `<h3 class="disp">like it?</h3><p class="mute">Just the chart. Get in and the market cap, volume and the rest unlock.</p>
         <div class="sizes" data-sizes></div>
         <div class="acts">
           <div class="act"><button class="bub md nahb" type="button" data-cnah="${esc(c.mint)}" aria-label="Nah">${ICON.l}</button><span>Nah</span></div>
           <div class="act"><button class="bub lg likeb" type="button" data-cbuy="${esc(c.mint)}" aria-label="Like and buy">${ICON.r}</button><span>Like · <b class="mono" data-insize>${S.size}</b> SOL</span></div>
           <div class="act"><button class="bub md saveb" type="button" data-csave="${esc(c.mint)}" aria-label="Save">${ICON.u}</button><span>${saved[c.mint] ? 'Saved' : 'Save'}</span></div>
         </div>`}
      <div class="sharebox"><small>Share this coin</small>${linksHTML(c.mint, { share: true })}</div>
      <a class="more" href="/" data-link>← Back to the deck</a>
    </aside></div>`
  renderSizes()
  const first = drawCoin.last !== c.mint; drawCoin.last = c.mint
  requestAnimationFrame(() => $$('#page-coin [data-chart]').forEach(box => { box.innerHTML = chartSVG(c, box.clientWidth || 400, box.clientHeight || 300, { empty: true, draw: first }) }))
}
async function coinBuy(mint) {
  if (S.busy || needWallet()) return
  const c = byMint(mint); S.busy = 'buy'
  const btn = $(`[data-cbuy="${CSS.escape(mint)}"]`); if (btn) btn.disabled = true
  toast(`Approve ${S.size} SOL into $${c.symbol} in your wallet`)
  burstAt(btn)
  try { await buyCoin(c, S.size); S.busy = false; drawCoin(c); burstAt($('.coincard'), { n: 18, spread: 260 }) } catch (e) { S.busy = false; if (btn) btn.disabled = false; toast(errMsg(e), { err: true }) }
}

// ---------- Bags
export function showBags() {
  const el = $('#page-bags'), held = Object.values(bags).sort((a, b) => b.t - a.t), sv = Object.values(saved).sort((a, b) => b.t - a.t)
  let inSol = 0, val = 0, priced = 0
  for (const b of held) { inSol += b.sol; const n = bagNums(b.mint); if (n) { val += b.sol * (1 + n.pnl / 100); priced++ } }
  const all = priced === held.length && held.length, pnl = inSol ? (val / inSol - 1) * 100 : 0
  el.innerHTML = `<div class="ph"><h1 class="disp">your bags</h1><p>Everything you're in, with the numbers. Coins you saved wait here too.</p></div>
    ${!chain.address() ? `<div class="cta-card"><b>Connect a wallet</b><span>Your bags live in your own wallet. Hodlr never holds your coins.</span><button class="btn ink sm" type="button" data-wallet>Connect</button></div>` : ''}
    <div class="sumrow">
      <div><small>Holding</small><b class="mono">${held.length}</b></div>
      <div><small>In for</small><b class="mono">${inSol.toFixed(2)} SOL</b></div>
      <div><small>Worth now</small><b class="mono">${all ? val.toFixed(2) + ' SOL' : '…'}</b></div>
      <div><small>Overall</small><b class="mono ${all ? cls(pnl) : ''}">${all ? pct(pnl) : '…'}</b></div>
    </div>
    <h4>Holding</h4>
    <div class="tbl">${held.length ? held.map(b => { const n = bagNums(b.mint)
      return `<div class="tr"><a class="tl" href="/coin/${esc(b.mint)}" data-link>${pfp(b, 'pf sm')}<div class="qt"><b>$${esc(b.symbol)}</b><small>${esc(b.name)}</small></div></a>
        <div class="tc mono"><small>Mcap</small>${n ? fmt$(n.s.mcUsd) : '…'}</div><div class="tc mono"><small>In</small>${b.sol} SOL</div>
        <div class="tc mono"><small>Now</small>${n ? n.valSol.toFixed(3) + ' SOL' : '…'}</div><div class="tc mono ${n ? cls(n.pnl) : ''}"><small>PnL</small>${n ? pct(n.pnl) : '…'}</div>
        <button class="s" type="button" data-bsell="${esc(b.mint)}" ${S.busy ? 'disabled' : ''}>Sell</button></div>` }).join('')
      : `<p class="mute pad">Nothing yet. Like a coin in the deck to get in.</p>`}</div>
    <h4>Saved for later</h4>
    <div class="tbl">${sv.length ? sv.map(b => `<div class="tr"><a class="tl" href="/coin/${esc(b.mint)}" data-link>${pfp(b, 'pf sm')}<div class="qt"><b>$${esc(b.symbol)}</b><small>${esc(b.name)}</small></div></a>
        <div class="spark wide" data-chart="${esc(b.mint)}"></div>
        <button class="s" type="button" data-unsave="${esc(b.mint)}">Back to deck</button><button class="s" type="button" data-drop="${esc(b.mint)}" aria-label="Remove">×</button></div>`).join('')
      : `<p class="mute pad">Swipe up on a card to save it here.</p>`}</div>
    <h4>Activity</h4>
    <div class="tbl">${activity.length ? activity.slice(0, 30).map(a => `<div class="tr act-row"><span class="tag ${a.type}">${a.type}</span><b>$${esc(a.symbol || '')}</b>
        <span class="mono mute">${a.sol != null ? a.sol + ' SOL' : ''}${a.pnl != null ? ` · <span class="${cls(a.pnl)}">${pct(a.pnl)}</span>` : ''}</span>
        <span class="mute">${ago(a.t)} ago</span>${a.sig ? `<a class="mute" href="https://solscan.io/tx/${esc(a.sig)}" target="_blank" rel="noopener">tx</a>` : ''}</div>`).join('')
      : `<p class="mute pad">Your buys, sells and launches show up here.</p>`}</div>`
  if (!showBags.done) { showBags.done = 1; kinetic(el.querySelector('.ph h1')) } else el.querySelector('.ph h1').classList.add('still')
  requestAnimationFrame(() => el.querySelectorAll('[data-chart]').forEach(box => { const c = byMint(box.dataset.chart); if (c) box.innerHTML = chartSVG(c, box.clientWidth || 120, box.clientHeight || 30, { thin: 1, grid: false, top: 4, bot: 4, pad: 3 }) }))
}

// ---------- Launch
const L = { image: null, dev: 0.1, name: '', symbol: '', desc: '', x: '' }
export function showLaunch() {
  const el = $('#page-launch')
  if (el.dataset.ready) { previewLaunch(); return }
  el.dataset.ready = 1
  el.innerHTML = `<div class="ph"><h1 class="disp">launch it</h1><p>Your coin goes live on Pump.fun and straight into the Hodlr deck, where people see the chart and nothing else.</p></div>
  <div class="lgrid">
    <form id="lform" class="lform" autocomplete="off" novalidate>
      <div class="fimg">
        <label class="drop" id="drop"><input type="file" id="limg" accept="image/png,image/jpeg,image/gif,image/webp" hidden>
          <span class="dz"><b>Add an image</b><small>PNG, JPG, GIF or WEBP · up to 2 MB · square works best</small></span></label>
      </div>
      <div class="fields">
        <label class="f"><span>Name <em id="cName">0/32</em></span><input id="lname" maxlength="32" placeholder="Gravel Cat" required></label>
        <label class="f"><span>Ticker <em id="cTick">0/10</em></span><div class="pre"><i>$</i><input id="ltick" maxlength="10" placeholder="GRVL" required></div></label>
      </div>
      <label class="f"><span>Description <em id="cDesc">0/500</em></span><textarea id="ldesc" maxlength="500" rows="3" placeholder="What is it? Keep it short."></textarea></label>
      <label class="f"><span>X link <em>optional</em></span><input id="lx" placeholder="https://x.com/… (a profile, post or community)"></label>
      <div class="f"><span>Your first buy <em>optional, goes in the same transaction</em></span>
        <div class="sizes" id="ldev">${[0, 0.1, 0.25, 0.5, 1].map(v => `<button type="button" data-dev="${v}" aria-pressed="${L.dev === v}">${v ? v + ' SOL' : 'None'}</button>`).join('')}</div></div>
      <div class="costs mono" id="lcost"></div>
      <button class="btn go big" type="submit" id="lgo">Launch on Pump.fun</button>
      <p class="mute small">Your coin is created on Pump.fun from your own wallet. Your Hodlr coin page is set as its website. Hodlr takes no fee.</p>
    </form>
    <div class="lprev">
      <small class="mute">How it shows up in the deck</small>
      <div class="pcard"><div class="face" id="lpreview"></div></div>
      <ol class="steps"><li><b>Swipers see the chart.</b> No market cap, no hype numbers.</li><li><b>A like is a buy</b>, straight on Pump.fun.</li><li><b>Likes show on your card</b> for everyone.</li></ol>
    </div>
  </div>
  <div class="ov" id="lov" hidden><div class="ovb"><h3 class="disp" id="lovh">launching</h3><ol id="lsteps"></ol><div id="lovx"></div></div></div>`
  kinetic(el.querySelector('.ph h1'))
  const up = () => { L.name = $('#lname').value; L.symbol = $('#ltick').value.toUpperCase().replace(/[^A-Z0-9]/g, ''); $('#ltick').value = L.symbol; L.desc = $('#ldesc').value; L.x = $('#lx').value; previewLaunch() }
  for (const id of ['#lname', '#ltick', '#ldesc', '#lx']) $(id).addEventListener('input', up)
  $('#limg').addEventListener('change', e => readImg(e.target.files[0]))
  const drop = $('#drop')
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over') })
  drop.addEventListener('dragleave', () => drop.classList.remove('over'))
  drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); readImg(e.dataTransfer.files[0]) })
  $('#lform').addEventListener('submit', e => { e.preventDefault(); launch() })
  previewLaunch()
}
function readImg(f) {
  if (!f) return
  if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) return toast('Use a PNG, JPG, GIF or WEBP image', { err: true })
  if (f.size > 2_000_000) return toast('Image must be under 2 MB', { err: true })
  const r = new FileReader(); r.onload = () => { L.image = r.result; $('#drop').innerHTML = `<input type="file" id="limg" accept="image/png,image/jpeg,image/gif,image/webp" hidden><img src="${L.image}" alt=""><span class="chg">Change</span>`; $('#limg').addEventListener('change', e => readImg(e.target.files[0])); previewLaunch() }
  r.readAsDataURL(f)
}
function previewLaunch() {
  if (!$('#lpreview')) return
  const c = { mint: 'preview', name: L.name || 'Your coin', symbol: L.symbol || 'TICKER', image: L.image, likes: 0, nahs: 0, launched: true, chart: [] }
  $('#lpreview').innerHTML = `${idRow(c)}${tallyHTML(c)}<div class="chart" id="lpchart"></div><div class="lock">${ICON.lock}Stats unlock once you're in</div>`
  requestAnimationFrame(() => { const b = $('#lpchart'); if (b) b.innerHTML = chartSVG(c, b.clientWidth || 300, b.clientHeight || 200, { empty: true }) + '<span class="cnote">The chart starts with the first trade</span>' })
  $('#cName').textContent = `${L.name.length}/32`; $('#cTick').textContent = `${L.symbol.length}/10`; $('#cDesc').textContent = `${L.desc.length}/500`
  $$('#ldev [data-dev]').forEach(b => b.setAttribute('aria-pressed', +b.dataset.dev === L.dev))
  $('#lcost').innerHTML = `<div><span>Network and account rent</span><b>about 0.02 SOL</b></div><div><span>Your first buy</span><b>${L.dev ? L.dev + ' SOL' : 'none'}</b></div><div class="tot"><span>Total from your wallet</span><b>about ${(0.02 + L.dev).toFixed(2)} SOL</b></div>`
  $('#lgo').textContent = L.symbol ? `Launch $${L.symbol} on Pump.fun` : 'Launch on Pump.fun'
}
async function launch() {
  if (S.busy) return
  if (!L.name.trim() || !L.symbol) return toast('Add a name and a ticker', { err: true })
  if (!L.image) return toast('Add an image for your coin', { err: true })
  if (needWallet()) return
  if (S.bal && S.bal < L.dev + 0.03) return toast(`You need about ${(L.dev + 0.03).toFixed(2)} SOL in your wallet for this`, { err: true })
  const steps = ['Uploading image and details', 'Approve in your wallet', 'Confirming on Solana', 'Adding it to the deck']
  $('#lovh').textContent = `launching $${L.symbol}`; $('#lovx').innerHTML = ''
  $('#lsteps').innerHTML = steps.map(t => `<li><i></i>${esc(t)}</li>`).join(''); $('#lov').hidden = false
  const li = $$('#lsteps li'), set = k => li.forEach((l, i) => l.className = i < k ? 'ok' : i === k ? 'run' : '')
  S.busy = 'launch'
  try {
    set(0)
    const mintKeypair = chain.newMint(), mint = mintKeypair.publicKey.toBase58()
    const mr = await fetch('/api/metadata', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: L.name.trim(), symbol: L.symbol, description: L.desc, twitter: L.x, image: L.image, mint }) })
    const meta = await mr.json(); if (!mr.ok) throw new Error(meta.error || 'Upload failed')
    set(1)
    const sig = await chain.launch({ mintKeypair, name: L.name.trim(), symbol: L.symbol, uri: meta.uri, devSol: L.dev }, s => { if (s === 'sent') set(2) })
    set(3)
    await fetch('/api/launched', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mint, sig, name: L.name.trim(), symbol: L.symbol, image: meta.image, creator: chain.address() }) }).catch(() => {})
    set(4); log({ type: 'launch', mint, symbol: L.symbol, sol: L.dev || null, sig })
    if (L.dev) { const tb = await chain.tokenBalance(mint).catch(() => null); if (tb?.ui) { bags[mint] = { mint, name: L.name.trim(), symbol: L.symbol, image: meta.image, chart: [], sol: L.dev, tokens: tb.ui, entryUsd: 0, t: Date.now() }; store(); emit('bags') } }
    const url = `${location.origin}/coin/${mint}`
    $('#lovh').textContent = `$${L.symbol} is live`
    burstAt($('#lovh'), { n: 22, spread: 300 })
    $('#lovx').innerHTML = `<p class="mute">It's on Pump.fun now and joins the Hodlr deck as soon as its chart has a few trades.</p>
      <div class="row"><a class="btn ink" href="/coin/${mint}" data-link data-closeov>Open coin page</a><button class="btn ghost" type="button" data-copy="${esc(url)}">Copy link</button></div>
      <div class="links"><a href="https://x.com/intent/post?text=${encodeURIComponent(`$${L.symbol} just launched on hodlr. pick one, hold on.\n${url}`)}" target="_blank" rel="noopener">${ICON.x}Post it</a><a href="https://pump.fun/coin/${mint}" target="_blank" rel="noopener">Pump.fun</a><a href="https://solscan.io/tx/${esc(sig)}" target="_blank" rel="noopener">Transaction</a></div>`
    Object.assign(L, { image: null, name: '', symbol: '', desc: '', x: '' }); delete $('#page-launch').dataset.ready
  } catch (e) {
    const k = li.findIndex(l => l.className === 'run'); if (k >= 0) li[k].className = 'err'
    $('#lovx').innerHTML = `<p class="err-t">${esc(errMsg(e))}</p><div class="row"><button class="btn ghost" type="button" data-closeov>Close</button></div>`
  } finally { S.busy = false }
}

// ---------- About
export function showAbout() {
  const el = $('#page-about'); if (el.dataset.ready) return; el.dataset.ready = 1
  el.innerHTML = `<section class="hero"><div class="hero-wm" id="heroWm" role="img" aria-label="hodlr"></div><h1 class="disp">pick one,<br>hold on.</h1>
    <p>Pulse trading turned memecoins into a hundred tabs, a hundred numbers and no conviction. Hodlr goes back to basics: one coin, one chart, one decision.</p>
    <div class="row2"><a class="btn go" href="/" data-link>Start swiping</a><a class="btn ghost" href="/launch" data-link>Launch a coin</a></div></section>
  <section class="three">
    <div><span class="n disp">1</span><b>See the chart</b><p>Each card shows the coin and the shape of its chart. No market cap, no volume, no percentage to chase.</p></div>
    <div><span class="n disp">2</span><b>Like it or don't</b><p>Swipe right to like it, which buys at the size you picked, straight on Pump.fun. Left for nah. Up to save it for later.</p></div>
    <div><span class="n disp">3</span><b>Then the numbers</b><p>Once you're in, the card flips: your profit or loss, market cap, volume, buys and sells. Hold the ones you believe in, pass on the rest.</p></div>
  </section>
  <section class="faq"><h2 class="disp">the rules</h2>
    <details open><summary>Where do the coins come from?</summary><p>The busiest Pump.fun coins, refreshed every few minutes, plus coins launched here. Every coin is checked on-chain to be a real Pump.fun coin, so copycat tokens never show up.</p></details>
    <details><summary>Who holds my money?</summary><p>You do. Every buy, sell and launch is signed in your own wallet and goes straight to Pump.fun. Hodlr never holds funds.</p></details>
    <details><summary>What does Hodlr charge?</summary><p>Nothing. Pump.fun's own trading fees and Solana network fees apply as normal.</p></details>
    <details><summary>Why hide the numbers?</summary><p>Because the numbers are what make you rotate. Deciding from the chart alone keeps you on one coin at a time.</p></details>
    <details><summary>What do the bubbles on a card mean?</summary><p>How many people on Hodlr liked (bought), passed on and saved that coin. One count per person, coin and direction per day.</p></details>
  </section>
  <p class="mute small center-t">Memecoins are extremely risky and most go to zero. Nothing on Hodlr is financial advice.</p>`
  kinetic(el.querySelector('.hero h1'))
  fetch('/wordmark.svg').then(r => r.text()).then(svg => {
    const vb = /viewBox="([^"]+)"/.exec(svg)?.[1], paths = svg.match(/<path[^>]*\/>/g) || []
    $('#heroWm').innerHTML = `<svg viewBox="${vb}">${paths.map((p, i) => `<g class="ltr" style="--i:${i}">${p}</g>`).join('')}</svg>`
  }).catch(() => { $('#heroWm').innerHTML = '<img src="/wordmark.svg" alt="">' })
  el.querySelectorAll('.three > div').forEach((d, i) => { d.classList.add('rise'); d.style.setProperty('--i', i + 3) })
}

// ---------- page-level clicks
export function initPages() {
  document.addEventListener('click', e => {
    const t = e.target.closest('button,a'); if (!t) return
    if (t.dataset.top) { topTab = t.dataset.top; $$('[data-top]').forEach(b => b.setAttribute('aria-selected', b.dataset.top === topTab)); drawTop() }
    if (t.dataset.dev != null && t.closest('#ldev')) { L.dev = +t.dataset.dev; previewLaunch() }
    if (t.dataset.cbuy) coinBuy(t.dataset.cbuy)
    if (t.dataset.csell) { const m = t.dataset.csell; t.disabled = true; sellCoin(m).then(() => drawCoin(byMint(m))).catch(err => { t.disabled = false; toast(errMsg(err), { err: true }) }) }
    if (t.dataset.cnah) { tally(t.dataset.cnah, 'l'); toast('Noted. Moving on.'); history.pushState(null, '', '/'); emit('route') }
    if (t.dataset.csave) { const c = byMint(t.dataset.csave); saved[c.mint] = { mint: c.mint, name: c.name, symbol: c.symbol, image: c.image, chart: c.chart, t: Date.now() }; store(); tally(c.mint, 'u'); toast(`Saved $${c.symbol}`); drawCoin(c) }
    if (t.dataset.bsell) { const m = t.dataset.bsell; t.disabled = true; sellCoin(m).then(showBags).catch(err => { t.disabled = false; toast(errMsg(err), { err: true }) }) }
    if (t.dataset.unsave) { const m = t.dataset.unsave; delete saved[m]; store(); pin(m); history.pushState(null, '', '/'); emit('route') }
    if (t.dataset.drop) { delete saved[t.dataset.drop]; store(); showBags() }
    if (t.dataset.share) { const c = byMint(t.dataset.share); window.open(`https://x.com/intent/post?text=${encodeURIComponent(`$${c?.symbol || ''} on hodlr. just the chart.\n${location.origin}/coin/${t.dataset.share}`)}`, '_blank', 'noopener') }
    if ('closeov' in t.dataset) $('#lov').hidden = true
  })
  on('bags', () => { const p = document.body.dataset.page; if (p === 'bags') showBags(); if (p === 'coin' && coinMint && byMint(coinMint)) drawCoin(byMint(coinMint)) })
}
export const refreshPage = () => { const p = document.body.dataset.page; if (p === 'bags') showBags() }
