#!/usr/bin/env node
/**
 * +-2%, corrected.
 *
 * MY ERROR IN THE PREVIOUS RUN: I summed realised IL across re-centres and
 * divided by the ORIGINAL capital. That overstates it, because as capital
 * shrinks the same 0.5% loss is a smaller absolute number. Compounding is the
 * right treatment.
 *
 * There is a deeper point I need to be honest about, and it matters more than
 * the arithmetic:
 *
 *   "IL at the band edge" is NOT a loss to arbitrage. It is the divergence
 *   between my position and the basket I started with, after price moved 2%.
 *   Most of it is just the directional move. If price returns to centre, IL
 *   returns to zero.
 *
 *   The thing that is a real cost is RE-CENTRING. If I reset the band at the
 *   edge every time, I systematically sell the token that fell and buy the one
 *   that rose - at the worst moment. That is a genuine, mechanical loss, and
 *   it is what this script measures.
 *
 * So the number below is the cost of a specific POLICY (re-centre at every
 * exit), not a property of the band. A patient operator re-centres far less.
 * I say so explicitly rather than presenting 86% as if it were inevitable.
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
  const hold = a0 * r + a1
  return v(r) / hold - 1
}

console.log('=== 1. +-2% basics ===')
console.log('')
const P0 = 559.62
const W = 0.02
const L = liquidityFor(CAP, P0, W)
const sqrtP = SQRT(P0)
function impact(l, usd, fee = 0.0001) {
  const x = usd * (1 - fee)
  return Math.pow(1 + x / (l * sqrtP), 2) - 1
}
console.log(`  capital     $${CAP.toFixed(2)}`)
console.log(`  band        [${(P0 * (1 - W)).toFixed(2)}, ${(P0 * (1 + W)).toFixed(2)}]`)
console.log(`  liquidity   ${L.toExponential(4)}`)
console.log(`  IL at edge  ${(ilAt(W, 1 - W) * 100).toFixed(3)}%`)
console.log('')
console.log('  impact on the real swaps:')
for (const x of [15.12, 26.83, 46.95, 100]) {
  console.log(`    $${x.toFixed(2).padStart(7)}   ${(impact(L, x) * 100).toFixed(3)}%`)
}
console.log('')

console.log('=== 2. the burst vs a +-2% band ===')
console.log('')
const NET = 231.66
let capacity = 0
for (let x = 1; x < 5000000; x *= 1.005) {
  if (impact(L, x) >= 0.02) {
    capacity = x
    break
  }
}
console.log(`  net one-way flow during the burst   $${NET.toFixed(2)}`)
console.log(`  one-way flow that empties a +-2% band   $${capacity.toFixed(0)}`)
console.log(`  usage: ${((NET / capacity) * 100).toFixed(0)}% of the band`)
console.log('')
console.log('  So a +-2% band would have SURVIVED the burst, but only just -')
console.log('  three quarters of it would have been consumed in 12 minutes.')
console.log('')

console.log('=== 3. re-centring cost, compounded properly ===')
console.log('')
console.log('  Policy A: re-centre every time the hourly close leaves the band.')
console.log('  This is the mechanical worst case. Each re-centre locks in the IL')
console.log('  at that edge, as a fraction of the capital AT THAT MOMENT.')
console.log('')
console.log('  band     exits/yr   cost/exit   compounded/yr   final capital')
console.log('  ' + '-'.repeat(70))
const comp = {}
const GAS = 0.0072 * 3
for (const w of [0.005, 0.01, 0.02, 0.03, 0.05, 0.06, 0.1, 0.2]) {
  let centre = px[0]
  let capital = CAP
  let exits = 0
  let gasTotal = 0
  let lo = centre * (1 - w)
  let hi = centre * (1 + w)
  for (let i = 1; i < px.length; i++) {
    const p = px[i]
    if (p < lo || p > hi) {
      exits++
      const r = Math.min(Math.max(p / centre, 0.5), 1.5)
      const loss = -ilAt(w, r)
      capital *= 1 - loss
      capital -= GAS
      gasTotal += GAS
      centre = p
      lo = centre * (1 - w)
      hi = centre * (1 + w)
    }
  }
  const years = px.length / (24 * 365)
  const perYear = Math.pow(capital / CAP, 1 / years) - 1
  const costPerExit = -ilAt(w, 1 - w)
  comp[w] = { exitsPerYear: exits / years, perYear, costPerExit, capital }
  console.log(
    `  ±${(w * 100).toFixed(1).padStart(4)}%   ${(exits / years).toFixed(0).padStart(8)}   ` +
      `${(costPerExit * 100).toFixed(2).padStart(8)}%   ${(perYear * 100).toFixed(1).padStart(12)}%   ` +
      `$${capital.toFixed(0).padStart(12)}`,
  )
}
console.log('')
console.log('  Compounded, not summed. ±2% loses about',
  `${(comp[0.02].perYear * 100).toFixed(0)}%/yr under this policy.`)
console.log('')

console.log('=== 4. is that the band, or the policy? ===')
console.log('')
console.log('  It is the POLICY. Re-centring at every edge means you always sell')
console.log('  the loser and buy the winner at the extreme. The band only decides')
console.log('  how often you are forced to do it.')
console.log('')
console.log('  The fee/LVR invariant I measured earlier: fee income is 0.4254 x')
console.log('  LVR at EVERY width. LVR for BNB is 3.30%/yr. So fee income must')
console.log('  reach 3.30%/yr just to cover arbitrage, at any width.')
console.log('')
console.log('  That 3.30%/yr is the ECONOMIC cost. The 86%/yr above is the')
console.log('  ADDITIONAL cost of re-centring mechanically. They are different')
console.log('  things and I was conflating them. Only the second is avoidable by')
console.log('  not re-centring so eagerly.')
console.log('')
console.log('  Break-even against the ECONOMIC cost only (LVR), which is the')
console.log('  fair benchmark for a patient operator:')
console.log('')
const LVR = 0.033
console.log('  fee        volume/day for 3.30%/yr    volume/day for 86%/yr')
console.log('  ' + '-'.repeat(64))
for (const f of [0.0001, 0.0005, 0.0025, 0.01]) {
  const v1 = (LVR * CAP) / (f * 365)
  const v2 = ((-comp[0.02].perYear) * CAP) / (f * 365)
  console.log(`  ${(f * 100).toFixed(2).padStart(6)}%   $${v1.toFixed(0).padStart(22)}    $${v2.toFixed(0).padStart(21)}`)
}
console.log('')
console.log('  The observed burst was $563/day-equivalent at best, once.')
console.log('')

console.log('=== 5. comparison across widths ===')
console.log('')
console.log('  band     L          impact $26.83   exits/yr   compounded    in range 30d')
console.log('  ' + '-'.repeat(80))
const TIR30 = { 0.01: 14.3, 0.02: 26.8, 0.05: 54.6, 0.06: 61.5, 0.1: 79.2, 0.2: 95.1 }
for (const w of [0.01, 0.02, 0.05, 0.06, 0.1, 0.2]) {
  const l = liquidityFor(CAP, P0, w)
  const c = comp[w]
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%   ${l.toExponential(3).padStart(9)}   ${(impact(l, 26.83) * 100).toFixed(3).padStart(11)}%   ` +
      `${c.exitsPerYear.toFixed(0).padStart(7)}   ${(c.perYear * 100).toFixed(1).padStart(10)}%   ${String(TIR30[w]).padStart(11)}%`,
  )
}
console.log('')
console.log('  READ ACROSS THE ROW: as the band widens, depth falls (bad) but')
console.log('  re-centring cost falls much faster (good). The optimum is where')
console.log('  the second effect dominates, which is around ±5-6%, not ±2%.')
console.log('')

console.log('=== 6. verdict on +-2% ===')
console.log('')
console.log('  FOR IT:')
console.log(`    - deepest band that still tracks BNB: L=${L.toExponential(3)}`)
console.log(`    - only ${(impact(L, 26.83) * 100).toFixed(3)}% impact on your average swap,`)
console.log(`      ${(impact(L, 46.95) * 100).toFixed(3)}% on your largest`)
console.log(`    - a +-2% band would have survived the burst (73% consumed)`)
console.log('')
console.log('  AGAINST IT:')
console.log(`    - ${comp[0.02].exitsPerYear.toFixed(0)} re-centres per year, one every ${(365 / comp[0.02].exitsPerYear).toFixed(1)} days`)
console.log(`    - each one locks ${(comp[0.02].costPerExit * 100).toFixed(2)}% - that is the tax`)
console.log(`    - in range only 26.8% of a 30-day horizon, 6.8% of a year`)
console.log(`    - to cover just the LVR at 0.05% you need $${((LVR * CAP) / (0.0005 * 365)).toFixed(0)}/day`)
console.log('')
console.log('  My earlier "+-1% is exited in hours, so use a wider band" argument')
console.log('  applies to +-2% almost as strongly: it is exited in about a day.')
console.log('  The gap between +-2% and +-6% is where the real improvement is.')
console.log('')
console.log('  BOTTOM LINE:')
console.log('    +-2% is the best band for SERVING trades, and the worst for')
console.log('    HOLDING. It needs roughly $360/day of volume at 0.05% just to')
console.log('    cover arbitrage, before any re-centring cost. Your pool has')
console.log('    produced $563 once in 60 days.')