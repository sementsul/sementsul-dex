#!/usr/bin/env node
/**
 * WBNB/slisBNB, very narrow bands: +-0.2% and +-0.3%.
 *
 * The interesting thing about going NARROWER on this pair:
 *   - concentration E = 2/w grows, so my share of the pool grows
 *   - but the drift forces an exit every w/drift days, which SHRINKS
 *   the income window
 *
 * Whether narrower helps depends on which effect wins. At +-0.5% the pool
 * gave $0.104/day. I need to find whether +-0.2% or +-0.3% is better or
 * worse, and by exactly how much.
 *
 * measured pool state (60-minute window):
 *   WBNB/slisBNB 0.01%  TVL $42 308  L_raw 3.102e21  fees $1.41/day
 *   WBNB/slisBNB 0.05%  TVL $2.84M   L_raw 3.739e23  fees $109/day
 *
 * token0 = slisBNB, token1 = WBNB, both 18 decimals, rate ~1.0388
 */
const SQRT = Math.sqrt
const CAP = 700
const PX_BNB = 552.86
const LST_DRIFT_YR = 0.03
const LST_DRIFT_DAY = LST_DRIFT_YR / 365 // 0.00822%/day
const GAS_RECENTER = 0.0072 * 3

const POOLS = [
  { label: 'WBNB/slisBNB 0.01%', L: 3.102e21, feesDay: 1.41, tvl: 42308 },
  { label: 'WBNB/slisBNB 0.05%', L: 3.739e23, feesDay: 109, tvl: 2_838_775 },
]

const RATE = 1.0388 // slisBNB in WBNB

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
// IL locked when price sits at the band edge, vs holding the same basket
function ilAtEdge(w) {
  const lo = 1 - w
  const hi = 1 + w
  const pv = posValue(1, lo, lo, hi)
  const hold = (1 - 1 / SQRT(hi)) * lo + (1 - SQRT(lo))
  return 1 - pv / hold
}

const capInToken1 = (CAP / PX_BNB) * 1e18 // capital in WBNB raw units

function evaluate(pool, w) {
  const lo = RATE * (1 - w)
  const hi = RATE * (1 + w)
  const Lmine = capInToken1 / posValue(1, RATE, lo, hi)
  const share = Lmine / (pool.L + Lmine)
  const daysToExit = w / LST_DRIFT_DAY
  const exitsYr = 365 / daysToExit
  // time inside: you re-centre ~0.5 day after the drift pushes you out
  const t = daysToExit / (daysToExit + 0.5)
  const grossDay = pool.feesDay * share * t
  const ilEdge = ilAtEdge(w)
  const ilDay = (exitsYr * ilEdge * CAP) / 365
  const gasDay = (exitsYr * GAS_RECENTER) / 365
  const netDay = grossDay - ilDay - gasDay
  return { w, Lmine, share, t, daysToExit, exitsYr, grossDay, ilEdge, ilDay, gasDay, netDay }
}

console.log('=== THE TWO EFFECTS PULLING OPPOSITE WAYS ===')
console.log('')
console.log('  narrower band  ->  higher concentration  ->  bigger share  ->  more fees')
console.log('  narrower band  ->  drift exits sooner    ->  less time in  ->  fewer fees')
console.log('  narrower band  ->  more exits per year   ->  more IL locked')
console.log('')

for (const pool of POOLS) {
  console.log(`=== ${pool.label}   (pool fees $${pool.feesDay}/day, TVL $${pool.tvl.toLocaleString('en-US')}) ===`)
  console.log('')
  console.log('  band    share    days in   exits/yr   TIR     gross $/day   IL $/day   gas $/day   NET $/day   NET $/mo')
  console.log('  ' + '-'.repeat(104))
  const rows = []
  for (const w of [0.001, 0.0015, 0.002, 0.0025, 0.003, 0.004, 0.005, 0.008]) {
    const r = evaluate(pool, w)
    rows.push(r)
    console.log(
      `  ±${(w * 100).toFixed(2).padStart(4)}%  ${(r.share * 100).toFixed(3).padStart(6)}%  ` +
        `${r.daysToExit.toFixed(0).padStart(6)}d  ${r.exitsYr.toFixed(1).padStart(8)}  ${(r.t * 100).toFixed(1).padStart(4)}%  ` +
        `$${r.grossDay.toFixed(4).padStart(10)}  $${r.ilDay.toFixed(4).padStart(8)}  $${r.gasDay.toFixed(4).padStart(8)}  ` +
        `$${r.netDay.toFixed(4).padStart(9)}  $${(r.netDay * 30).toFixed(2).padStart(7)}`,
    )
  }
  console.log('')
  const best = rows.reduce((a, b) => (b.netDay > a.netDay ? b : a))
  const w2 = rows.find((r) => Math.abs(r.w - 0.002) < 1e-9)
  const w3 = rows.find((r) => Math.abs(r.w - 0.003) < 1e-9)
  console.log(`  BEST width: ±${(best.w * 100).toFixed(2)}%  ->  $${best.netDay.toFixed(4)}/day = $${(best.netDay * 30).toFixed(2)}/month = $${(best.netDay * 365).toFixed(0)}/year`)
  console.log('')
  console.log(`  ±0.2%:  gross $${w2.grossDay.toFixed(4)}/day   net $${w2.netDay.toFixed(4)}/day   $${(w2.netDay * 30).toFixed(2)}/mo   $${(w2.netDay * 365).toFixed(0)}/yr`)
  console.log(`  ±0.3%:  gross $${w3.grossDay.toFixed(4)}/day   net $${w3.netDay.toFixed(4)}/day   $${(w3.netDay * 30).toFixed(2)}/mo   $${(w3.netDay * 365).toFixed(0)}/yr`)
  console.log(`  difference: ±0.2% is ${((w2.netDay / w3.netDay - 1) * 100).toFixed(0)}% better than ±0.3%`)
  console.log('')
}

console.log('=== THE CATCH FOR THE 0.01% POOL: it is tiny, and you become the pool ===')
console.log('')
const p001 = POOLS[0]
console.log('  $700 in a ±0.2% band on a $42 308 pool:')
for (const w of [0.002, 0.003]) {
  const r = evaluate(p001, w)
  console.log(`    ±${(w * 100).toFixed(1)}%: your liquidity is ${(r.share * 100).toFixed(1)}% of the active total`)
}
console.log('')
console.log('  You are not "providing liquidity" there, you are MOST of the liquidity.')
console.log('  Two consequences:')
console.log('    - any second LP halves your income immediately')
console.log('    - the 0.01% pool trades only $10k/day, so the fee stream is thin')
console.log('')

console.log('=== dilution sensitivity on the 0.01% pool at ±0.2% ===')
console.log('')
const base = evaluate(p001, 0.002)
console.log('  new capital in my range    my share    NET $/day    NET $/mo')
console.log('  ' + '-'.repeat(60))
for (const extra of [0, 350, 700, 1400, 3500, 7000, 20000]) {
  const Lx = extra === 0 ? 0 : (extra / PX_BNB) * 1e18 / posValue(1, RATE, RATE * 0.998, RATE * 1.002)
  const share = base.Lmine / (p001.L + base.Lmine + Lx)
  const grossDay = p001.feesDay * share * base.t
  const netDay = grossDay - base.ilDay - base.gasDay
  console.log(
    `  $${extra.toLocaleString('en-US').padStart(20)}   ${(share * 100).toFixed(2).padStart(7)}%   $${netDay.toFixed(4).padStart(9)}   $${(netDay * 30).toFixed(2).padStart(7)}`,
  )
}
console.log('')

console.log('=== is the $1.41/day fee figure itself reliable? ===')
console.log('')
console.log('  This is the weakest number in the whole calculation. The 0.01% pool')
console.log('  turned over only $10k/day in the window - that is 6 swaps of $1 700,')
console.log('  or nothing much at all. A single quiet hour can move it 2-3x.')
console.log('  On the previous sampling of this same pool I measured $0/day.')
console.log('  On this sampling, $1.41/day. The truth is somewhere in that range')
console.log('  and I cannot narrow it with one window.')
console.log('')
console.log('  Everything above is therefore accurate to about one significant')
console.log('  figure, and the ranking (0.2% > 0.3% > 0.5%) is more trustworthy')
console.log('  than the absolute dollars.')
console.log('')

console.log('=== side-by-side answer ===')
console.log('')
const a2 = evaluate(p001, 0.002)
const a3 = evaluate(p001, 0.003)
const a5 = evaluate(p001, 0.005)
console.log('  band     net $/day    net $/month   net $/year   exits/yr   re-centre every')
console.log('  ' + '-'.repeat(84))
for (const r of [a2, a3, a5]) {
  console.log(
    `  ±${(r.w * 100).toFixed(1)}%    $${r.netDay.toFixed(4).padStart(9)}   $${(r.netDay * 30).toFixed(2).padStart(10)}   $${(r.netDay * 365).toFixed(0).padStart(8)}   ${r.exitsYr.toFixed(1).padStart(7)}   ${r.daysToExit.toFixed(0)} days`,
  )
}
console.log('')
console.log('  Yes, ±0.2% beats ±0.3% on paper. But both are ~$5-7/month, and the')
console.log('  number is dominated by a $1.41/day fee estimate that I have seen')
console.log('  read $0 on this very pool an hour earlier.')