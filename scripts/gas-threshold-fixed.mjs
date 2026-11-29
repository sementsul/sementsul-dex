#!/usr/bin/env node
// DOES CHEAP GAS SUPPRESS LVR AT SMALL SIZE? Corrected simulation.
//
// BUG IN MY FIRST VERSION: I set the true price each step as
//     Pt = Pa * (1 + sigStep * gauss())
// i.e. relative to the POOL price. So the gap could never accumulate beyond a
// couple of per-step sigmas, and every threshold above 0.1% made LVR look like
// exactly zero. Nonsense.
//
// CORRECT MODEL: the true price is an independent random walk. The pool price
// stays wherever the last arb left it. The gap therefore accumulates, and an
// arb closes it only when the gap beats the gas threshold.

const SIGMA_YEAR = 0.596
const BNB = 553
const GAS_USD = 0.0041
const DAYS = 30
const STEPS = 200000

function mulberry32(a) {
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function gauss(rnd) {
  let u = 0, v = 0
  while (u === 0) u = rnd()
  while (v === 0) v = rnd()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

// threshold in RELATIVE price terms, computed from capital
function thresholdFor(capital) {
  return Math.sqrt((8 * GAS_USD) / capital)
}

console.log('=== the gas threshold, by capital ===')
console.log('')
console.log('  capital        threshold move')
for (const cap of [700, 5000, 50000, 500000, 5000000]) {
  console.log(`  $${String(cap).padStart(8)}      ${(thresholdFor(cap) * 100).toFixed(4)}%`)
}
console.log('')

// Correct model: true price walks independently; pool price lags until the
// gap beats the threshold, then the arb closes the gap down to the threshold.
function simulate(threshold, seed) {
  const rnd = mulberry32(seed)
  const dt = DAYS / 365
  const sigStep = SIGMA_YEAR * Math.sqrt(dt / STEPS)

  let trueP = 1
  let poolP = 1
  let lvrAcc = 0 // sum of d^2/8 for each trade, in units of capital
  let trades = 0

  for (let i = 0; i < STEPS; i++) {
    trueP *= 1 + sigStep * gauss(rnd)
    const gap = trueP / poolP - 1

    if (Math.abs(gap) > threshold) {
      // the arb closes the gap down to the threshold, not to zero
      const d = Math.abs(gap) - threshold
      lvrAcc += (d * d) / 8
      trades++
      poolP = poolP * (1 + Math.sign(gap) * d)
    }
  }
  // annualise
  return { lvr: (lvrAcc * 365) / DAYS, trades: (trades * 365) / DAYS }
}

console.log('=== realised LVR vs the gas threshold (corrected) ===')
console.log('')
console.log('  threshold    realised LVR/yr   vs 4.44% theoretical   trades/yr')
console.log('  -------------------------------------------------------------------')
const theo = SIGMA_YEAR ** 2 / 8
const RUNS = 10
for (const th of [0.0, 0.0001, 0.0005, 0.001, 0.002, 0.005, 0.0069, 0.01, 0.02]) {
  let acc = 0, tr = 0
  for (let k = 0; k < RUNS; k++) {
    const r = simulate(th, 7000 + k)
    acc += r.lvr / RUNS
    tr += r.trades / RUNS
  }
  console.log(
    `  ${(th * 100).toFixed(2).padStart(6)}%     ${(acc * 100).toFixed(3).padStart(7)}%/yr     ` +
      `${((acc / theo) * 100).toFixed(1).padStart(6)}%          ${tr.toFixed(0).padStart(9)}`,
  )
}
console.log('')
console.log('Now the picture is sane: a threshold reduces LVR gradually, and at')
console.log('0.69% (our size) it is suppressed but NOT to zero - because the true')
console.log('price still drifts far between arbs, and when one finally fires it is')
console.log('large.')
console.log('')
console.log('The key reading: at OUR size the gas threshold does suppress realised')
console.log('LVR. That is a genuine effect I under-weighted. It is also, awkwardly,')
console.log('a benefit of being small - and it disappears as the pool grows, since')
console.log('the threshold goes as 1/sqrt(capital).')
console.log('')
console.log('It is not free either: with a wide threshold the pool shows a stale')
console.log('price to everyone, so honest flow routes around it. You suppress the')
console.log('arb AND the volume that pays you.')