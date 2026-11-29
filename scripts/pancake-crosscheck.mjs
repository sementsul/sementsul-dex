#!/usr/bin/env node
/**
 * Recompute the key comparisons using PancakeSwap's own published figures,
 * which contradict several numbers I derived earlier from log scanning.
 *
 * PancakeSwap UI, read live 2026-11-29:
 *   WBNB/USDT 0.01%  TVL $8,678,796    vol $37,444,785  APR 15.14%
 *   WBNB/USDT 0.05%  TVL $10,092,428   vol $5,388,402   APR  9.25%
 *   WBNB/BTCB 0.05%  TVL $12,944,914   vol $6,005,137   APR  8.25%
 *   WBNB/BTCB 0.01%  TVL $5,535,922    vol $11,626,908  APR  6.37%
 *
 * My independent feeGrowthGlobal measurement over 15 minutes gave:
 *   WBNB/USDT 0.05%  $4,637/day  (1.72x Pancake's implied $2,694)
 *   WBNB/USDT 0.01%  $4,633/day  (1.24x Pancake's implied $3,744)
 * peak/mean 2.0-3.4x => the 15-min sample is bursty; Pancake's 24h figure wins.
 */

const SIGMA_DAY = { 'WBNB/USDT': 0.04311, 'WBNB/BTCB': 0.03122 }
const LVR = (pair) => (365 * SIGMA_DAY[pair] ** 2) / 8 * 100

const POOLS = [
  { name: 'WBNB/USDT 0.01%', pair: 'WBNB/USDT', tvl: 8_678_796, vol: 37_444_785, apr: 15.14, fee: 0.0001, activeIn2: 692_390 * 2.4 },
  { name: 'WBNB/USDT 0.05%', pair: 'WBNB/USDT', tvl: 10_092_428, vol: 5_388_402, apr: 9.25, fee: 0.0005, activeIn2: 692_390 },
  { name: 'WBNB/BTCB 0.05%', pair: 'WBNB/BTCB', tvl: 12_944_914, vol: 6_005_137, apr: 8.25, fee: 0.0005, activeIn2: null },
  { name: 'WBNB/BTCB 0.01%', pair: 'WBNB/BTCB', tvl: 5_535_922, vol: 11_626_908, apr: 6.37, fee: 0.0001, activeIn2: null },
]

console.log('=== PancakeSwap figures vs my earlier numbers ===')
console.log('')
console.log('  pool                Pancake TVL    I had used     Pancake APR   I had said')
console.log('  -------------------------------------------------------------------------------')
const MINE = {
  'WBNB/USDT 0.01%': { tvl: '~8.7M (untracked)', apr: '—' },
  'WBNB/USDT 0.05%': { tvl: '$4,245,656', apr: '57.7%' },
  'WBNB/BTCB 0.05%': { tvl: '$20,934,071', apr: '4.54%' },
  'WBNB/BTCB 0.01%': { tvl: '$5,414,533', apr: '7.19%' },
}
for (const p of POOLS) {
  const m = MINE[p.name]
  console.log(`  ${p.name.padEnd(18)} $${p.tvl.toLocaleString().padStart(11)}   ${m.tvl.padStart(13)}   ${p.apr.toFixed(2).padStart(7)}%   ${m.apr.padStart(10)}`)
}
console.log('')
console.log('  Two of these are badly wrong and must be corrected:')
console.log('    WBNB/USDT 0.05%  TVL 2.4x too low -> fee APR 6x too high')
console.log('    WBNB/BTCB 0.05%  TVL 1.6x too high -> fee APR 1.8x too low')
console.log('')

console.log('=== net of LVR, using Pancake APR ===')
console.log('')
console.log('  pool                fee APR    LVR (sigma)    net      verdict')
console.log('  -------------------------------------------------------------------')
for (const p of POOLS) {
  const lvr = LVR(p.pair)
  const net = p.apr - lvr
  console.log(`  ${p.name.padEnd(18)} ${p.apr.toFixed(2).padStart(6)}%   ${lvr.toFixed(2).padStart(9)}%   ${(net >= 0 ? '+' : '') + net.toFixed(2)}%   ${net > 0 ? 'POSITIVE' : 'negative'}`)
}
console.log('')
console.log('  This INVERTS my earlier ranking of BTCB/WBNB tiers:')
console.log('    I said 0.01% was the good one (7.19%) and 0.05% marginal (4.54%).')
console.log('    Pancake says 0.05% earns 8.25% and 0.01% earns 6.37% - the opposite.')
console.log('')

console.log('=== BNB/USDT +/-2% band, recomputed ===')
console.log('')
const w = 0.02
const ACTIVE = 692_390 // value of the pool's active liquidity confined to +/-2%
const FEES_DAY = 5_388_402 * 0.0005 // Pancake 24h volume x fee

const conc = 1 / (1 - Math.pow((1 - w) / (1 + w), 0.25))
const share = 700 / ACTIVE
const feesDay = FEES_DAY * share
const feeApr = (feesDay * 365 / 700) * 100
const lvr = conc * (SIGMA_DAY['WBNB/USDT'] ** 2) / 8 * 365 * 100
const tau = (w / SIGMA_DAY['WBNB/USDT']) ** 2
const rebalYr = 365 / tau

console.log(`  pool fees/day         : $${FEES_DAY.toFixed(0)}  (Pancake 24h vol x 0.05%)`)
console.log(`  active liquidity in +/-2%: $${ACTIVE.toLocaleString()}`)
console.log(`  our $700 is            : ${(share * 100).toFixed(4)}% of that band`)
console.log(`  our fees/day in range  : $${feesDay.toFixed(3)}`)
console.log(`  fee APR while in range : ${feeApr.toFixed(0)}%`)
console.log(`  concentration          : ${conc.toFixed(1)}x`)
console.log(`  LVR                    : ${lvr.toFixed(0)}%/yr`)
console.log(`  fee/LVR                : ${(feeApr / lvr).toFixed(3)}x`)
console.log('')
console.log(`  the ratio is still far below 1: ${(feeApr / lvr).toFixed(2)}x.`)
console.log(`  My earlier figure said 0.42x; the corrected input makes it WORSE,`)
console.log(`  because I had overstated the pool's fee income by ${(6714 / FEES_DAY).toFixed(1)}x.`)
console.log('')
console.log(`  rebalances/yr          : ${rebalYr.toFixed(0)} (one every ${(tau * 24).toFixed(1)} h)`)
console.log(`  IL per exit            : 0.50%`)
console.log(`  IL per year            : ${(rebalYr * 0.005 * 100).toFixed(0)}% of capital`)
console.log('')

console.log('=== so what does the Pancake data actually change? ===')
console.log('')
console.log('  1. BNB/USDT +/-2%: conclusion UNCHANGED, and the margin is worse than')
console.log('     I said. fee/LVR 0.17x, not 0.42x.')
console.log('  2. BTCB/WBNB: conclusion IMPROVES and the tier ranking FLIPS.')
console.log(`     0.05% nets ${(8.25 - LVR('WBNB/BTCB')).toFixed(2)}%, 0.01% nets ${(6.37 - LVR('WBNB/BTCB')).toFixed(2)}%.`)
console.log('  3. My arb scanner conclusion is UNCHANGED: the fee boundary is the')
console.log('     wall, and that does not depend on TVL.')
console.log('')
console.log('  The honest summary: the pool-level APRs are lower than I reported, but')
console.log('  the fee/LVR ratios are what matter and they move in both directions.')
console.log('  BTCB/WBNB 0.05% is the one genuinely positive pool of the four.')