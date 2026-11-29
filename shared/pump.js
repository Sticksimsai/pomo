// Pump.fun trades built with Pump's official SDK, signed in the user's wallet.
// Coins still on their bonding curve trade on the curve; graduated coins trade on their PumpSwap pool.
import { PublicKey, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } from '@solana/web3.js'
import BN from 'bn.js'

export const WSOL = 'So11111111111111111111111111111111111111112'
const isSol = k => { const s = k?.toBase58?.(); return !s || s === WSOL || s === '11111111111111111111111111111111' }

async function tokenProgramOf(conn, mint) {
  const info = await conn.getAccountInfo(mint)
  if (!info) throw new Error('Coin not found on-chain')
  return info.owner
}
function check(bc, quoteMint) {
  if (bc.complete) { const e = new Error('graduated'); e.graduated = true; throw e }
  if (!isSol(quoteMint)) throw new Error('Only SOL-priced Pump.fun coins are supported')
}
async function toTx(conn, user, ixs, units) {
  const { blockhash } = await conn.getLatestBlockhash('confirmed')
  const msg = new TransactionMessage({
    payerKey: user, recentBlockhash: blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 200_000 }), ...ixs],
  }).compileToV0Message()
  return new VersionedTransaction(msg)
}

// P is the @pump-fun/pump-sdk module: the site passes the ESM build, the server the CommonJS one
export const makePump = (P, S) => {
const { OnlinePumpSdk, PUMP_SDK, getBuyTokenAmountFromSolAmount, getSellSolAmountFromTokenAmount } = P
async function buildPumpBuy(conn, { mint, owner, sol, slippageBps = 500 }) {
  const m = new PublicKey(mint), user = new PublicKey(owner), sdk = new OnlinePumpSdk(conn)
  const tokenProgram = await tokenProgramOf(conn, m)
  const [global, feeConfig, st] = await Promise.all([sdk.fetchGlobal(), sdk.fetchFeeConfig().catch(() => null), sdk.fetchBuyState(m, user, tokenProgram)])
  check(st.bondingCurve, st.quoteMint)
  const solAmount = new BN(Math.round(sol * 1e9))
  const amount = getBuyTokenAmountFromSolAmount({
    global, feeConfig, mintSupply: st.bondingCurve.tokenTotalSupply, bondingCurve: st.bondingCurve, amount: solAmount,
    quoteMint: st.quoteMint, quoteTransferFee: st.quoteTransferFee,
  })
  if (amount.lten(0)) throw new Error('Buy is too small')
  const ixs = await PUMP_SDK.buyInstructions({
    global, bondingCurveAccountInfo: st.bondingCurveAccountInfo, bondingCurve: st.bondingCurve,
    associatedUserAccountInfo: st.associatedUserAccountInfo, mint: m, user, amount, solAmount, slippage: slippageBps / 100, tokenProgram,
  })
  return { transactions: [await toTx(conn, user, ixs, 300_000)], tokensRaw: amount.toString() }
}

async function buildPumpSell(conn, { mint, owner, rawAmount, slippageBps = 800 }) {
  const m = new PublicKey(mint), user = new PublicKey(owner), sdk = new OnlinePumpSdk(conn)
  const tokenProgram = await tokenProgramOf(conn, m)
  const [global, feeConfig, st] = await Promise.all([sdk.fetchGlobal(), sdk.fetchFeeConfig().catch(() => null), sdk.fetchSellState(m, user, tokenProgram)])
  check(st.bondingCurve, st.quoteMint)
  const amount = new BN(String(rawAmount))
  const solAmount = getSellSolAmountFromTokenAmount({
    global, feeConfig, mintSupply: st.bondingCurve.tokenTotalSupply, bondingCurve: st.bondingCurve, amount, quoteTransferFee: st.quoteTransferFee,
  })
  const ixs = await PUMP_SDK.sellInstructions({
    global, bondingCurveAccountInfo: st.bondingCurveAccountInfo, bondingCurve: st.bondingCurve, mint: m, user, amount, solAmount,
    slippage: slippageBps / 100, tokenProgram, mayhemMode: !!st.bondingCurve.isMayhemMode, cashback: !!st.bondingCurve.isCashbackCoin,
  })
  return { transactions: [await toTx(conn, user, ixs, 250_000)], solOutLamports: solAmount.toString() }
}
// Graduated coins trade on their Pump.fun pool (PumpSwap). S is the @pump-fun/pump-sdk/swap module.
async function buildPumpPoolBuy(conn, { poolId, owner, sol, slippageBps = 500 }) {
  const user = new PublicKey(owner), amm = new S.OnlinePumpAmmSdk(conn)
  const st = await amm.swapSolanaState(new PublicKey(poolId), user)
  const ixs = await S.PUMP_AMM_SDK.buyQuoteInput(st, new BN(Math.round(sol * 1e9)), slippageBps / 100)
  return { transactions: [await toTx(conn, user, ixs, 400_000)] }
}
async function buildPumpPoolSell(conn, { poolId, owner, rawAmount, slippageBps = 800 }) {
  const user = new PublicKey(owner), amm = new S.OnlinePumpAmmSdk(conn)
  const st = await amm.swapSolanaState(new PublicKey(poolId), user)
  const ixs = await S.PUMP_AMM_SDK.sellBaseInput(st, new BN(String(rawAmount)), slippageBps / 100)
  return { transactions: [await toTx(conn, user, ixs, 400_000)] }
}
// Tries the curve first and falls back to the coin's canonical PumpSwap pool once it has graduated
const poolOf = mint => P.canonicalPumpPoolPda(new PublicKey(mint)).toBase58()
async function buyAuto(conn, { mint, owner, sol, slippageBps }) {
  try { return await buildPumpBuy(conn, { mint, owner, sol, slippageBps }) }
  catch (e) { if (!e.graduated) throw e; return buildPumpPoolBuy(conn, { poolId: poolOf(mint), owner, sol, slippageBps }) }
}
async function sellAuto(conn, { mint, owner, rawAmount, slippageBps }) {
  try { return await buildPumpSell(conn, { mint, owner, rawAmount, slippageBps }) }
  catch (e) { if (!e.graduated) throw e; return buildPumpPoolSell(conn, { poolId: poolOf(mint), owner, rawAmount, slippageBps }) }
}
// New coin on Pump.fun, with an optional dev buy in the same transaction. The mint keypair signs here; the wallet signs after.
async function buildPumpLaunch(conn, { mintKeypair, owner, name, symbol, uri, devSol = 0 }) {
  const user = new PublicKey(owner), mint = mintKeypair.publicKey, sdk = new OnlinePumpSdk(conn)
  const global = await sdk.fetchGlobal()
  let ixs
  if (devSol > 0) {
    const feeConfig = await sdk.fetchFeeConfig().catch(() => null)
    const solAmount = new BN(Math.round(devSol * 1e9))
    const amount = getBuyTokenAmountFromSolAmount({ global, feeConfig, mintSupply: null, bondingCurve: null, amount: solAmount })
    ixs = await PUMP_SDK.createV2AndBuyInstructions({ global, mint, name, symbol, uri, creator: user, user, amount, solAmount, mayhemMode: false })
  } else {
    ixs = [await PUMP_SDK.createV2Instruction({ mint, name, symbol, uri, creator: user, user, mayhemMode: false })]
  }
  const tx = await toTx(conn, user, ixs, 450_000)
  tx.sign([mintKeypair])
  return tx
}
return { buildPumpBuy, buildPumpSell, buildPumpPoolBuy, buildPumpPoolSell, buyAuto, sellAuto, poolOf, buildPumpLaunch }
}
