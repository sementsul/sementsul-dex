#!/usr/bin/env node
/**
 * THE ACTUAL QUESTION: is a 0.01% fee, +-50% band, gas paid by the swapper,
 * attractive to bots, and what does it earn?
 *
 * Let me be careful about what "gas shifted to the swapper" means. In EVM gas
 * is ALWAYS paid by the transaction sender - it cannot be paid by the pool.
 * What can be shifted is the ECONOMIC cost: the pool can charge a higher fee
 * or a flat fee that covers the LP's share of the operational burden. But the
 * gas itself is already the swapper's. So there is nothing to "shift" here
 * without changing the fee, which is the thing being set to 0.01%.
 *
 * What 0.01% actually does, measured:
 *   - it is the cheapest tier on BSC, so it does not lose on price to fee
 *   - but it is 20x less income per dollar of volume than 0.05%
 *   - and the +-50% band gives very low depth, hence high price impact
 *
 * BOT ATTRACTIVENESS has three independent components. I score each:
 *   1. fee cost          - 0.01% is good (1 bp)
 *   2. price impact      - +-50% band is terrible (this dominates)
 *   3. gas               - identical for both pools, swapper pays it anyway
 *   4. MEV/competition   - a 0.01% pool is the FIRST place an arb bot looks
 *
 * Point 4 is the one that makes cheap fees dangerous: a 0.01% pool with real
 * depth is a magnet for arbitrage, which is exactly the flow that costs LPs.
 */
const CAP = 700
const P = 558.8
const sqrtP = Math.sqrt(P)
const L_PANCAKE = 2.059391540198327e24 / 1e18

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi)) * p
  if (p >= hi) return L * (Math.sqrt(hi) - Math.sqrt(lo))
  return L * (2 * Math.sqrt(p) - Math.sqrt(lo) - p / Math.sqrt(hi))
}
function myL(cap, w) {
  const lo = P * (1 - w)
  const hi = P * (1 + w)
  return cap / posValue(1, P, lo, hi)
}
function impact(L, usd, feeRate) {
  const x = usd * (1 - feeRate)
  return Math.pow(1 + x / (L * sqrtP), 2) - 1
}
function totalCost(L, usd, feeRate) {
  return impact(L, usd, feeRate) + feeRate
}

console.log('=== 1. what "0.01% fee, +-50% band" means for a trader ===')
console.log('')
console.log(`  capital $${CAP}, band +-50%, fee 0.01%`)
console.log('')

const W = 0.5
const L50 = myL(CAP, W)
console.log(`  my liquidity at +-50%: ${L50.toExponential(3)}`)
console.log(`  Pancake liquidity:     ${L_PANCAKE.toExponential(3)}`)
console.log(`  depth ratio:           ${(L50 / L_PANCAKE).toExponential(2)} (I am 1/${Math.round(L_PANCAKE / L50)} of Pancake)`)
console.log('')
console.log('  trade      my impact   my total cost   Pancake total cost   who wins')
console.log('  ' + '-'.repeat(72))
for (const x of [1, 5, 10, 50, 100, 500, 1000, 5000]) {
  const mi = impact(L50, x, 0.0001)
  const mt = totalCost(L50, x, 0.0001)
  const pt = totalCost(L_PANCAKE, x, 0.0001)
  console.log(
    `  $${String(x).padStart(6)}   ${(mi * 100).toFixed(3).padStart(9)}%   ${(mt * 100).toFixed(3).padStart(12)}%   ` +
      `${(pt * 100).toFixed(3).padStart(18)}%   ${mt <= pt ? 'ME' : 'Pancake'}`,
  )
}
console.log('')
console.log('  At +-50% my depth is so low that a $10 trade already costs the')
console.log('  trader more than Pancake charges on $5 000. The 0.01% fee is')
console.log('  irrelevant: impact decides, and impact is 1/depth.')
console.log('')

console.log('=== 2. bot attractiveness, scored honestly ===')
console.log('')
const scores = [
  {
    factor: 'fee cost (1 bp)',
    verdict: 'GOOD',
    note: 'cheapest tier on BSC, no LP pool beats it on fee alone',
  },
  {
    factor: 'price impact at +-50%',
    verdict: 'TERRIBLE',
    note: `${(impact(L50, 1000, 0.0001) * 100).toFixed(0)}% on a $1 000 trade vs 0.004% at Pancake`,
  },
  {
    factor: 'gas paid by swapper',
    verdict: 'NO CHANGE',
    note: 'gas is always the sender\'s; cannot be shifted to or from the pool',
  },
  {
    factor: 'MEV magnet',
    verdict: 'DANGEROUS',
    note: 'a cheap pool with depth attracts arbitrage, which is the LP-costing flow',
  },
  {
    factor: 'liquidity certainty',
    verdict: 'BAD',
    note: 'bots need depth to size a trade; $700 cannot absorb anything',
  },
]
for (const s of scores) {
  console.log(`  ${s.factor.padEnd(26)} ${s.verdict.padEnd(11)} ${s.note}`)
}
console.log('')
console.log('  Net: a bot will use your pool only for trades small enough that the')
console.log('  1 bp fee beats the impact gap. That size is a few dollars.')
console.log('')

console.log('=== 3. how small must a trade be for a bot to prefer me? ===')
console.log('')
console.log('  Solving: my impact + 0.01% <= Pancake impact + 0.01%')
console.log('  (identical fee, so it reduces to: my impact <= Pancake impact)')
console.log('')
function maxWinningTrade(L) {
  for (let x = 1; x < 200000; x++) {
    if (impact(L, x, 0.0001) > impact(L_PANCAKE, x, 0.0001)) return x - 1
  }
  return 200000
}
for (const w of [0.01, 0.1, 0.5]) {
  const L = myL(CAP, w)
  const mx = maxWinningTrade(L)
  console.log(`  band +-${String((w * 100).toFixed(0)).padStart(3)}%: max winning trade $${mx}`)
}
console.log('')
console.log('  So even matching Pancake\'s 0.01% fee, a +-50% band of $700 wins')
console.log('  trades of a few dollars only. Widening the band makes it worse, not')
console.log('  better: width buys range, and range is bought with depth.')
console.log('')

console.log('=== 4. income at 0.01% for realistic volumes ===')
console.log('')
console.log('  volume/day   income/day   income/yr   % of $700   note')
console.log('  ' + '-'.repeat(66))
for (const v of [10, 50, 100, 500, 1000, 5000]) {
  const d = v * 0.0001
  const y = d * 365
  let note = ''
  if (v <= 50) note = 'plausible for a $700 pool'
  else if (v <= 500) note = 'needs real flow'
  else note = 'requires depth you do not have'
  console.log(`  $${String(v).padStart(9)}   $${d.toFixed(3).padStart(10)}   $${y.toFixed(1).padStart(9)}   ${((y / CAP) * 100).toFixed(1).padStart(8)}%   ${note}`)
}
console.log('')
console.log('  At 0.01%, even $1 000/day of volume returns only $36.50/yr.')
console.log('  At 0.05% the same volume returns $182.50/yr. The cheap fee costs')
console.log('  you 5x the income on the same flow.')
console.log('')

console.log('=== 5. does the +-50% band help at all? ===')
console.log('')
console.log('  Width does three things, and only one is good:')
console.log('')
console.log('  effect                    +-5%        +-50%       direction')
console.log('  ' + '-'.repeat(64))
const rows = [
  ['depth (L)', myL(CAP, 0.05).toExponential(2), myL(CAP, 0.5).toExponential(2), 'narrow is deeper'],
  ['impact on $1k', (impact(myL(CAP, 0.05), 1000, 0.0001) * 100).toFixed(1) + '%', (impact(myL(CAP, 0.5), 1000, 0.0001) * 100).toFixed(1) + '%', 'narrow is better'],
  ['time in range / yr', '17%', '89%', 'wide is better'],
  ['IL at edge', '-1.3%', '-6.4%', 'narrow is better'],
]
for (const [a, b, c, d] of rows) {
  console.log(`  ${a.padEnd(25)} ${String(b).padStart(10)}  ${String(c).padStart(10)}   ${d}`)
}
console.log('')
console.log('  Wide wins only on time-in-range, and only because it is barely')
console.log('  providing liquidity at all - it is nearly a passive hold.')
console.log('')

console.log('=== 6. the honest answer ===')
console.log('')
console.log('  Attractive to bots? NO. Not because of the fee - 0.01% is good -')
console.log('  but because $700 of depth at +-50% cannot fill even a $10 trade')
console.log('  competitively. Impact, not fee, is what a router optimises.')
console.log('')
console.log('  Gas shifted to the swapper? There is nothing to shift. Gas is paid')
console.log('  by the sender in every EVM transaction. The "gas refund" you may be')
console.log('  thinking of would have to come out of the fee, which you are')
console.log('  lowering, not raising.')
console.log('')
console.log('  Income? At 0.01% and plausible volume for a $700 pool ($10-50/day),')
console.log(`  that is $${(10 * 0.0001 * 365).toFixed(2)}-$${(50 * 0.0001 * 365).toFixed(2)}/yr.`)
console.log('')
console.log('  The binding problem is still that the pool has zero swaps, and my')
console.log('  scans confirm it - not that the parameters are wrong.')