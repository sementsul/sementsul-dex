#!/usr/bin/env node
/**
 * What can $630 actually earn on a DEX right now, honestly?
 *
 * Everything negative was measured this session:
 *   arbitrage      5386 cycles, all negative
 *   rebalancing    -$4.47/mo at +/-5%, -$0.52/mo at +/-10%
 *   narrow band    fee/LVR 0.17x
 *   zero-fee pool  -$59/yr
 *
 * These are NOT negative:
 *   passive full-range LP in a pool whose fee APR exceeds LVR
 *   farm rewards on top of that
 *
 * The point of this script: show the number, not the strategy. On $630 the
 * answer is dominated by the size of the capital, not by which pool.
 */

const CAP = 630

// measured from PancakeSwap UI (live) and my own sigma measurements
const POOLS = [
  { name: 'WBNB/USDT 0.01%', tvl: 8_678_796, vol: 37_444_785, fee: 0.0001, sigma: 0.04311, cakeApr: null },
  { name: 'WBNB/USDT 0.05%', tvl: 10_092_428, vol: 5_388_402, fee: 0.0005, sigma: 0.04311, cakeApr: 6.52 },
  { name: 'WBNB/BTCB 0.05%', tvl: 12_944_914, vol: 6_005_137, fee: 0.0005, sigma: 0.03122, cakeApr: 1.59 },
  { name: 'WBNB/BTCB 0.01%', tvl: 5_535_922, vol: 11_626_908, fee: 0.0001, sigma: 0.03122, cakeApr: null },
]

const lvrApr = (s) => (s ** 2 * 365) / 8

console.log('=== what a passive full-range position earns ===')
console.log('')
console.log('  Full range means E = 1, so LVR = sigma^2*365/8 exactly.')
console.log('  No rebalancing, no gas, no bot. Just sit in the pool.')
console.log('')
console.log('  pool                fee APR    LVR      NET APR    on $630/yr   $/month')
console.log('  -------------------------------------------------------------------------------')

const results = []
for (const p of POOLS) {
  const feeApr = (p.vol * p.fee * 365) / p.tvl
  const lvr = lvrApr(p.sigma)
  const net = feeApr - lvr
  const usd = net * CAP
  results.push({ ...p, feeApr, lvr, net, usd, withCake: p.cakeApr ? net + p.cakeApr / 100 : net })
  console.log(
    `  ${p.name.padEnd(18)} ${(feeApr * 100).toFixed(2).padStart(6)}%   ${(lvr * 100).toFixed(2).padStart(5)}%   ${((net >= 0 ? '+' : '') + (net * 100).toFixed(2)).padStart(7)}%   ${('$' + usd.toFixed(0)).padStart(11)}   ${('$' + (usd / 12).toFixed(2)).padStart(8)}`,
  )
}
console.log('')

console.log('=== with CAKE farm rewards on top (where eligible) ===')
console.log('')
console.log('  farm APR is measured on pool TVL at 100% staked; a $630 position is')
console.log('  far below any concentration threshold, so it gets the base rate.')
console.log('')
console.log('  pool                net LP    + farm    TOTAL     $/yr     $/month')
console.log('  -------------------------------------------------------------------------')
for (const r of results) {
  if (!r.cakeApr) {
    console.log(`  ${r.name.padEnd(18)} ${((r.net * 100).toFixed(2) + '%').padStart(7)}   ${'no farm'.padStart(7)}   ${((r.net * 100).toFixed(2) + '%').padStart(7)}   ${('$' + r.usd.toFixed(0)).padStart(6)}   ${('$' + (r.usd / 12).toFixed(2)).padStart(8)}`)
    continue
  }
  console.log(
    `  ${r.name.padEnd(18)} ${((r.net * 100).toFixed(2) + '%').padStart(7)}   ${(r.cakeApr.toFixed(2) + '%').padStart(7)}   ${((r.withCake * 100).toFixed(2) + '%').padStart(7)}   ${('$' + (r.withCake * CAP).toFixed(0)).padStart(6)}   ${('$' + ((r.withCake * CAP) / 12).toFixed(2)).padStart(8)}`,
  )
}
console.log('')

console.log('=== the honest framing ===')
console.log('')
const best = results.reduce((a, b) => (b.net > a.net ? b : a))
const bestFarm = results.filter((r) => r.cakeApr).reduce((a, b) => (b.withCake > a.withCake ? b : a), results[0])

console.log(`  best passive LP alone : ${best.name} at ${(best.net * 100).toFixed(2)}%/yr`)
console.log(`    -> $${best.usd.toFixed(0)}/year = $${(best.usd / 12).toFixed(2)}/month on $630`)
console.log('')
console.log(`  best with farm        : ${bestFarm.name} at ${(bestFarm.withCake * 100).toFixed(2)}%/yr`)
console.log(`    -> $${(bestFarm.withCake * CAP).toFixed(0)}/year = $${((bestFarm.withCake * CAP) / 12).toFixed(2)}/month on $630`)
console.log('')

console.log('=== where the money actually is ===')
console.log('')
console.log('  The strategy is not the bottleneck. The capital is:')
console.log('')
console.log('  capital     at 8%/yr      per month')
console.log('  -------------------------------------')
for (const c of [630, 5_000, 20_000, 100_000, 500_000]) {
  console.log(`  $${String(c).padStart(7)}   $${String(Math.round(c * 0.08)).padStart(8)}    $${(c * 0.08 / 12).toFixed(2).padStart(8)}`)
}
console.log('')
console.log('  At $630 the best available DEX strategy yields ~$4/month. That is not')
console.log('  a strategy failure. Every percentage point of edge is worth $6.30 a')
console.log('  year on this balance.')
console.log('')

console.log('=== what DOES work at this size, ranked by $ per hour of effort ===')
console.log('')
console.log('  1. Passive LP in the 0.01% tier, full range, no bot, no rebalance.')
console.log(`     measured: +${((best.net) * 100).toFixed(2)}%/yr, ~$${best.usd.toFixed(0)}/yr. Set and forget.`)
console.log('  2. Farm rewards if the position qualifies (~$40/yr on $630 at 6.5%).')
console.log('  3. Nothing else tested was positive.')
console.log('')
console.log('  Everything that failed - arbitrage, rebalancing, narrow bands,')
console.log('  zero-fee pools - failed for the same reason: they try to beat other')
console.log('  participants. Passive LP does not compete; it just gets paid a small')
console.log('  spread for holding inventory. That is the only edge available.')