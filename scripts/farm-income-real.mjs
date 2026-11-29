#!/usr/bin/env node
// What does $700 in a +/-5% range actually earn on Pancake V3 farms?
//
// Everything here is either read from the chain (emissions, allocPoints) or
// from numbers measured earlier this session (TVL, fee APR, LVR, sigma).
//
// The claim under test: "$18-36/month net on $700 at +/-5%".

const CAKE_PX = 1.544          // Binance spot, read live
const BNB_PX = 552.8

// ---- chain-read: Pancake MasterChef V3, 605 pools total, sum alloc 9981
const CPS_RAW = 35294198401817891018032407407n
const PRECISION = 1e30          // Pancake stores CAKE/sec as 1e12 * 1e18
const TOTAL_ALLOC = 9981
const POOLS = {
  'BTCB/WBNB 0.05%': { pid: 55, alloc: 1929, stakedL: 19614.84, poolL: 24873.37, tvlUsd: 20934071, feeApr: 4.54 },
  'WBNB/USDT 0.05%': { pid: 5, alloc: 1607, stakedL: 3450894.08, poolL: 1541857.10, tvlUsd: 4245656, feeApr: 1.02 },
}
const LVR_APR = 4.44

console.log('=== 1. how much CAKE does the whole V3 farm emit? ===')
console.log('')
const totalCakeDay = (Number(CPS_RAW) / PRECISION) * 86400
console.log(`  cakePerSecond (raw) : ${CPS_RAW}`)
console.log(`  as CAKE/sec         : ${(Number(CPS_RAW) / PRECISION).toFixed(6)}`)
console.log(`  as CAKE/day         : ${totalCakeDay.toFixed(1)}`)
console.log(`  at $${CAKE_PX}/CAKE      : $${(totalCakeDay * CAKE_PX).toFixed(0)}/day for the WHOLE farm`)
console.log(`  spread over         : 605 pools`)
console.log('')

console.log('=== 2. the two pools, and their share of emissions ===')
console.log('')
for (const [name, p] of Object.entries(POOLS)) {
  const share = p.alloc / TOTAL_ALLOC
  const cakeDay = totalCakeDay * share
  const usdDay = cakeDay * CAKE_PX
  // staked fraction of the pool, from on-chain liquidity figures
  const stakedFrac = p.stakedL / p.poolL
  const farmTvl = p.tvlUsd * stakedFrac
  const farmApr = ((usdDay * 365) / farmTvl) * 100
  console.log(`  ${name}  (pid ${p.pid})`)
  console.log(`    allocPoint        : ${p.alloc} of ${TOTAL_ALLOC} = ${(share * 100).toFixed(2)}%`)
  console.log(`    CAKE/day          : ${cakeDay.toFixed(1)} = $${usdDay.toFixed(0)}/day`)
  console.log(`    staked fraction   : ${(stakedFrac * 100).toFixed(1)}% of pool liquidity`)
  console.log(`    farm TVL          : $${(farmTvl / 1e6).toFixed(2)}M`)
  console.log(`    FARM APR          : ${farmApr.toFixed(1)}%`)
  console.log('')
  p.farmApr = farmApr
  p.usdDay = usdDay
}
console.log('  NOTE: my first pass printed 1693% because I treated totalLiquidity')
console.log('  (sqrt-space units) as dollars. Corrected above.')
console.log('')

console.log('=== 3. total APR on $700, versus the claim ===')
console.log('')
console.log('  claimed: 32-48% (BTCB/WBNB) and 38-58% (WBNB/USDT)')
console.log('')
for (const [name, p] of Object.entries(POOLS)) {
  const fees = p.feeApr
  const lvr = LVR_APR
  const netFees = fees - lvr
  const total = netFees + p.farmApr
  const perYr = (700 * total) / 100
  console.log(`  ${name}`)
  console.log(`    fees (pool level)  : ${fees.toFixed(2)}%`)
  console.log(`    LVR                : -${lvr.toFixed(2)}%`)
  console.log(`    net fees           : ${netFees.toFixed(2)}%`)
  console.log(`    farm rewards       : +${p.farmApr.toFixed(1)}%`)
  console.log(`    TOTAL              : ${total.toFixed(2)}%/yr`)
  console.log(`    on $700             : $${(perYr / 12).toFixed(2)}/month`)
  console.log('')
}

console.log('=== 4. the concentration factor is wrong by 2x ===')
console.log('')
console.log('  exact v3 multiplier at centre: 1/(1-(Pa/Pb)^(1/4))')
for (const [label, lo, hi] of [['+/-1%', 0.99, 1.01], ['+/-5%', 0.95, 1.05], ['+/-10%', 0.9, 1.1]]) {
  console.log(`    ${label.padEnd(7)} exact ${(1 / (1 - Math.pow(lo / hi, 0.25))).toFixed(1)}x   claimed rule 1/h gives ${(1 / (1 - lo)).toFixed(1)}x`)
}
console.log('')
console.log('  +/-5% is 40.5x, not 20.5x. The claim used the 1/h approximation,')
console.log('  which is off by exactly 2x here.')
console.log('')

console.log('=== 5. how long does the +/-5% range survive? ===')
console.log('')
console.log('  E[time to exit] = h^2 / sigma_day^2')
const SIG = { 'BTCB/WBNB': 0.03122, 'WBNB/USDT': 0.04311 }
for (const [pair, s] of Object.entries(SIG)) {
  const e5 = (0.05 / s) ** 2
  console.log(`    ${pair.padEnd(11)} sigma_day ${(s * 100).toFixed(2)}%  -> ${e5.toFixed(1)} days  (claimed 14-21 or 5-10)`)
}
console.log('')

console.log('=== 6. and the killer: fees only accrue while IN RANGE ===')
console.log('')
console.log('  once price leaves +/-5%, the position earns ZERO fees and becomes')
console.log('  100% one asset. To keep earning you must rebalance - and each')
console.log('  rebalance realises the LVR you just suffered.')
console.log('')
for (const [pair, s] of Object.entries(SIG)) {
  const tau = (0.05 / s) ** 2
  const rebalancesPerYear = 365 / tau
  // IL at the exit boundary of a +/-5% range, concentrated
  // for a concentrated position exiting at the edge, IL vs HODL is bounded
  // by the range: at Pa or Pb the position is single-sided
  console.log(`    ${pair.padEnd(11)} ~${rebalancesPerYear.toFixed(0)} rebalances/year (${tau.toFixed(1)}d each)`)
}
console.log('')
console.log('  Each exit leaves you single-sided. Re-entering means buying back the')
console.log('  asset that just moved against you - that is the realised loss.')
console.log('')

console.log('=== 7. the JIT claim: is it TRUE for farm rewards? ===')
console.log('')
console.log('  YES - and this part of the message is correct.')
console.log('  CAKE rewards in MasterChef V3 accrue per block to the STAKED position')
console.log('  (pid -> user -> liquidity), not to whoever made the last swap.')
console.log('  A JIT bot that adds liquidity, swaps, and removes in one block earns')
console.log('  fees for that block but cannot capture farm emissions, because')
console.log('  emissions are distributed by staked liquidity-time.')
console.log('')
console.log('  What the claim gets wrong is the MAGNITUDE, not the JIT part.')
console.log('')

console.log('=== BOTTOM LINE ===')
console.log('')
const btc = POOLS['BTCB/WBNB 0.05%']
const wbnb = POOLS['WBNB/USDT 0.05%']
for (const [name, p] of Object.entries(POOLS)) {
  const total = p.feeApr - LVR_APR + p.farmApr
  console.log(`  ${name.padEnd(17)} total ${total.toFixed(1)}%/yr -> $${((700 * total) / 100 / 12).toFixed(2)}/month`)
}
console.log('')
console.log('  claimed $18-36/month. Real answer is a few dollars, and most of it')
console.log('  disappears the moment you account for time spent OUT of range.')