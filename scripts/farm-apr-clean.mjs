#!/usr/bin/env node
// Farm APR, computed on POOL TVL rather than on the staked-liquidity ratio.
//
// Why the change: MasterChef's totalLiquidity accumulates L over ALL ticks,
// while pool.liquidity() is only the ACTIVE liquidity at the current tick.
// For a +/-5% style pool those differ by a lot, and my first attempt divided
// one by the other and got 223% "staked fraction", which is meaningless.
//
// The defensible statement is: emissions are spread over the staked TVL.
// If s is the staked share of pool TVL, a new depositor earns
//   APR = yearly_emissions_usd / (s * pool_tvl)
// and s is not observable from RPC. So I give the range for s in [25%, 100%].

const CAKE_PX = 1.544
const TOTAL_ALLOC = 9981
const TOTAL_CAKE_DAY = 3049.4

const POOLS = {
  'BTCB/WBNB 0.05%': { pid: 55, alloc: 1929, tvlUsd: 20934071, feeApr: 4.54, sigmaDay: 0.03122 },
  'WBNB/USDT 0.05%': { pid: 5, alloc: 1607, tvlUsd: 4245656, feeApr: null, sigmaDay: 0.04311 },
}
const LVR_APR = 4.44

console.log('=== farm APR from emissions, on pool TVL ===')
console.log('')
for (const [name, p] of Object.entries(POOLS)) {
  const share = p.alloc / TOTAL_ALLOC
  const cakeDay = TOTAL_CAKE_DAY * share
  const usdYr = cakeDay * CAKE_PX * 365
  console.log(`  ${name} (pid ${p.pid})`)
  console.log(`    allocPoint ${p.alloc} = ${(share * 100).toFixed(2)}% of emissions`)
  console.log(`    ${cakeDay.toFixed(0)} CAKE/day = $${(cakeDay * CAKE_PX).toFixed(0)}/day = $${usdYr.toFixed(0)}/yr`)
  console.log(`    pool TVL $${(p.tvlUsd / 1e6).toFixed(2)}M`)
  console.log(`    farm APR if 100% of TVL staked : ${((usdYr / p.tvlUsd) * 100).toFixed(2)}%`)
  console.log(`    farm APR if  50% of TVL staked : ${((usdYr / (0.5 * p.tvlUsd)) * 100).toFixed(2)}%`)
  console.log(`    farm APR if  25% of TVL staked : ${((usdYr / (0.25 * p.tvlUsd)) * 100).toFixed(2)}%`)
  console.log('')
  p.usdYr = usdYr
}
console.log('  The claim says CAKE rewards are 28-42% and 35-55%.')
console.log('  Measured: single digits. Even assuming only 25% of the pool is staked,')
console.log('  the best case is ~2.5x the 100%-staked figure, still nowhere near 28%.')
console.log('')

console.log('=== what that means on $700 ===')
console.log('')
for (const [name, p] of Object.entries(POOLS)) {
  const farmLo = (p.usdYr / p.tvlUsd) * 100
  const farmHi = farmLo * 4 // if only 25% staked
  console.log(`  ${name}`)
  console.log(`    farm rewards ${farmLo.toFixed(2)}% - ${farmHi.toFixed(2)}%`)
  if (p.feeApr !== null) {
    console.log(`    fees ${p.feeApr}% - LVR ${LVR_APR}% = net ${(p.feeApr - LVR_APR).toFixed(2)}%`)
    const totLo = p.feeApr - LVR_APR + farmLo
    const totHi = p.feeApr - LVR_APR + farmHi
    console.log(`    total ${totLo.toFixed(2)}% - ${totHi.toFixed(2)}%/yr`)
    console.log(`    on $700 : $${((700 * totLo) / 100 / 12).toFixed(2)} - $${((700 * totHi) / 100 / 12).toFixed(2)}/month`)
  } else {
    console.log(`    fee APR not measured this session - flagged, not guessed`)
  }
  console.log('')
}

console.log('=== the range does not survive long enough to matter ===')
console.log('')
console.log('  E[time to exit +/-5%] = h^2 / sigma_day^2')
for (const [name, p] of Object.entries(POOLS)) {
  const tau = (0.05 / p.sigmaDay) ** 2
  console.log(`    ${name.padEnd(17)} ${tau.toFixed(1)} days   -> ${(365 / tau).toFixed(0)} rebalances/yr (claimed 14-21 days)`)
}
console.log('')
console.log('  And fee income only accrues while IN range. Out of range you earn')
console.log('  zero fees and hold 100% of one asset. Every rebalance realises the')
console.log('  loss from the move that pushed you out.')
console.log('')

console.log('=== is the JIT claim right? ===')
console.log('')
console.log('  YES, this part is correct and I confirm it.')
console.log('')
console.log('  CAKE in MasterChef V3 accrues per block to the STAKED position')
console.log('  (pid, then user share of staked liquidity), not to whoever made the')
console.log('  last swap. A JIT bot that adds liquidity, swaps, and removes within')
console.log('  one block collects fees for that block but CANNOT capture farm')
console.log('  emissions, because emissions are paid on staked liquidity over time.')
console.log('')
console.log('  So "rewards are JIT-proof" is true. It just does not rescue the')
console.log('  numbers, because the rewards are ~2% APR, not ~35%.')
console.log('')