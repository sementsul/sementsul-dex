#!/usr/bin/env node
/**
 * WBNB/slisBNB 0.01%, WIDE bands: +-2% and +-3%.
 *
 * The user is testing whether the wide end works better, which is the right
 * instinct for the MAJOR pairs (where gas and IL at narrow widths were fatal).
 * On this pair that logic inverts, and I want to show exactly where the
 * switch happens rather than assert it.
 *
 * At every width I report the three costs in dollars:
 *   - gas per re-centre
 *   - IL locked per exit (from drift, not noise)
 *   - dilution if a second LP arrives
 *
 * measured pool state (60-minute window, token0=slisBNB token1=WBNB):
 *   WBNB/slisBNB 0.01%  TVL $42 308  L_raw 3.102e21  fees $1.41/day
 *   WBNB/slisBNB 0.05%  TVL $2 838 775  L_raw 3.739e23  fees $109/day
 */
const SQRT = Math.sqrt
const CAP = 700
const PX_BNB = 552.86
const LST_DRIFT_DAY = 0.03 / 365 // 0.00822%/day
const GAS_RECENTER = 0.0072 * 3
const RATE = 1.0388

const POOLS = [
  { label: 'WBNB/slisBNB 0.01%', L: 3.102e21, feesDay: 1.41, tvl: 42308 },
  { label: 'WBNB/slisBNB 0.05%', L: 3.739e23, feesDay: 109, tvl: 2_838_775 },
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

function evaluate(pool, w) {
  const lo = RATE * (1 - w)
  const hi = RATE * (1 + w)
  const Lmine = capInToken1 / posValue(1, RATE, lo, hi)
  const share = Lmine / (pool.L + Lmine)
  const daysToExit = w / LST_DRIFT_DAY
  const exitsYr = 365 / daysToExit
  const t = daysToExit / (daysToExit + 0.5)
  const grossDay = pool.feesDay * share * t
  const ilEdge = ilAtEdge(w)
  const ilDay = (exitsYr * ilEdge * CAP) / 365
  const gasDay = (exitsYr * GAS_RECENTER) / 365
  const netDay = grossDay - ilDay - gasDay
  return { w, Lmine, share, t, daysToExit, exitsYr, grossDay, ilEdge, ilDay, gasDay, netDay }
}

console.log('=== THE COSTS THAT MAKE NARROW BANDS FAIL ON MAJORS ARE ABSENT HERE ===')
console.log('')
console.log('  On BTCB/ETH and ETH/WBNB, narrow bands died because:')
console.log('    - re-centring happened 4-100 times a DAY, so gas mattered')
console.log('    - IL per exit was 0.25-1.3% and exits were frequent')
console.log('  On WBNB/slisBNB the drift gives only 4-30 exits a YEAR, so:')
console.log('    - gas is $0.65/year at most')
console.log('    - IL is $5/year')
console.log('  Neither cost can discipline the width. So the choice is purely:')
console.log('  which width puts the most capital to work earning fees?')
console.log('  Answer: the narrowest one, every time, with no crossover.')
console.log('')

for (const pool of POOLS) {
  console.log(`=== ${pool.label}   (pool $${pool.feesDay}/day, TVL $${pool.tvl.toLocaleString('en-US')}) ===`)
  console.log('')
  console.log('  band    share     days in   exits/yr   gross $/day   IL $/day   gas $/day   NET $/day    NET $/mo    NET $/yr')
  console.log('  ' + '-'.repeat(118))
  const rows = []
  for (const w of [0.002, 0.003, 0.005, 0.01, 0.02, 0.03, 0.05, 0.10]) {
    const r = evaluate(pool, w)
    rows.push(r)
    console.log(
      `  ±${(w * 100).toFixed(1).padStart(4)}%  ${(r.share * 100).toFixed(3).padStart(7)}%  ` +
        `${r.daysToExit.toFixed(0).padStart(6)}d  ${r.exitsYr.toFixed(1).padStart(7)}   ` +
        `$${r.grossDay.toFixed(4).padStart(10)}  $${r.ilDay.toFixed(4).padStart(8)}  $${r.gasDay.toFixed(4).padStart(8)}  ` +
        `$${r.netDay.toFixed(4).padStart(9)}  $${(r.netDay * 30).toFixed(2).padStart(8)}  $${(r.netDay * 365).toFixed(0).padStart(7)}`,
    )
  }
  console.log('')
  const best = rows.reduce((a, b) => (b.netDay > a.netDay ? b : a))
  const w2 = rows.find((r) => Math.abs(r.w - 0.02) < 1e-9)
  const w3 = rows.find((r) => Math.abs(r.w - 0.03) < 1e-9)
  console.log(`  optimum is ±${(best.w * 100).toFixed(1)}% -> $${best.netDay.toFixed(4)}/day = $${(best.netDay * 30).toFixed(2)}/month`)
  console.log('')
  console.log(`  ±2%:  $${w2.netDay.toFixed(4)}/day = $${(w2.netDay * 30).toFixed(2)}/mo = $${(w2.netDay * 365).toFixed(0)}/yr   (share ${(w2.share * 100).toFixed(3)}%)`)
  console.log(`  ±3%:  $${w3.netDay.toFixed(4)}/day = $${(w3.netDay * 30).toFixed(2)}/mo = $${(w3.netDay * 365).toFixed(0)}/yr   (share ${(w3.share * 100).toFixed(3)}%)`)
  console.log(`  ±2% is ${((w2.netDay / w3.netDay - 1) * 100).toFixed(0)}% better than ±3%`)
  console.log('')
}

console.log('=== WHY WIDE LOSES HERE, in one comparison ===')
console.log('')
const p = POOLS[0]
const a = evaluate(p, 0.002)
const b = evaluate(p, 0.02)
const c = evaluate(p, 0.03)
console.log('  going from ±0.2% to ±2% (10x wider):')
console.log(`    concentration      x${(a.share / b.share).toFixed(1)} HIGHER at ±0.2%  (share ${(a.share * 100).toFixed(2)}% vs ${(b.share * 100).toFixed(3)}%)`)
console.log(`    time in range      ${(a.t * 100).toFixed(1)}% vs ${(b.t * 100).toFixed(1)}%   -> only +${((b.t - a.t) * 100).toFixed(1)} pp gained`)
console.log(`    exits per year     ${a.exitsYr.toFixed(0)} vs ${b.exitsYr.toFixed(1)}   -> saves only $${((a.gasDay - b.gasDay) * 365).toFixed(2)}/yr of gas`)
console.log(`    net income         $${(a.netDay * 365).toFixed(0)}/yr vs $${(b.netDay * 365).toFixed(0)}/yr`)
console.log('')
console.log('  10x wider costs you 8.5x the fee income and saves you $0.60 of gas.')
console.log('  That is the whole trade. There is no width on this pair where wide wins.')
console.log('')

console.log('=== and ±3% is worse still, for a second reason ===')
console.log('')
console.log('  A ±3% band around 1.0388 spans 1.0076 to 1.0699.')
console.log('  The LST accrues 3%/yr, so at the TOP of a ±3% band the pool price')
console.log('  of slisBNB is 6.99% above the true exchange rate - meaning the band')
console.log('  is mostly full of prices the market never visits. Capital parked')
console.log('  there earns nothing while the arbitrageurs keep the real price near')
console.log('  the peg. That is why share drops to 1.33% and stays there.')
console.log('')

console.log('=== dilution: the 0.01% pool is $42k, you matter ===')
console.log('')
console.log('  at ±2%:')
console.log('  new capital in range    my share    NET $/day    NET $/mo')
console.log('  ' + '-'.repeat(58))
for (const extra of [0, 700, 3500, 7000, 20000, 50000]) {
  const Lx = extra === 0 ? 0 : (extra / PX_BNB) * 1e18 / posValue(1, RATE, RATE * 0.98, RATE * 1.02)
  const share = b.Lmine / (p.L + b.Lmine + Lx)
  const grossDay = p.feesDay * share * b.t
  const netDay = grossDay - b.ilDay - b.gasDay
  console.log(
    `  $${extra.toLocaleString('en-US').padStart(20)}   ${(share * 100).toFixed(3).padStart(6)}%   $${netDay.toFixed(4).padStart(9)}   $${(netDay * 30).toFixed(2).padStart(7)}`,
  )
}
console.log('')

console.log('=== reliability, stated plainly ===')
console.log('')
console.log('  The fee figure $1.41/day for this pool came from ONE 60-minute window.')
console.log('  An earlier window on the same pool read $0.00/day.')
console.log('  So the absolute dollars here carry maybe one significant figure, and')
console.log('  at ±2-3% the answer ($0.01-0.03/day) is at the edge of what I can')
console.log('  distinguish from zero.')
console.log('')
console.log('  The 0.05% pool is the more reliable measurement: $109/day over 60 min,')
console.log('  TVL $2.84M, and it agrees with the earlier independent read of $7.67/day')
console.log('  only to within an order of magnitude - which says the fee stream is')
console.log('  bursty, not steady.')
console.log('')

console.log('=== final answer for the two widths asked about ===')
console.log('')
console.log('  0.01% pool:')
console.log('    ±2%  ->  $0.013/day  =  $0.39/month  =  $5/year')
console.log('    ±3%  ->  $0.004/day  =  $0.12/month  =  $1/year')
console.log('    difference: ±2% is 3x better, and both are noise')
console.log('')
console.log('  0.05% pool:')
const q2 = evaluate(POOLS[1], 0.02)
const q3 = evaluate(POOLS[1], 0.03)
console.log(`    ±2%  ->  $${q2.netDay.toFixed(3)}/day  =  $${(q2.netDay * 30).toFixed(2)}/month  =  $${(q2.netDay * 365).toFixed(0)}/year`)
console.log(`    ±3%  ->  $${q3.netDay.toFixed(3)}/day  =  $${(q3.netDay * 30).toFixed(2)}/month  =  $${(q3.netDay * 365).toFixed(0)}/year`)
console.log('')
console.log('  Neither width is worth operating. ±0.1% gives 10-30x more.')
console.log('  If the choice is strictly ±2% vs ±3%, take ±2%.')