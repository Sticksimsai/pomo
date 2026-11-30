// Wallet connection and Pump.fun trades for Hodlr (Solana mainnet).
// Transactions are built with Pump's SDK, signed in the user's wallet and sent through /api/rpc.
import { Connection, PublicKey, Keypair } from '@solana/web3.js'
import { getWallets } from '@wallet-standard/app'
import * as PumpSdk from '@pump-fun/pump-sdk'
import * as PumpSwapSdk from '@pump-fun/pump-sdk/swap'
import { makePump } from '../shared/pump.js'
const { buyAuto, sellAuto, buildPumpLaunch } = makePump(PumpSdk, PumpSwapSdk)

export const conn = new Connection(location.origin + '/api/rpc', { commitment: 'confirmed', disableRetryOnRateLimit: true })
const CHAIN = 'solana:mainnet'
let wallet = null, account = null
const subs = new Set()
const emit = () => subs.forEach(f => f(address()))

export const address = () => account?.address || null
export const onChange = f => { subs.add(f); return () => subs.delete(f) }
const usable = w => w.features['standard:connect'] && w.features['solana:signTransaction'] && w.chains.some(c => c.startsWith('solana:'))
export const listWallets = () => getWallets().get().filter(usable)
export const onWalletsRegistered = f => getWallets().on('register', f)

export async function connect(w, silent = false) {
  const { accounts } = await w.features['standard:connect'].connect(silent ? { silent: true } : undefined)
  if (!accounts?.length) throw new Error('No account in wallet')
  wallet = w; account = accounts[0]
  try { localStorage.setItem('pomo.wallet', w.name) } catch {}
  w.features['standard:events']?.on('change', ({ accounts: a }) => {
    if (!a) return
    account = a[0] || null
    if (!account) wallet = null
    emit()
  })
  emit()
  return account.address
}

export async function autoConnect() {
  let name = null
  try { name = localStorage.getItem('pomo.wallet') } catch {}
  const w = name && listWallets().find(x => x.name === name)
  if (!w) return null
  try { return await connect(w, true) } catch { return null }
}

export async function disconnect() {
  try { await wallet?.features['standard:disconnect']?.disconnect() } catch {}
  wallet = null; account = null
  try { localStorage.removeItem('pomo.wallet') } catch {}
  emit()
}

const need = () => { if (!account) throw new Error('Connect a wallet first') }
const me = () => new PublicKey(account.address)

async function confirm(sig, raw) {
  const start = Date.now()
  let lastSend = start
  while (Date.now() - start < 90_000) {
    await new Promise(r => setTimeout(r, 1500))
    const { value } = await conn.getSignatureStatuses([sig])
    const s = value[0]
    if (s?.err) throw new Error('Transaction failed on-chain: ' + JSON.stringify(s.err))
    if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) return sig
    if (Date.now() - lastSend > 6000) { lastSend = Date.now(); conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {}) }
  }
  throw new Error('Not confirmed in time. Check your wallet history before trying again.')
}

async function signSend(txs, onStatus) {
  need()
  onStatus?.('sign')
  const outs = await wallet.features['solana:signTransaction'].signTransaction(...txs.map(tx => ({ account, transaction: tx.serialize(), chain: CHAIN })))
  let sig
  for (const o of outs) {
    sig = await conn.sendRawTransaction(o.signedTransaction, { skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 })
    onStatus?.('sent', sig)
    await confirm(sig, o.signedTransaction)
  }
  return sig
}

export async function solBalance() {
  if (!account) return 0
  return (await conn.getBalance(me())) / 1e9
}

export async function tokenBalance(mint) {
  need()
  const r = await conn.getParsedTokenAccountsByOwner(me(), { mint: new PublicKey(mint) })
  let raw = 0n, ui = 0
  for (const a of r.value) { const t = a.account.data.parsed.info.tokenAmount; raw += BigInt(t.amount); ui += Number(t.uiAmount || 0) }
  return { raw: raw.toString(), ui }
}

// Trades go straight to Pump.fun: the bonding curve while the coin is on it, its PumpSwap pool after it graduates
export async function buy(mint, sol, onStatus) {
  need(); onStatus?.('build')
  const b = await buyAuto(conn, { mint, owner: address(), sol, slippageBps: 500 })
  return signSend(b.transactions, onStatus)
}

export async function sell(mint, rawAmount, onStatus) {
  need(); onStatus?.('build')
  const b = await sellAuto(conn, { mint, owner: address(), rawAmount, slippageBps: 800 })
  return signSend(b.transactions, onStatus)
}

// New coin on Pump.fun. The mint keypair is made in the browser and never leaves it.
export const newMint = () => Keypair.generate()
export async function launch({ mintKeypair, name, symbol, uri, devSol }, onStatus) {
  need(); onStatus?.('build')
  const tx = await buildPumpLaunch(conn, { mintKeypair, owner: address(), name, symbol, uri, devSol })
  return signSend([tx], onStatus)
}
