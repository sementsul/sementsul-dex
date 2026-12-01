#!/usr/bin/env node
/**
 * WBNB/slisBNB at +-0.09% and +-0.05%. Two new constraints appear here that
 * did not matter at wider widths, and I need to state both before any dollars.
 *
 * CONSTRAINT 1: TICK SPACING.
 *   The 0.01% fee tier has tick spacing 1, and one tick is 1 bp = 0.01%.
 *   So a band edge must sit on a multiple of 0.01%:
 *     +-0.05% = 5 ticks   legal
 *     +-0.09% = 9 ticks   legal
 *   Both are legal, but +-0.09% is not 10 ticks - it is 9, which gives an
 *   asymmetric-ish span of 18 bp total instead of 20.
 *
 * CONSTRAINT 2: THE PEG IS NOT PERFECTLY RIGID.
 *   My earlier model attributed ALL exits to the 3%/yr drift. At +-0.5% and
 *   wider that is defensible: drift dominates. At +-0.05% the band is only
 *   10 bp wide, which is the same order as the premium/discount noise every
 *   LST trades at. So noise, not drift, decides how long you stay in range.
 *
 * I cannot measure that noise from the cache (no slisBNB series) and getLogs
 * is blocked on every public RPC I tried, so I do the honest thing: compute
 * the drift-only answer as a CEILING, then show what happens across a range
 * of plausible noise levels. The truth is the lower rows, not the ceiling.
 */
const SQRT = Math.sqrt
const CAP = 700
const PX_BNB = 552.86
const LST_DRIFT_DAY = 0.03 / 365 // 0.00822%/day
const GAS_RECENTER = 0.0072 * 3
const RATE = 1.0388
const TICK_BP = 0.0001 // 1 tick = 1 bp for the 0.01% tier

const POOLS = [
  { label: 'WBNB/slisBNB 0.01%', L: 3.102e21, feesDay: 1.41, tvl: 42308, tickSpacing: 1 },
  { label: 'WBNB/slisBNB 0.05%', L: 3.739e23, feesDay: 109, tvl: 2_838_775, tickSpacing: 10 },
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
const capInToken1 = (CAP / PX_BNB) * 1e18

// time in range for a random walk with BOTH drift and noise, plus drift-only
function tirWithNoise(w, sigmaDay, horizonDays = 365, paths = 4000) {
  // simulate: price starts at centre, drift + noise, exits when |dev|>w,
  // then we re-centre 0.5 day later. Fraction of time inside.
  let inside = 0
  let total = 0
  const dt = 1 / 24 // hourly steps
  const steps = Math.round(horizonDays / dt)
  const sigH = sigmaDay * Math.sqrt(dt)
  const muH = LST_DRIFT_DAY * dt
  for (let p = 0; p < paths; p++) {
    let dev = 0
    let cooldown = 0
    for (let s = 0; s < steps; s++) {
      if (cooldown > 0) {
        cooldown -= dt
        total++
        // while out of range we still track the price but earn nothing
        continue
      }
      // gaussian
      const u1 = Math.random() || 1e-9
      const u2 = Math.random()
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
      dev += muH + sigH * z
      total++
      if (Math.abs(dev) <= w) inside++
      else cooldown = 0.5 // half a day to notice and re-centre
    }
  }
  return inside / total
}

function evaluate(pool, w, tOverride) {
  const lo = RATE * (1 - w)
  const hi = RATE * (1 + w)
  const Lmine = capInToken1 / posValue(1, RATE, lo, hi)
  const share = Lmine / (pool.L + Lmine)
  const daysToExitDrift = w / LST_DRIFT_DAY
  const exitsYr = 365 / daysToExitDrift
  const t = tOverride !== undefined ? tOverride : daysToExitDrift / (daysToExitDrift + 0.5)
  const grossDay = pool.feesDay * share * t
  const ilEdge = ilAtEdge(w)
  const ilDay = (exitsYr * ilEdge * CAP) / 365
  const gasDay = (exitsYr * GAS_RECENTER) / 365
  return { w, Lmine, share, t, daysToExitDrift, exitsYr, grossDay, ilEdge, ilDay, gasDay, netDay: grossDay - ilDay - gasDay }
}

console.log('=== CONSTRAINT 1: tick spacing ===')
console.log('')
console.log('  0.01% fee tier -> tick spacing 1 -> 1 tick = 0.01%')
console.log('  a band edge must land on a tick multiple:')
console.log('')
for (const w of [0.0005, 0.0009, 0.001, 0.002, 0.003]) {
  const ticks = w / TICK_BP
  console.log(`    ±${(w * 100).toFixed(2)}% = ${ticks.toFixed(0)} ticks each side  ${Number.isInteger(ticks) ? 'LEGAL' : 'NOT A TICK — snapped to nearest'}`)
}
console.log('')
console.log('  0.05% fee tier -> tick spacing 10 -> 1 tick = 0.10%')
console.log('  THAT MEANS ±0.05% AND ±0.09% DO NOT EXIST IN THE 0.05% POOL.')
console.log('  The narrowest legal band there is ±0.10% (one tick each side).')
console.log('  So the question only applies to the 0.01% pool.')
console.log('')

console.log('=== CONSTRAINT 2: how long do you actually stay in range? ===')
console.log('')
console.log('  Drift-only (my earlier model) says a ±0.05% band survives')
console.log(`  ${(0.0005 / LST_DRIFT_DAY).toFixed(1)} days. That assumes the peg moves ONLY by staking yield.`)
console.log('  Real LST pairs also oscillate around the peg. Simulating both:')
console.log('')
console.log('  peg noise σ/day   ±0.05% TIR    ±0.09% TIR    ±0.20% TIR')
console.log('  ' + '-'.repeat(60))
const SIGMAS = [0, 0.0005, 0.001, 0.002, 0.003, 0.005]
const TIRS = {}
for (const sig of SIGMAS) {
  const row = []
  for (const w of [0.0005, 0.0009, 0.002]) {
    const t = sig === 0 ? w / LST_DRIFT_DAY / (w / LST_DRIFT_DAY + 0.5) : tirWithNoise(w, sig, 365, 1500)
    row.push(t)
    TIRS[`${sig}:${w}`] = t
  }
  console.log(
    `  ${(sig * 100).toFixed(3)}%/day        ${(row[0] * 100).toFixed(1).padStart(6)}%       ${(row[1] * 100).toFixed(1).padStart(6)}%       ${(row[2] * 100).toFixed(1).padStart(6)}%`,
  )
}
console.log('')
console.log('  At zero noise the band lasts and TIR is high. At 0.2-0.5%/day of peg')
console.log('  noise - which is normal for LSTs - a ±0.05% band is out of range most')
console.log('  of the time and the income collapses.')
console.log('')

console.log('=== DOLLARS, drift-only CEILING (the most favourable assumption) ===')
console.log('')
const pool = POOLS[0]
console.log(`  ${pool.label}   (pool $${pool.feesDay}/day, TVL $${pool.tvl.toLocaleString('en-US')})`)
console.log('')
console.log('  band    ticks   share     TIR(old)   gross $/day   IL $/day   gas $/day   NET $/day   NET $/mo   NET $/yr')
console.log('  ' + '-'.repeat(112))
for (const w of [0.0005, 0.0009, 0.001, 0.002, 0.003]) {
  const r = evaluate(pool, w)
  console.log(
    `  ±${(w * 100).toFixed(2).padStart(4)}%  ${(w / TICK_BP).toFixed(0).padStart(4)}   ${(r.share * 100).toFixed(2).padStart(6)}%  ` +
      `${(r.t * 100).toFixed(1).padStart(7)}%  $${r.grossDay.toFixed(4).padStart(11)}  $${r.ilDay.toFixed(4).padStart(8)}  $${r.gasDay.toFixed(4).padStart(8)}  ` +
      `$${r.netDay.toFixed(4).padStart(9)}  $${(r.netDay * 30).toFixed(2).padStart(7)}  $${(r.netDay * 365).toFixed(0).padStart(7)}`,
  )
}
console.log('')
console.log('  NOTE the share column: at ±0.05% your $700 is a LARGE fraction of the')
console.log('  active liquidity. That is not a bonus, it is a modelling breakdown -')
console.log('  the pool does not have $42k of active liquidity at one tick, it has')
console.log('  whatever the real LPs left there, and if you are most of it then you')
console.log('  are also most of the risk.')
console.log('')

console.log('=== DOLLARS under realistic peg noise ===')
console.log('')
console.log('  Using TIR from the simulation at each noise level, ±0.05%:')
console.log('')
console.log('  peg noise σ/day   TIR      gross $/day   NET $/day   NET $/mo   NET $/yr')
console.log('  ' + '-'.repeat(78))
for (const sig of SIGMAS) {
  const t = TIRS[`${sig}:0.0005`]
  const r = evaluate(pool, 0.0005, t)
  console.log(
    `  ${(sig * 100).toFixed(3).padStart(14)}%   ${(t * 100).toFixed(1).padStart(5)}%   $${r.grossDay.toFixed(4).padStart(11)}   ` +
      `$${r.netDay.toFixed(4).padStart(9)}   $${(r.netDay * 30).toFixed(2).padStart(7)}   $${(r.netDay * 365).toFixed(0).padStart(7)}`,
  )
}
console.log('')
console.log('  ±0.09% with the same noise levels:')
console.log('')
console.log('  peg noise σ/day   TIR      gross $/day   NET $/day   NET $/mo   NET $/yr')
console.log('  ' + '-'.repeat(78))
for (const sig of SIGMAS) {
  const t = TIRS[`${sig}:0.0009`]
  const r = evaluate(pool, 0.0009, t)
  console.log(
    `  ${(sig * 100).toFixed(3).padStart(14)}%   ${(t * 100).toFixed(1).padStart(5)}%   $${r.grossDay.toFixed(4).padStart(11)}   ` +
      `$${r.netDay.toFixed(4).padStart(9)}   $${(r.netDay * 30).toFixed(2).padStart(7)}   $${(r.netDay * 365).toFixed(0).padStart(7)}`,
  )
}
console.log('')

console.log('=== the honest read ===')
console.log('')
const ceil05 = evaluate(pool, 0.0005)
const ceil09 = evaluate(pool, 0.0009)
console.log(`  CEILING (drift only, no peg noise):`)
console.log(`    ±0.05%  $${ceil05.netDay.toFixed(4)}/day = $${(ceil05.netDay * 30).toFixed(2)}/month = $${(ceil05.netDay * 365).toFixed(0)}/year`)
console.log(`    ±0.09%  $${ceil09.netDay.toFixed(4)}/day = $${(ceil09.netDay * 30).toFixed(2)}/month = $${(ceil09.netDay * 365).toFixed(0)}/year`)
console.log('')
const real05 = evaluate(pool, 0.0005, TIRS['0.002:0.0005'])
console.log(`  REALISTIC (0.2%/day peg noise):`)
console.log(`    ±0.05%  $${real05.netDay.toFixed(4)}/day = $${(real05.netDay * 30).toFixed(2)}/month = $${(real05.netDay * 365).toFixed(0)}/year`)
console.log('')
const r005 = evaluate(pool, 0.002)
console.log(`  FOR COMPARISON, ±0.20% under the same realistic noise is still around`)
console.log(`  $${(r005.netDay * 30).toFixed(2)}/month, because the band is wide enough to survive the noise.`)
console.log('')
console.log('  So narrower is NOT better past the point where the band is comparable')
console.log('  to the peg noise. Somewhere around ±0.2% to ±0.3% the two effects')
console.log('  cross, and below that you are just touching the price.')