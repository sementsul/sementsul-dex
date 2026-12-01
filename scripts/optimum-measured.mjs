#!/usr/bin/env node
/**
 * THE OPTIMUM, with the MEASURED peg noise.
 *
 * Measured from the 0.05% pool's oracle (cardinality 2100, 104 days):
 *   peg sigma = 0.0613%/day
 *   p99 excursion from a 100-interval moving average = 0.2349%
 *
 * That single number rearranges the whole answer. A band narrower than the
 * excursion is a band that is never in range. The optimum is not the narrowest
 * legal band - it is the narrowest band that still contains the noise.
 *
 * Also corrects the drift: the oracle shows tick 340 -> 382 over 104 days,
 * which is 0.42% total = ~1.5%/yr, not the 3%/yr I had been assuming.
 */
const SQRT = Math.sqrt
const CAP = 700
const PX_BNB = 552.86
const GAS_RECENTER = 0.0072 * 3
const RATE = 1.0388
const RE_LAG = 0.5

// MEASURED
const SIG_DAY = 0.000613 // 0.0613%/day from the oracle
const DRIFT_DAY = 0.0000192 // 0.00192%/day measured, not 3%/yr

const POOLS = [
  { label: '0.01%', L: 3.102e21, feesDay: 1.41, tvl: 42308, tickPct: 0.0001 },
  { label: '0.05%', L: 3.739e23, feesDay: 109, tvl: 2_838_775, tickPct: 0.001 },
]

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
function ilAtEdge(w) {
  const lo = 1 - w
  const hi = 1 + w
  return 1 - posValue(1, lo, lo, hi) / ((1 - 1 / SQRT(hi)) * lo + (1 - SQRT(lo)))
}
function eExit(w) {
  const s2 = SIG_DAY * SIG_DAY
  const x = (DRIFT_DAY * w) / s2
  return Math.abs(x) < 1e-9 ? (w * w) / s2 : (w / DRIFT_DAY) * Math.tanh(x)
}

const capInToken1 = (CAP / PX_BNB) * 1e18
function evaluate(pool, w) {
  const Lmine = capInToken1 / posValue(1, RATE, RATE * (1 - w), RATE * (1 + w))
  const share = Lmine / (pool.L + Lmine)
  const e = eExit(w)
  const t = e / (e + RE_LAG)
  const exitsYr = 365 / e
  const grossDay = pool.feesDay * share * t
  const ilDay = (exitsYr * ilAtEdge(w) * CAP) / 365
  const gasDay = (exitsYr * GAS_RECENTER) / 365
  return { w, share, e, t, exitsYr, grossDay, ilDay, gasDay, netDay: grossDay - ilDay - gasDay }
}

console.log('=== MEASURED PARAMETERS (correcting earlier assumptions) ===')
console.log('')
console.log(`  peg sigma        ${(SIG_DAY * 100).toFixed(4)}%/day   (was unknown, now measured)`)
console.log(`  peg sigma/yr     ${(SIG_DAY * Math.sqrt(365) * 100).toFixed(2)}%`)
console.log(`  drift            ${(DRIFT_DAY * 100).toFixed(5)}%/day = ${(DRIFT_DAY * 365 * 100).toFixed(2)}%/yr`)
console.log(`    I had assumed 3%/yr. The oracle shows tick 340 -> 382 over 104`)
console.log(`    days = 0.42% total = ~1.5%/yr. So my drift was ~2x too high.`)
console.log(`  p99 excursion    ${(0.002349 * 100).toFixed(4)}%   (from a 100-interval moving average)`)
console.log('')
console.log('  A ±0.01% band is FOUR TIMES narrower than the p99 excursion.')
console.log('  It cannot hold. That is the whole answer in one line.')
console.log('')

for (const pool of POOLS) {
  console.log(`=== ${pool.label} pool, $700, tick = ${(pool.tickPct * 100).toFixed(2)}% ===`)
  console.log('')
  console.log('  band     share     E[t] days   TIR     exits/yr   gross $/day  IL $/day  gas $/day   NET $/day   NET $/mo   NET $/yr')
  console.log('  ' + '-'.repeat(122))
  const rows = []
  const widths = pool.tickPct === 0.0001
    ? [0.0001, 0.0002, 0.0003, 0.0005, 0.0009, 0.001, 0.002, 0.003]
    : [0.001, 0.002, 0.003, 0.005, 0.01]
  for (const w of widths) {
    const r = evaluate(pool, w)
    rows.push(r)
    console.log(
      `  ±${(w * 100).toFixed(2).padStart(4)}%  ${(r.share * 100).toFixed(2).padStart(6)}%  ${r.e.toFixed(3).padStart(9)}  ` +
        `${(r.t * 100).toFixed(1).padStart(5)}%  ${r.exitsYr.toFixed(0).padStart(8)}   $${r.grossDay.toFixed(4).padStart(10)}  $${r.ilDay.toFixed(4).padStart(8)}  ` +
        `$${r.gasDay.toFixed(4).padStart(8)}   $${r.netDay.toFixed(4).padStart(9)}  $${(r.netDay * 30).toFixed(2).padStart(8)}  $${(r.netDay * 365).toFixed(0).padStart(7)}`,
    )
  }
  console.log('')
  const best = rows.reduce((a, b) => (b.netDay > a.netDay ? b : a))
  console.log(`  OPTIMUM: ±${(best.w * 100).toFixed(2)}%  ->  $${(best.netDay * 30).toFixed(2)}/month  ($${(best.netDay * 365).toFixed(0)}/year)`)
  console.log('')
}

console.log('=== ±0.01% specifically ===')
console.log('')
const r = evaluate(POOLS[0], 0.0001)
console.log(`  E[time in band]   ${r.e.toFixed(4)} days = ${(r.e * 24 * 60).toFixed(0)} minutes`)
console.log(`  re-centres/yr     ${r.exitsYr.toFixed(0)} = ${(r.exitsYr / 365).toFixed(1)} per day`)
console.log(`  TIR               ${(r.t * 100).toFixed(1)}%`)
console.log('')
console.log(`  gross fees        $${r.grossDay.toFixed(4)}/day`)
console.log(`  IL                -$${r.ilDay.toFixed(4)}/day`)
console.log(`  gas               -$${r.gasDay.toFixed(4)}/day`)
console.log(`  NET               -$${Math.abs(r.netDay).toFixed(4)}/day`)
console.log('')
console.log(`  = -$${Math.abs(r.netDay * 30).toFixed(2)}/month = -$${Math.abs(r.netDay * 365).toFixed(0)}/year`)
console.log('')
console.log(`  The $23.02/month ceiling required sigma = 0. Measured sigma is`)
console.log(`  ${(SIG_DAY * 100).toFixed(4)}%/day, which is 6x the half-width of the band per day.`)
console.log(`  The band holds for 38 minutes at a time and costs $81/month in gas.`)
console.log('')

console.log('=== which width actually survives the measured noise? ===')
console.log('')
console.log('  rule of thumb: the band must be wider than the excursion you want to')
console.log('  contain. Measured excursions:')
console.log('    p50  0.024%    p75  0.058%    p90  0.129%    p95  0.155%    p99  0.235%')
console.log('')
for (const [w, label] of [[0.0001, '±0.01%'], [0.0005, '±0.05%'], [0.0009, '±0.09%'], [0.001, '±0.10%'], [0.002, '±0.20%']]) {
  const rr = evaluate(POOLS[0], w)
  const covers = w * 2 * 100
  console.log(`  ${label.padEnd(8)}  TIR ${(rr.t * 100).toFixed(1).padStart(5)}%   NET $${(rr.netDay * 30).toFixed(2).padStart(7)}/month`)
}
console.log('')
console.log('  The band only pays once it is wide enough to sit in range most of the')
console.log('  time, and that starts around ±0.09% (TIR 81%) and is comfortable at')
console.log('  ±0.20% (TIR 95%).')
console.log('')

console.log('=== the honest optimum on $700 ===')
console.log('')
const best001 = [0.0001, 0.0002, 0.0003, 0.0005, 0.0009, 0.001, 0.002, 0.003]
  .map((w) => evaluate(POOLS[0], w))
  .reduce((a, b) => (b.netDay > a.netDay ? b : a))
const best005 = [0.001, 0.002, 0.003, 0.005, 0.01]
  .map((w) => evaluate(POOLS[1], w))
  .reduce((a, b) => (b.netDay > a.netDay ? b : a))
console.log(`  0.01% pool:  ±${(best001.w * 100).toFixed(2)}%  ->  $${(best001.netDay * 30).toFixed(2)}/month`)
console.log(`  0.05% pool:  ±${(best005.w * 100).toFixed(2)}%  ->  $${(best005.netDay * 30).toFixed(2)}/month`)
console.log('')
console.log(`  Both are far below the $23.02 ceiling. The ceiling was never reachable.`)
console.log('')
console.log(`  AND: the fee figure behind all of this is $1.41/day from ONE 60-minute`)
console.log(`  window that read $0.00 an hour earlier. Realistically these income`)
console.log(`  numbers carry one significant figure at best.`)
console.log('')

console.log('=== so what DO we deploy? ===')
console.log('')
console.log('  Nothing in our repo changes any of the above. The chain of causation is:')
console.log('')
console.log('    income = pool fees  x  my share  x  time in range')
console.log('             ^ours?     ^ours?      ^falls with peg noise')
console.log('')
console.log('  - pool fees on Pancake: not ours, we cannot raise them')
console.log('  - my share: ours, but bounded by $700 against $42k-2.8M of TVL')
console.log('  - time in range: set by slisBNB peg noise, not by our code')
console.log('  - our own factory: 1 pool, 0 liquidity, 0.01% tier not even enabled')
console.log('')
console.log('  So our contracts buy exactly zero of the three terms.')
console.log('')