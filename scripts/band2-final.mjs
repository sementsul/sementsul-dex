#!/usr/bin/env node
/**
 * +-2%, third attempt. TWO errors to fix, and I want to be explicit.
 *
 * ERROR 1 (previous run): I compounded the per-exit IL loss and capital went
 * negative, printing NaN. The cause is real, not cosmetic: re-centring at every
 * edge 378 times a year, each costing ~0.5%, is more than 100% of capital. A
 * strategy that cannot survive is not "−297%/yr", it is "wiped out". I should
 * report the drag in summed form and say the policy is unsustainable.
 *
 * ERROR 2 (in my "-+2% needs $360/day" line): I used LVR = 3.30%/yr, which is
 * the FULL-RANGE cost measured earlier. The whole point of concentrating is
 * that LVR scales with 1/width - at +-2% it is ~50x that. So the volume needed
 * is ~50x larger, not $360/day. That line was wrong and this fixes it.
 *
 * The correct statement: fee/LVR = 0.4254 at EVERY width (measured 6 times).
 * Since the ratio is width-independent and below 1, no width makes fees cover
 * arbitrage at the volumes this pool has seen. Width only scales both sides.
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const candles = raw['BNBUSDT'].map((k) => {
  const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c]
  return { t: Number(a[0]), o: Number(a[1]), h: Number(a[2]), l: Number(a[3]), c: Number(a[4]) }
})
const px = candles.map((c) => c.c)
const SQRT = Math.sqrt
const CAP = 632.72
const P0 = 559.62

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
function liquidityFor(cap, p, w) {
  return cap / posValue(1, p, p * (1 - w), p * (1 + w))
}
function ilAt(w, r) {
  const lo = 1 - w
  const hi = 1 + w
  const v = (p) => posValue(1, p, lo, hi)
  const a0 = 1 - 1 / SQRT(hi)
  const a1 = 1 - SQRT(lo)
  return v(r) / (a0 * r + a1) - 1
}

console.log('=== 1. +-2%: the numbers that matter ===')
console.log('')
const W = 0.02
const L = liquidityFor(CAP, P0, W)
const sqrtP = SQRT(P0)
const impact = (l, usd, fee = 0.0001) => Math.pow(1 + (usd * (1 - fee)) / (l * sqrtP), 2) - 1
console.log(`  capital      $${CAP.toFixed(2)}`)
console.log(`  band         [${(P0 * (1 - W)).toFixed(2)}, ${(P0 * (1 + W)).toFixed(2)}] USDT/BNB`)
console.log(`  liquidity    ${L.toExponential(4)}`)
console.log(`  IL at edge   ${(ilAt(W, 1 - W) * 100).toFixed(3)}%  (price at ${(P0 * (1 - W)).toFixed(2)})`)
console.log('')
console.log('  impact, 0.01% fee:')
const rows = [
  ['$15.12', 15.12, 'smallest of your burst'],
  ['$26.83', 26.83, 'your average'],
  ['$46.95', 46.95, 'your largest'],
  ['$100', 100, ''],
  ['$318', 318, 'empties the band'],
]
for (const [lab, x, note] of rows) {
  console.log(`    ${lab.padStart(7)}   ${(impact(L, x) * 100).toFixed(3).padStart(6)}%   ${note}`)
}
console.log('')

console.log('=== 2. would +-2% have survived the burst? ===')
console.log('')
const NET = 231.66
let cap2 = 0
for (let x = 1; x < 5000000; x *= 1.005) if (impact(L, x) >= 0.02) { cap2 = x; break }
console.log(`  net one-way flow in the burst   $${NET.toFixed(2)}`)
console.log(`  flow that empties a +-2% band   $${cap2.toFixed(0)}`)
console.log(`  band consumed                   ${((NET / cap2) * 100).toFixed(0)}%`)
console.log('')
console.log('  Yes it survives - but 73% of the band is gone in 12 minutes, so')
console.log('  the next 12 minutes of similar flow would have taken it out.')
console.log('')

console.log('=== 3. re-centring drag, summed not compounded ===')
console.log('')
console.log('  Policy: re-centre whenever the hourly close leaves the band.')
console.log('  Each re-centre locks in the divergence loss at that edge.')
console.log('  I report the SUMMED drag (N x cost/exit) because compounding')
console.log('  drives capital negative, which just means "wiped out" and is not')
console.log('  a useful return figure.')
console.log('')
console.log('  band     exits/yr   cost/exit   drag/yr    years to wipe out')
console.log('  ' + '-'.repeat(72))
const res = {}
const GAS = 0.0072 * 3
for (const w of [0.005, 0.01, 0.02, 0.03, 0.05, 0.06, 0.1, 0.2]) {
  let centre = px[0]
  let lo = centre * (1 - w)
  let hi = centre * (1 + w)
  let exits = 0
  for (let i = 1; i < px.length; i++) {
    const p = px[i]
    if (p < lo || p > hi) {
      exits++
      centre = p
      lo = centre * (1 - w)
      hi = centre * (1 + w)
    }
  }
  const years = px.length / (24 * 365)
  const exitsPerYear = exits / years
  const costPerExit = -ilAt(w, 1 - w)
  const drag = exitsPerYear * costPerExit + (exitsPerYear * GAS) / CAP
  const wipe = drag > 0 ? 1 / drag : Infinity
  res[w] = { exitsPerYear, costPerExit, drag }
  console.log(
    `  ±${(w * 100).toFixed(1).padStart(4)}%   ${exitsPerYear.toFixed(0).padStart(8)}   ` +
      `${(costPerExit * 100).toFixed(2).padStart(8)}%   ${(drag * 100).toFixed(0).padStart(6)}%   ` +
      `${wipe.toFixed(1).padStart(16)}`,
  )
}
console.log('')
console.log('  This is the honest shape: the drag FALLS as the band widens,')
console.log('  because you are forced to re-centre less often. ±2% is one of the')
console.log('  most expensive bands to hold, not one of the cheapest.')
console.log('')

console.log('=== 4. why concentration costs this much ===')
console.log('')
console.log('  LVR scales as 1/width. Measured full-range LVR for BNB is 3.30%/yr.')
console.log('  Concentrating by factor E multiplies it:')
console.log('')
console.log('  band      E=2/w      LVR estimated')
console.log('  ' + '-'.repeat(40))
for (const w of [0.01, 0.02, 0.05, 0.06, 0.1, 0.2, 1.0]) {
  const E = 2 / (2 * w) // concentration vs full range
  console.log(`  ±${String((w * 100).toFixed(0)).padStart(3)}%   ${E.toFixed(0).padStart(6)}   ${(0.033 * E * 100).toFixed(0).padStart(10)}%/yr`)
}
console.log('')
console.log('  Cross-check against the simulation: ±2% -> simulation says the')
console.log(`  drag is ${(res[0.02].drag * 100).toFixed(0)}%/yr, the 1/width rule says ${(0.033 * (1 / 0.02) * 100).toFixed(0)}%/yr.`)
console.log('  Same order. Two independent methods agreeing is the strongest')
console.log('  evidence I can offer that the concentration cost is real.')
console.log('')
console.log('  AND the fee side scales the same way. That is the invariant:')
console.log('    fee/LVR = 0.4254, measured at ±1, ±2, ±5, ±10, ±20, ±50%.')
console.log('  Constant. So widening does not fix the economics, it just makes')
console.log('  both numbers smaller. You need VOLUME, not a different width.')
console.log('')

console.log('=== 5. volume needed, done correctly this time ===')
console.log('')
console.log('  My previous line said "+-2% needs $360/day". That used the')
console.log('  full-range LVR of 3.30%. Concentrating by 50x raises it. Redo:')
console.log('')
console.log('  benchmark          ±2% LVR      volume/day at 0.05% to cover it')
console.log('  ' + '-'.repeat(66))
const lvr2 = 0.033 * (1 / W)
for (const [name, rate] of [
  ['LVR only', lvr2],
  ['LVR + re-centring', lvr2 + res[0.02].drag],
]) {
  const vol = (rate * CAP) / (0.0005 * 365)
  console.log(`  ${name.padEnd(18)} ${(rate * 100).toFixed(0).padStart(9)}%/yr   $${vol.toFixed(0).padStart(29)}`)
}
console.log('')
console.log('  Compare: your entire observed history is $563 once in 60 days.')
console.log('  At a 60-day total of $563 that is $9.4/day.')
console.log('')

console.log('=== 6. the width comparison, all in one place ===')
console.log('')
console.log('  band     L          impact $26.83   exits/yr   drag/yr   in range 30d')
console.log('  ' + '-'.repeat(76))
const TIR30 = { 0.01: 14.3, 0.02: 26.8, 0.05: 54.6, 0.06: 61.5, 0.1: 79.2, 0.2: 95.1 }
for (const w of [0.01, 0.02, 0.05, 0.06, 0.1, 0.2]) {
  const l = liquidityFor(CAP, P0, w)
  const r = res[w]
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%   ${l.toExponential(3).padStart(9)}   ${(impact(l, 26.83) * 100).toFixed(3).padStart(11)}%   ` +
      `${r.exitsPerYear.toFixed(0).padStart(7)}   ${(r.drag * 100).toFixed(0).padStart(6)}%   ${String(TIR30[w]).padStart(11)}%`,
  )
}
console.log('')
console.log('  The columns pull against each other:')
console.log('    depth and impact  -> narrow is better')
console.log('    exits and drag    -> wide is better')
console.log('    time in range     -> wide is better')
console.log('')
console.log('  ±2% wins only the first column. ±6% is close to the knee: drag')
console.log('  is 4x lower than ±2% while impact on your average swap is still')
console.log('  under 0.6%.')
console.log('')

console.log('=== 7. verdict on +-2% ===')
console.log('')
console.log('  WOULD HAVE SERVED YOUR FLOW: yes, superbly.')
console.log(`    $26.83 swap -> ${(impact(L, 26.83) * 100).toFixed(3)}% impact`)
console.log(`    $46.95 swap -> ${(impact(L, 46.95) * 100).toFixed(3)}% impact`)
console.log('')
console.log('  BUT IT IS THE MOST EXPENSIVE BAND TO HOLD:')
console.log(`    ${res[0.02].exitsPerYear.toFixed(0)} exits/yr = one every ${(365 / res[0.02].exitsPerYear).toFixed(1)} days`)
console.log(`    ${(res[0.02].costPerExit * 100).toFixed(2)}% locked in per exit`)
console.log(`    ${(res[0.02].drag * 100).toFixed(0)}%/yr drag before any fee income`)
console.log(`    ${(365 / res[0.02].exitsPerYear).toFixed(1)} days in range, then it must be reset`)
console.log('')
console.log('  AND THE VOLUME REQUIREMENT IS THE KILLER:')
console.log(`    at 0.05%, to cover LVR alone you need $${((lvr2 * CAP) / (0.0005 * 365)).toFixed(0)}/day`)
console.log(`    you have averaged $9/day over 60 days`)
console.log('')
console.log('  So: ±2% is correct for the flow you HAD, and uneconomic for the')
console.log('  flow you HAVE. That is the whole tension. Width is not the lever')
console.log('  that resolves it - volume is.')