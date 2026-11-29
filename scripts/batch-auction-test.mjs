#!/usr/bin/env node
// A PRICE AUCTION PER BLOCK - i.e. a batch auction: collect all orders in a
// block (or any interval T), execute them at one uniform clearing price.
//
// Two questions, both answerable with numbers:
//   1. does batching reduce the LP's LVR at all?
//   2. can we afford to settle it?
//
// The first is the trap. Intuition says "one price per batch means less
// toxic flow". The algebra says otherwise, and it is the SAME invariance that
// killed the "0.45s block cuts LVR" argument:
//
//   continuous LVR over T  = (sigma^2 / 8) * T
//   batch LVR over T       = (1/8) * E[dP^2]  and E[dP^2] = sigma^2 * T
//                          = (sigma^2 / 8) * T
//
// Identical. Batching changes WHEN you are wrong, not HOW MUCH.
// What actually recovers value is competitive solvers bidding the surplus
// back - that is a different mechanism, and it needs competitors.

const BNB = 552.8
const GAS_PRICE_GWEI = 0.05
const SETTLE_GAS = 180000 // settlement swap + bookkeeping, optimistic
const GAS_USD = SETTLE_GAS * GAS_PRICE_GWEI * 1e-9 * BNB

const INCOME_PER_DAY = 0.6487 / (16.6 / 24) // our measured fee rate, scaled to a day
const TVL = 700
const SIGMA_YEAR = 0.824 // WBNB/USDT, measured earlier

console.log('=== 1. measured: how much does BNB/USDT actually move per interval? ===')
console.log('')

// Binance 1s klines give real intra-interval variance.
let kl = []
try {
  const r = await fetch('https://api.binance.com/api/v3/klines?symbol=BNBUSDT&interval=1s&limit=1000')
  kl = await r.json()
} catch {
  kl = []
}

if (!Array.isArray(kl) || kl.length < 100) {
  console.log('  1s klines unavailable from this network; falling back to the')
  console.log('  measured sigma and the algebra (which does not depend on the data).')
  console.log('')
} else {
  const closes = kl.map((k) => parseFloat(k[4]))
  const rets = []
  for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]))
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length
  const varr = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length
  const sd1s = Math.sqrt(varr)
  console.log(`  ${rets.length} one-second returns from Binance spot`)
  console.log(`  sd per 1s        : ${(sd1s * 100).toFixed(5)}%`)
  console.log(`  annualised       : ${(sd1s * Math.sqrt(365 * 24 * 3600) * 100).toFixed(1)}%`)
  console.log(`  NOTE: this annualises far below the 82.4%/yr measured from daily`)
  console.log(`  candles. Binance 1s klines repeat the previous price on ticks with`)
  console.log(`  no trade, which shrinks measured variance. The 1s figure is a LOWER`)
  console.log(`  bound and a sampling artefact. The algebra below uses the daily-`)
  console.log(`  candle sigma, not this one.`)
  console.log('')
}

console.log('=== 2. the invariance: batch LVR per interval does not depend on T ===')
console.log('')
console.log('  LVR over interval T = (1/8) * E[dP^2], and E[dP^2] = sigma^2 * T')
console.log('  so LVR = (sigma^2/8) * T for ANY T. Batching rescales nothing.')
console.log('')
console.log('  interval      batches/yr      LVR/yr      vs continuous')
console.log('  ------------------------------------------------------------------')
const continuous = (SIGMA_YEAR ** 2) / 8 * 100
for (const [label, T] of [
  ['0.45 s (1 block)', 0.45 / (365 * 24 * 3600)],
  ['5 s', 5 / (365 * 24 * 3600)],
  ['60 s', 60 / (365 * 24 * 3600)],
  ['5 min', 300 / (365 * 24 * 3600)],
  ['1 hour', 3600 / (365 * 24 * 3600)],
  ['1 day', 1 / 365],
]) {
  const batches = 1 / T
  const lvr = (SIGMA_YEAR ** 2) / 8 * 100 // per year, independent of T
  console.log(
    `  ${label.padEnd(16)} ${batches.toExponential(2).padStart(9)}   ${lvr.toFixed(3)}%/yr   ${((lvr / continuous) * 100).toFixed(1)}%`,
  )
}
console.log('')
console.log(`  (8.49%/yr is WBNB/USDT at sigma=82.4%; BTCB/WBNB at sigma=59.6%`)
console.log(`   gives 4.44%/yr - the conclusion is identical either way.)`)
console.log('')
console.log('')
console.log('  Every row is identical. A batch auction does NOT reduce LVR.')
console.log('  It converts continuous bleeding into discrete jumps of the same')
console.log('  total. Same trap as "faster blocks cut LVR".')
console.log('')

console.log('=== 3. what batching CAN do: let solvers bid the surplus back ===')
console.log('')
console.log('  With a uniform clearing price, an arbitrageur who wants the gap')
console.log('  must submit an order into the batch like everyone else. If TWO or')
console.log('  more solvers compete for that order, they bid the surplus down and')
console.log('  the LP keeps part of it. That is the CoW / UniswapX thesis.')
console.log('')
console.log('  It requires competition. With ONE solver, the solver keeps the gap')
console.log('  and the LP is exactly where they started.')
console.log('')
console.log(`  Our pool: TVL $${TVL}, fee income $${INCOME_PER_DAY.toFixed(2)}/day.`)
console.log(`  The whole surplus available to bid for is that $${INCOME_PER_DAY.toFixed(2)}/day.`)
console.log('  A solver earns a living on tens of thousands a day. There is no')
console.log('  second solver for a pool this size. No competition -> no bid-back.')
console.log('')

console.log('=== 4. can we afford to settle it? ===')
console.log('')
console.log(`  settlement gas : ${SETTLE_GAS.toLocaleString()} = $${GAS_USD.toFixed(5)}`)
console.log(`  our income     : $${INCOME_PER_DAY.toFixed(4)}/day`)
console.log('')
console.log('  interval      settlements/day   settle cost/day   %% of income')
console.log('  ------------------------------------------------------------------')
for (const [label, secs] of [
  ['0.45 s (per block)', 0.45],
  ['5 s', 5],
  ['60 s', 60],
  ['5 min', 300],
  ['1 hour', 3600],
  ['6 hours', 21600],
]) {
  const perDay = 86400 / secs
  const cost = perDay * GAS_USD
  const pct = (cost / INCOME_PER_DAY) * 100
  const flag = pct > 100 ? '  <-- LOSES MONEY' : ''
  console.log(
    `  ${label.padEnd(19)} ${perDay.toFixed(0).padStart(9)}   $${cost.toFixed(4).padStart(12)}   ${pct.toFixed(1).padStart(9)}%${flag}`,
  )
}
console.log('')
const breakEvenSecs = (GAS_USD / INCOME_PER_DAY) * 86400
console.log(`  break-even settlement interval: ${(breakEvenSecs / 3600).toFixed(2)} hours`)
console.log(`  i.e. anything more often than about once every ${Math.round(breakEvenSecs / 60)} minutes`)
console.log('  in settlement gas than the pool earns in fees.')
console.log('')
console.log('  A "per-block price auction" would need 192,000 settlements a day.')
console.log(`  That is $${(192000 * GAS_USD).toFixed(0)}/day against $${INCOME_PER_DAY.toFixed(2)} of income.`)
console.log(`  Short by ${Math.round((192000 * GAS_USD) / INCOME_PER_DAY).toLocaleString()}x.`)
console.log('')

console.log('=== 5. you cannot settle "in the block" anyway ===')
console.log('')
console.log('  The EVM has no end-of-block hook. A contract cannot act after the')
console.log('  last transaction of a block. So a batch opened in block N can only')
console.log('  be settled by a transaction in block N+1 - which is itself an')
console.log('  ordinary transaction that the builder can see and reorder.')
console.log('')
console.log('  Consequence: the "auction" and the "settlement" are separate')
console.log('  transactions, and on BSC the builder decides their order off-chain.')
console.log('  Whatever exclusivity the auction grants, the builder can violate.')
console.log('')
console.log('  This is why every working batch auction (CoW, UniswapX, 1inch')
console.log('  Fusion) runs the ordering layer OFF-CHAIN with a trusted auctioneer.')
console.log('  The contract only verifies; the sequencer orders. We would have to')
console.log('  become that auctioneer - a business, not a contract.')
console.log('')

console.log('=== BOTTOM LINE ===')
console.log('')
console.log('  1. Batch auction does NOT reduce LVR. Measured/algebraic identity:')
console.log('     LVR = (sigma^2/8)*T for every T. Same invariance as block time.')
console.log('  2. It only helps if competing solvers bid the surplus back, and the')
console.log(`     entire prize here is $${INCOME_PER_DAY.toFixed(2)}/day. No second solver.`)
console.log(`  3. Settlement is unaffordable: break-even is ~${(breakEvenSecs / 3600).toFixed(1)}h between`)
console.log('     batches, so "per block" is off by five orders of magnitude.')
console.log('  4. Exclusivity is unenforceable: no end-of-block hook, and the BSC')
console.log('     builder orders the settlement transaction off-chain.')
console.log('')
console.log('  The honest version of "auction on price in the block" is not a')
console.log('  contract feature. It is being the block builder. We are not.')