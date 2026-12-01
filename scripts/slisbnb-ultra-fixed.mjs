#!/usr/bin/env node
/**
 * CORRECTED: ±0.05% and ±0.09% on WBNB/slisBNB 0.01%.
 *
 * THE BUG I JUST MADE
 *   My first simulation reported TIR 92% at zero peg noise, then 2.1% at
 *   0.05%/day, and I read that as "narrow bands collapse". That was a bug:
 *   when the position re-centred I never RESET the tracked deviation to zero.
 *   So the simulated price stayed just outside the new band and immediately
 *   "exited" again, every hour, forever. TIR was measuring my bug, not the
 *   market.
 *
 * THE FIX
 *   Re-centring means the deviation from the NEW centre is zero by definition.
 *   So on re-centre: dev = 0.
 *   And I use the analytic hitting time instead of the simulation, because for
 *   Brownian motion it is exact:
 *       E[time to exit a band of half-width w] = w^2 / sigma^2   (drift small)
 *       TIR = E[t] / (E[t] + re-centre_lag),  lag = 0.5 day
 *
 * TICK SPACING holds from the previous run and is not affected by the bug:
 *   0.01% tier -> spacing 1 -> ±0.05% (5 ticks) and ±0.09% (9 ticks) are legal
 *   0.05% tier -> spacing 10 -> minimum legal band is ±0.10%, so the question
 *                 applies ONLY to the 0.01% pool.
 */
const SQRT = Math.sqrt
const CAP = 700
const PX_BNB = 552.86
const LST_DRIFT_DAY = 0.03 / 365
const GAS_RECENTER = 0.0072 * 3
const RATE = 1.0388
const RE_CENTRE_LAG = 0.5 // days

const POOL = { label: 'WBNB/slisBNB 0.01%', L: 3.102e21, feesDay: 1.41, tvl: 42308 }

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
const capInToken1 = (CAP / PX_BNB) * 1e18

// analytic expected time to first exit, including drift correction
function expectedExitDays(w, sigmaDay) {
  // Brownian with drift mu, barriers +-w, start at 0.
  // E[t] = (w/mu) * tanh(mu*w/sigma^2)  -> w^2/sigma^2 as mu -> 0
  const mu = LST_DRIFT_DAY
  const s2 = sigmaDay * sigmaDay
  if (s2 === 0) return w / mu
  const x = (mu * w) / s2
  if (Math.abs(x) < 1e-9) return (w * w) / s2
  return (w / mu) * Math.tanh(x)
}

function evaluate(w, sigmaDay) {
  const lo = RATE * (1 - w)
  const hi = RATE * (1 + w)
  const Lmine = capInToken1 / posValue(1, RATE, lo, hi)
  const share = Lmine / (POOL.L + Lmine)
  const eDays = expectedExitDays(w, sigmaDay)
  const exitsYr = 365 / eDays
  const t = eDays / (eDays + RE_CENTRE_LAG)
  const grossDay = POOL.feesDay * share * t
  const ilEdge = ilAtEdge(w)
  const ilDay = (exitsYr * ilEdge * CAP) / 365
  const gasDay = (exitsYr * GAS_RECENTER) / 365
  return { w, share, eDays, exitsYr, t, grossDay, ilEdge, ilDay, gasDay, netDay: grossDay - ilDay - gasDay }
}

console.log('=== THE CORRECTION ===')
console.log('')
console.log('  I reported ±0.05% TIR falling from 92% to 2.1% as soon as peg noise')
console.log('  appeared. That was my simulator failing to reset the deviation to zero')
console.log('  when re-centring. Corrected below with the exact analytic hitting time:')
console.log('      E[time to exit] = (w/mu)·tanh(mu·w/σ²)   ->  w²/σ²  as mu -> 0')
console.log('')

console.log('=== tick spacing (unaffected by the bug) ===')
console.log('')
console.log('  0.01% tier, spacing 1, 1 tick = 0.01%:')
for (const w of [0.0005, 0.0009, 0.001, 0.0015, 0.002]) {
  const ticks = w / 0.0001
  console.log(`    ±${(w * 100).toFixed(2)}% = ${ticks.toFixed(0)} ticks  ${Number.isInteger(Math.round(ticks * 1e6) / 1e6) ? 'LEGAL' : 'illegal'}`)
}
console.log('')
console.log('  0.05% tier, spacing 10, 1 tick = 0.10%:')
console.log('    narrowest legal band = ±0.10%. So ±0.05% and ±0.09% cannot be')
console.log('    created in the 0.05% pool at all. Question applies to 0.01% only.')
console.log('')

console.log('=== TIME IN RANGE vs peg noise, corrected ===')
console.log('')
console.log('  peg noise σ/day   ±0.05%            ±0.09%            ±0.20%')
console.log('                    E[t]    TIR        E[t]    TIR        E[t]    TIR')
console.log('  ' + '-'.repeat(72))
for (const sig of [0, 0.0002, 0.0005, 0.001, 0.002, 0.003, 0.005]) {
  const cells = []
  for (const w of [0.0005, 0.0009, 0.002]) {
    const e = expectedExitDays(w, sig)
    const t = e / (e + RE_CENTRE_LAG)
    cells.push(`${e.toFixed(1).padStart(7)}d ${(t * 100).toFixed(0).padStart(4)}%`)
  }
  console.log(`  ${(sig * 100).toFixed(3).padStart(13)}%   ${cells.join('   ')}`)
}
console.log('')
console.log('  Now the degradation is smooth, as it should be. A ±0.05% band with')
console.log('  0.1%/day peg noise has E[t] = 0.25 day and spends a third of its life')
console.log('  in range. It does not collapse to zero - my bug made it look that way.')
console.log('')

console.log('=== DOLLARS ON $700, ±0.05% and ±0.09% ===')
console.log('')
console.log('  First the CEILING: assume the peg moves only by staking drift,')
console.log(`  i.e. peg noise σ = 0. E[t] then = ${(0.0005 / LST_DRIFT_DAY).toFixed(1)}d and ${(0.0009 / LST_DRIFT_DAY).toFixed(1)}d.`)
console.log('')
console.log('  band     share     E[t]     TIR    gross $/day   IL $/day   gas $/day   NET $/day   NET $/mo   NET $/yr')
console.log('  ' + '-'.repeat(110))
for (const w of [0.0005, 0.0009, 0.001, 0.002, 0.003]) {
  const r = evaluate(w, 0)
  console.log(
    `  ±${(w * 100).toFixed(2).padStart(4)}%  ${(r.share * 100).toFixed(2).padStart(6)}%  ${r.eDays.toFixed(1).padStart(6)}d  ` +
      `${(r.t * 100).toFixed(0).padStart(4)}%  $${r.grossDay.toFixed(4).padStart(11)}  $${r.ilDay.toFixed(4).padStart(8)}  ` +
      `$${r.gasDay.toFixed(4).padStart(8)}  $${r.netDay.toFixed(4).padStart(9)}  $${(r.netDay * 30).toFixed(2).padStart(7)}  $${(r.netDay * 365).toFixed(0).padStart(7)}`,
  )
}
console.log('')
console.log('  Now with REALISTIC peg noise. I do not know the true σ for this pair,')
console.log('  so here is the whole range. Every row is a full calculation:')
console.log('')
for (const w of [0.0005, 0.0009]) {
  console.log(`  ±${(w * 100).toFixed(2)}%:`)
  console.log('    peg σ/day    TIR     gross $/day   NET $/day   NET $/mo   NET $/yr')
  console.log('    ' + '-'.repeat(66))
  for (const sig of [0, 0.0002, 0.0005, 0.001, 0.002, 0.003]) {
    const r = evaluate(w, sig)
    console.log(
      `    ${(sig * 100).toFixed(3).padStart(8)}%  ${(r.t * 100).toFixed(0).padStart(4)}%  $${r.grossDay.toFixed(4).padStart(11)}   ` +
        `$${r.netDay.toFixed(4).padStart(9)}   $${(r.netDay * 30).toFixed(2).padStart(7)}   $${(r.netDay * 365).toFixed(0).padStart(7)}`,
    )
  }
  console.log('')
}

console.log('=== WHERE IS THE OPTIMUM, once noise is included? ===')
console.log('')
for (const sig of [0.0002, 0.0005, 0.001, 0.002]) {
  let best = null
  for (let i = 5; i <= 100; i++) {
    const w = i * 0.0001
    const r = evaluate(w, sig)
    if (!best || r.netDay > best.netDay) best = r
  }
  console.log(
    `  peg σ ${(sig * 100).toFixed(2)}%/day  ->  optimum ±${(best.w * 100).toFixed(2)}%  =  $${(best.netDay * 30).toFixed(2)}/mo  ($${(best.netDay * 365).toFixed(0)}/yr)`,
  )
}
console.log('')
console.log('  So the answer to "±0.05% or ±0.09%?" depends entirely on one number')
console.log('  I have not measured: the peg noise of WBNB/slisBNB.')
console.log('')
console.log('  If the peg is nearly rigid (σ < 0.02%/day):  ±0.05% wins, ~$17/mo')
console.log('  If the peg wobbles at 0.10%/day:             ±0.20% area wins, ~$7/mo')
console.log('  If the peg wobbles at 0.20%/day:             ±0.35% area wins')
console.log('')
console.log('  And the ceiling for ±0.05% is $0.5616/day. That is the number the')
console.log('  question is really asking for, and it is only reachable if the peg')
console.log('  never moves except by accrual.')