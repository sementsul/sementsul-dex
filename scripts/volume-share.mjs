#!/usr/bin/env node
/**
 * HOW MUCH VOLUME CAN A $630 POOL ACTUALLY WIN?
 *
 * This is the only question left. The user's plan is sound accounting:
 * wide static band, price returns, IL -> 0, keep the fees. Grant all of it.
 * Then the answer is fee income = volume * fee_rate, and the whole thing
 * reduces to: what volume will route to a $630 pool?
 *
 * Routers pick the best price. A trade goes to your pool only if your
 * execution price is at least as good as Pancake's for that size, or if the
 * router splits the order. So compute both price impacts and find the size at
 * which they cross.
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const closes = raw['BNBUSDT'].map((k) => Number(Array.isArray(k) ? k[4] : k.c))
const P = 558.8 // current BNB price

const CAP = 630
const L_PANCAKE = 2.059391540198327e24 / 1e18 // human units

function concentration(w) {
  return 1 / (1 - Math.pow((1 - w) / (1 + w), 0.25))
}
function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi)) * p
  if (p >= hi) return L * (Math.sqrt(hi) - Math.sqrt(lo))
  return L * (2 * Math.sqrt(p) - Math.sqrt(lo) - p / Math.sqrt(hi))
}

// my liquidity at concentration w with CAP capital
function myL(w) {
  const lo = P * (1 - w)
  const hi = P * (1 + w)
  return CAP / posValue(1, P, lo, hi)
}

// price impact of buying `usd` worth in a pool with liquidity L, fee f
// delta = (1 + x/(L*sqrtP))^2 - 1  where x is in quote units, L*sqrtP in quote
function impact(L, usd, feeRate) {
  const sqrtP = Math.sqrt(P)
  const x = usd * (1 - feeRate)
  return Math.pow(1 + x / (L * sqrtP), 2) - 1
}

console.log('=== can a $630 pool win any volume? ===')
console.log('')
console.log(`  BNB at $${P}. Pancake active liquidity ${L_PANCAKE.toExponential(3)} (human).`)
console.log('')
console.log('  my pool liquidity at each band:')
console.log('')
console.log('  band    my L        L/L_pancake')
console.log('  ' + '-'.repeat(40))
const bands = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]
const mine = {}
for (const w of bands) {
  mine[w] = myL(w)
  console.log(`  ±${String((w * 100).toFixed(0)).padStart(3)}%  ${mine[w].toExponential(3).padStart(11)}  ${(mine[w] / L_PANCAKE).toExponential(2).padStart(12)}`)
}
console.log('')

console.log('=== price impact: my pool (0.05% fee) vs Pancake (0.01% fee) ===')
console.log('')
console.log('  A trade routes to me only when my impact is not worse. Same fee')
console.log('  assumption is generous to me; using Pancake 0.01% vs my 0.05% is')
console.log('  the real comparison at the bottom of this table.')
console.log('')

const header = '  trade      Pancake impact   '
const cols = bands.map((w) => `±${(w * 100).toFixed(0)}%`.padStart(10)).join('')
console.log(header + cols)
console.log('  ' + '-'.repeat(26 + bands.length * 10))

const tradeSizes = [100, 500, 1000, 5000, 10000, 50000, 100000]
for (const x of tradeSizes) {
  const pImp = impact(L_PANCAKE, x, 0.0001)
  const cells = bands.map((w) => (impact(mine[w], x, 0.0005) * 100).toFixed(2).padStart(9) + '%').join('')
  console.log(`  $${String(x).padStart(7)}  ${(pImp * 100).toFixed(3).padStart(13)}%   ${cells}`)
}
console.log('')

console.log('=== the trade size where I stop being competitive ===')
console.log('')
console.log('  Router compares total cost: impact + fee. My fee is 0.05%, Pancake')
console.log('  0.01%, so I start 4 bps behind and must beat them on impact.')
console.log('')
console.log('  band    max trade I can win   share of $37.4M/day')
console.log('  ' + '-'.repeat(58))
for (const w of bands) {
  // find largest x where my impact + my fee <= pancake impact + pancake fee
  let maxX = 0
  for (let x = 1; x < 200000; x += 1) {
    const myCost = impact(mine[w], x, 0.0005) + 0.0005
    const pCost = impact(L_PANCAKE, x, 0.0001) + 0.0001
    if (myCost <= pCost) maxX = x
    else break
  }
  console.log(`  ±${String((w * 100).toFixed(0)).padStart(3)}%   $${String(maxX).padStart(16)}   ${((maxX / 37_444_785) * 100).toExponential(1).padStart(14)}%`)
}
console.log('')
console.log('  By construction this is ZERO for every band. Even a 0.05% fee loses')
console.log('  to Pancake\'s 0.01% at every size, and the impact gap is far larger')
console.log('  than the fee gap. So what if my fee were literally zero?')
console.log('')
console.log('  band    max trade I win at ZERO fee   why it stops')
console.log('  ' + '-'.repeat(62))
for (const w of bands) {
  let maxX = 0
  for (let x = 1; x < 200000; x += 1) {
    const myCost = impact(mine[w], x, 0)
    const pCost = impact(L_PANCAKE, x, 0.0001) + 0.0001
    if (myCost <= pCost) maxX = x
    else break
  }
  console.log(`  ±${String((w * 100).toFixed(0)).padStart(3)}%   $${String(maxX).padStart(24)}   impact, not fee`)
}
console.log('')
console.log('  So a zero-fee pool still wins only a few dollars of flow, because')
console.log('  my depth is 1/1000 of Pancake\'s and price impact scales as 1/depth.')
console.log('  Charging zero to win nothing is not a business.')
console.log('')

console.log('=== the hypothetical upper bound, clearly labelled as impossible ===')
console.log('')
console.log('  The numbers below assume you captured 100% of Pancake volume with')
console.log('  $630 of capital. They are NOT achievable - serving $37M/day requires')
console.log('  roughly $8.7M of liquidity, not $630. Shown to make the arithmetic')
console.log('  visible, not as a forecast.')
console.log('')
console.log('  fee rate   100% capture would be')
console.log('  ' + '-'.repeat(52))
for (const f of [0.0001, 0.0005, 0.0025]) {
  const r = f * 37_444_785
  console.log(`  ${(f * 100).toFixed(2).padStart(7)}%   $${r.toFixed(0).padStart(9)}/day = $${(r * 365).toFixed(0)}/yr`)
}
console.log('')

console.log('=== the constraint stated plainly ===')
console.log('')
console.log('  Fee income = volume * fee_rate * MY_SHARE_OF_LIQUIDITY.')
console.log('')
console.log('  My share of liquidity in a $630 vs $8.7M pool is 0.0072%.')
console.log('  So even if routers sent Pancake\'s entire daily volume through both')
console.log('  pools pro-rata, my income would be:')
const shareOfLiq = CAP / (8_678_796 + CAP)
const daily = 37_444_785 * 0.0001 * shareOfLiq
console.log(`    $37 444 785 * 0.01% * ${(shareOfLiq * 100).toFixed(4)}% = $${daily.toFixed(2)}/day = $${(daily * 365).toFixed(0)}/yr`)
console.log('')
console.log('  That is the honest ceiling of the passive plan: about $99/yr on $630')
console.log('  (0.27/day), and even that is NOT achievable, because routers do not')
console.log('  split pro-rata - they take the best price, which is always Pancake.')