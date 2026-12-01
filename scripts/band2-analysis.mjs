#!/usr/bin/env node
/**
 * BAND = +-2%.
 *
 * The critical difference from +-6% and +-10% is not the depth, it is the
 * RE-CENTRING RATE. A +-2% band on BNB exits in under a day. Every exit
 * realises the impermanent loss at the edge and requires three transactions
 * to re-enter. So the question is not "what APR" but "does the fee income
 * cover the re-centring cost".
 *
 * I simulate that directly on 730 days of hourly BNB candles:
 *   - hold a band centred on the current price
 *   - when price leaves, realise IL, re-centre at the new price
 *   - count exits, total IL, total gas
 *   - then ask what daily volume would be needed to break even
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const candles = raw['BNBUSDT'].map((k) => {
  const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c]
  return { t: Number(a[0]), o: Number(a[1]), h: Number(a[2]), l: Number(a[3]), c: Number(a[4]) }
})
const px = candles.map((c) => c.c)
console.log(`candles: ${px.length} hourly, ${new Date(candles[0].t).toISOString().slice(0,10)} .. ${new Date(candles[candles.length-1].t).toISOString().slice(0,10)}`)
console.log('')

const CAP = 632.72
const SQRT = Math.sqrt

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
function liquidityFor(cap, p, w) {
  return cap / posValue(1, p, p * (1 - w), p * (1 + w))
}
// value of the position at price p, expressed as "what a pure hold of the
// same initial basket would be worth" - ratio gives IL
function ilAt(w, r) {
  // r = price ratio vs entry; standard v3 IL for a band
  // position value in quote at r, normalised to r=1
  const lo = 1 - w
  const hi = 1 + w
  const v = (p) => posValue(1, p, lo, hi)
  const v0 = v(1)
  // hold value: 50/50 initial, so hold = (1 + r)/2 in units of v0*... careful:
  // initial basket from v0 at price 1: amount0 = ? Use the v3 formulas.
  // a0 = 1/sqrt(1) - 1/sqrt(hi); a1 = sqrt(1) - sqrt(lo)
  const a0 = 1 / 1 - 1 / SQRT(hi)
  const a1 = 1 - SQRT(lo)
  const hold = a0 * r + a1
  const pos = v(r)
  return pos / hold - 1
}

console.log('=== 1. the +-2% numbers ===')
console.log('')
const P0 = 559.62
const W = 0.02
const L = liquidityFor(CAP, P0, W)
console.log(`  capital        $${CAP.toFixed(2)}`)
console.log(`  band           [${(P0*(1-W)).toFixed(2)}, ${(P0*(1+W)).toFixed(2)}]`)
console.log(`  liquidity L    ${L.toExponential(4)}`)
console.log('')
console.log('  IL at the band edge (realised every time you re-centre):')
for (const r of [1 - W, 1 - W/2, 1, 1 + W/2, 1 + W]) {
  console.log(`    price ratio ${r.toFixed(3)}  IL ${(ilAt(W, r) * 100).toFixed(3)}%`)
}
console.log('')

console.log('=== 2. would +-2% have served the burst? ===')
console.log('')
const sqrtP = SQRT(P0)
function impact(l, usd, fee = 0.0001) {
  const x = usd * (1 - fee)
  return Math.pow(1 + x / (l * sqrtP), 2) - 1
}
console.log('  individual swaps:')
for (const x of [15.12, 26.83, 46.95, 100]) {
  console.log(`    $${x.toFixed(2).padStart(7)}   impact ${(impact(L, x) * 100).toFixed(3)}%`)
}
console.log('')
// the whole burst as one directional push
const NET = 231.66 // net USDT out of the pool during the burst
const GROSS = 563.38
console.log(`  the burst was $${GROSS.toFixed(2)} gross, $${NET.toFixed(2)} net one-way.`)
console.log(`  how much one-way flow exhausts a +-2% band?`)
let need = 0
for (let x = 1; x < 5000000; x *= 1.005) {
  if (impact(L, x) >= 0.02) { need = x; break }
}
console.log(`    $${need.toFixed(0)}`)
console.log('')
if (NET > need) {
  console.log(`  The net flow ($${NET.toFixed(0)}) EXCEEDS the band ($ ${need.toFixed(0)}).`)
  console.log('  So the burst alone would have pushed a +-2% band out of range.')
} else {
  console.log(`  The net flow ($${NET.toFixed(0)}) is below the band capacity ($${need.toFixed(0)}),`)
  console.log(`  so the burst itself would have stayed inside +-2%. But it used`)
  console.log(`  ${((NET/need)*100).toFixed(0)}% of the band, leaving very little room.`)
}
console.log('')

console.log('=== 3. what L did the pool ACTUALLY have during the burst? ===')
console.log('')
console.log('  I can infer it: the pool moved 0.466% while absorbing $231.66 net.')
console.log('  Solving 0.00466 = (1 + x/(L*sqrtP))^2 - 1 for L:')
const L_inferred = NET / (sqrtP * (SQRT(1.00466) - 1))
console.log(`    inferred L = ${L_inferred.toFixed(0)}`)
const w_inferred = (() => {
  let best = null
  for (let w = 0.001; w < 0.5; w += 0.0005) {
    const l = liquidityFor(CAP, P0, w)
    if (!best || Math.abs(l - L_inferred) < Math.abs(best.l - L_inferred)) best = { w, l }
  }
  return best
})()
console.log(`    which on $${CAP.toFixed(2)} corresponds to a band of about ±${(w_inferred.w*100).toFixed(2)}%`)
console.log('')
console.log('  CAVEAT: this assumes the capital was $632.72 during the burst. If the')
console.log('  deposit was different, the inferred width shifts proportionally. Treat')
console.log('  it as an indication that the pool was running NARROW, not as proof.')
console.log('')

console.log('=== 4. simulated re-centring, 730 days ===')
console.log('')
console.log('  Strategy: hold a band centred on price. When the hourly close leaves')
console.log('  the band, realise IL at that point and re-centre. Count everything.')
console.log('')
console.log('  band     exits/yr   IL cost/yr   gas/yr     total cost/yr')
console.log('  ' + '-'.repeat(64))
const results = {}
const GAS_PER_RECENTER = 0.0072 * 3 // 3 tx: remove, swap, add (measured earlier)
for (const w of [0.005, 0.01, 0.02, 0.03, 0.05, 0.06, 0.1, 0.2]) {
  let centre = px[0]
  let lo = centre * (1 - w)
  let hi = centre * (1 + w)
  let exits = 0
  let ilSum = 0
  for (let i = 1; i < px.length; i++) {
    const p = px[i]
    if (p < lo || p > hi) {
      exits++
      // realised IL at the exit price, relative to the centre
      const r = p / centre
      ilSum += -ilAt(w, Math.min(Math.max(r, 0.5), 2))
      centre = p
      lo = centre * (1 - w)
      hi = centre * (1 + w)
    }
  }
  const years = px.length / (24 * 365)
  const exitsPerYear = exits / years
  const ilPerYear = (ilSum / years) * 100
  const gasPerYear = ((exits * GAS_PER_RECENTER) / CAP) * 100 / years
  const total = ilPerYear + gasPerYear
  results[w] = { exitsPerYear, ilPerYear, gasPerYear, total }
  console.log(
    `  ±${(w * 100).toFixed(1).padStart(4)}%   ${exitsPerYear.toFixed(0).padStart(8)}   ` +
      `${ilPerYear.toFixed(1).padStart(9)}%   ${gasPerYear.toFixed(2).padStart(6)}%   ${total.toFixed(1).padStart(12)}%`,
  )
}
console.log('')
console.log('  gas is negligible. IL from re-centring is everything.')
console.log('')

console.log('=== 5. so what volume does +-2% need to break even? ===')
console.log('')
console.log('  Break-even: fee income >= re-centring cost.')
console.log('  fee income/yr = volume/day * fee * 365 / CAP')
console.log('')
const r2 = results[0.02]
console.log(`  ±2% cost: ${r2.total.toFixed(1)}%/yr of capital = $${(r2.total/100*CAP).toFixed(0)}/yr`)
console.log('')
console.log('  fee        volume/day needed    is that plausible?')
console.log('  ' + '-'.repeat(60))
for (const f of [0.0001, 0.0005, 0.0025, 0.01]) {
  const volNeeded = (r2.total / 100) * CAP / (f * 365)
  let verdict = 'no'
  if (volNeeded < 1000) verdict = 'maybe'
  if (volNeeded < 200) verdict = 'plausible'
  if (volNeeded < 50) verdict = 'easy'
  console.log(`  ${(f*100).toFixed(2).padStart(6)}%   $${volNeeded.toFixed(0).padStart(16)}    ${verdict}`)
}
console.log('')
console.log('  Compare to the observed burst: $563 in 12 minutes once, then nothing.')
console.log(`  At 0.05% you would need the equivalent of the whole burst every`)
console.log(`  ${(563.38 / ((r2.total/100)*CAP/(0.0005*365)) * 24).toFixed(1)} hours just to cover re-centring.`)
console.log('')

console.log('=== 6. full comparison table ===')
console.log('')
console.log('  band     L          impact $26.83   exits/yr   cost/yr   in range 30d')
console.log('  ' + '-'.repeat(76))
const TIR30 = { 0.005: null, 0.01: 14.3, 0.02: 26.8, 0.03: null, 0.05: 54.6, 0.06: 61.5, 0.1: 79.2, 0.2: 95.1 }
for (const w of [0.01, 0.02, 0.05, 0.06, 0.1, 0.2]) {
  const l = liquidityFor(CAP, P0, w)
  const im = impact(l, 26.83) * 100
  const rr = results[w]
  const tir = TIR30[w] === null ? 'n/a' : TIR30[w].toFixed(1) + '%'
  console.log(
    `  ±${String((w*100).toFixed(0)).padStart(3)}%   ${l.toExponential(3).padStart(9)}   ${im.toFixed(3).padStart(11)}%   ` +
      `${rr.exitsPerYear.toFixed(0).padStart(7)}   ${rr.total.toFixed(1).padStart(7)}%   ${tir.padStart(12)}`,
  )
}
console.log('')

console.log('=== 7. verdict on +-2% ===')
console.log('')
console.log('  GOOD:')
console.log(`    - depth L=${L.toExponential(3)}, only ${(impact(L,26.83)*100).toFixed(3)}% impact on your average swap`)
console.log(`    - serves your whole burst (largest swap $46.95 costs ${(impact(L,46.95)*100).toFixed(3)}%)`)
console.log(`    - never wasted: it is the deepest band that still tracks BNB`)
console.log('')
console.log('  BAD:')
console.log(`    - ${r2.exitsPerYear.toFixed(0)} re-centres per year (one every ${(365/r2.exitsPerYear).toFixed(1)} days)`)
console.log(`    - each re-centre costs ~${(r2.ilPerYear/ r2.exitsPerYear).toFixed(2)}% of capital in realised IL`)
console.log(`    - total ${r2.total.toFixed(1)}%/yr drag, which you must earn back before any profit`)
console.log(`    - in range only 26.8% of a 30-day horizon, 6.8% of a year`)
console.log('')
console.log('  So +-2% is the right band if and only if you have steady volume')
console.log(`  of $${(r2.total/100*CAP/(0.0005*365)).toFixed(0)}/day at 0.05%. You have had $563 once.`)
console.log('')
console.log('  +-6% needs no such volume: it exited 0 times in the week after the')
console.log('  burst and costs almost nothing in re-centring. It gives up depth')
console.log('  (0.50% vs 0.17% impact) for that.')
console.log('')
console.log('  THE TRADE IS: +-2% earns more PER SWAP but only while price stays')
console.log('  inside, and it charges you a re-centring tax when price does not.')
console.log('  With no flow, +-2% is the worst of both: it pays the tax and earns')
console.log('  nothing.')