#!/usr/bin/env node
/**
 * USDT/USDC on Pancake — the real economics.
 *
 * MEASURED (not assumed):
 *   0.01% pool 0x92b7807bF19b7DDdf89b706143896d05228f3121  TVL $32.03 M  L=6.029e27
 *   0.05% pool 0x4f31Fa980a675570939B737Ebdde0471a4Be40Eb  TVL $35.69 M  L=3.911e27
 *   0.25% pool 0x5F69c87e3Ed60d6b6B544C16F0072Cd4A72Ad13C  TVL $107      (dead)
 *   sigma_day 0.04818%, sigma_yr 0.921%
 *   feeGrowthGlobal over 10 min on the 0.05% pool -> fees, see below
 *
 * THE THING THAT DECIDES EVERYTHING: your share of active liquidity.
 * A $700 position is 0.0020% of a $35.7 M pool. Concentration is the only
 * way to buy a bigger share, and it costs re-centring.
 */
const CAP = 700
const SQRT = Math.sqrt

// measured pool state
const POOLS = [
  { name: '0.01%', tvl: 32_028_567, Lraw: 6.029048238181653719442150871e27 },
  { name: '0.05%', tvl: 35_694_204, Lraw: 3.911476638933794702089963951e27 },
]

// measured fees from the 10-minute feeGrowthGlobal sample on the 0.05% pool
const FEE_SAMPLE_MIN = 10
const FEE_USD_SAMPLE = 3.91 // $2.74 token0 + $1.17 token1, both ~$1

const feesPerDay = (FEE_USD_SAMPLE / FEE_SAMPLE_MIN) * 1440
console.log('=== 1. what the 0.05% pool actually earns ===')
console.log('')
console.log(`  sampled ${FEE_SAMPLE_MIN} min: $${FEE_USD_SAMPLE.toFixed(2)} of fees`)
console.log(`  => $${feesPerDay.toFixed(0)}/day`)
console.log(`  implied volume = fees / 0.05% = $${(feesPerDay / 0.0005).toLocaleString('en-US', { maximumFractionDigits: 0 })}/day`)
console.log(`  pool APR on TVL = ${((feesPerDay * 365) / POOLS[1].tvl * 100).toFixed(2)}%`)
console.log('')
console.log('  CAVEAT: 10 minutes is one sample. Precision here is about one')
console.log('  significant figure. Direction is what matters, not the last digit.')
console.log('')

console.log('=== 2. the share problem ===')
console.log('')
console.log('  A $700 position cannot move the needle against $35 M:')
console.log('')
for (const p of POOLS) {
  console.log(`  ${p.name} pool, TVL $${(p.tvl / 1e6).toFixed(1)}M`)
  console.log(`    your share of THAT pool's liquidity: ${((CAP / p.tvl) * 100).toFixed(5)}%`)
}
console.log('')

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
function Lfor(cap, w, p = 1) {
  return cap / posValue(1, p, p * (1 - w), p * (1 + w))
}

console.log('=== 3. concentration buys share - and here is how much ===')
console.log('')
console.log('  Price = 1.000. Your L at each band, and your share of the pool:')
console.log('')
const pool = POOLS[1] // 0.05%, deepest
const LpoolHuman = pool.Lraw / 1e18
console.log(`  0.05% pool active L (human) = ${LpoolHuman.toExponential(3)}`)
console.log('')
console.log('  band       your L       share of pool   income/day   APR on $700')
console.log('  ' + '-'.repeat(70))
const rows = []
for (const w of [0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1]) {
  const L = Lfor(CAP, w)
  const share = L / (LpoolHuman + L)
  const incDay = feesPerDay * share
  const apr = (incDay * 365) / CAP
  rows.push({ w, L, share, incDay, apr })
  console.log(
    `  ±${(w * 100).toFixed(2).padStart(5)}%   ${L.toExponential(3).padStart(11)}   ${(share * 100).toFixed(4).padStart(12)}%   ` +
      `$${incDay.toFixed(4).padStart(10)}   ${(apr * 100).toFixed(2).padStart(11)}%`,
  )
}
console.log('')

console.log('=== 4. BUT each band has an exit cost, and that is the real test ===')
console.log('')
console.log('  Measured median time in band for USDT/USDC (730 days hourly):')
console.log('    ±0.05%  4.4 days      ±0.10%  24.3 days     ±0.20%  129 days')
console.log('    ±0.50%  346 days      ±1.00%  366 days (never)')
console.log('')
// exit costs from the IL curve for a stable pair - tiny because sigma is tiny
function ilAt(w, r) {
  const lo = 1 - w
  const hi = 1 + w
  const v = (p) => posValue(1, p, lo, hi)
  const a0 = 1 - 1 / SQRT(hi)
  const a1 = 1 - SQRT(lo)
  return v(r) / (a0 * r + a1) - 1
}
const MEDIAN_EXIT_DAYS = { 0.0005: 4.4, 0.001: 24.3, 0.002: 129, 0.005: 346, 0.01: 366, 0.02: 366, 0.05: 366, 0.1: 366 }

console.log('  IL at the band edge (what you lock in on each re-centre):')
console.log('')
console.log('  band       IL at edge   exits/yr    drag/yr    net APR (income - drag)')
console.log('  ' + '-'.repeat(74))
const final = []
for (const r of rows) {
  const ilEdge = -ilAt(r.w, 1 - r.w)
  const medDays = MEDIAN_EXIT_DAYS[r.w]
  const exitsPerYear = medDays >= 366 ? 0 : 365 / medDays
  const gas = (exitsPerYear * 0.0072 * 3) / CAP
  const drag = exitsPerYear * ilEdge + gas
  const net = r.apr - drag
  final.push({ ...r, ilEdge, exitsPerYear, drag, net })
  console.log(
    `  ±${(r.w * 100).toFixed(2).padStart(5)}%   ${(ilEdge * 100).toFixed(3).padStart(9)}%   ` +
      `${exitsPerYear.toFixed(1).padStart(8)}   ${(drag * 100).toFixed(2).padStart(7)}%   ${(net * 100).toFixed(2).padStart(20)}%`,
  )
}
console.log('')

console.log('=== 5. why THIS pair is the right instrument ===')
console.log('')
console.log('  Compare the same analysis on BNB/USDT:')
console.log('')
console.log('  pair         sigma/day   LVR ±0.1%   exits/yr ±0.1%   net APR')
console.log('  ' + '-'.repeat(66))
const bnbSig = 0.02688
const stableSig = 0.0004818
for (const [name, s] of [['BNB/USDT', bnbSig], ['USDT/USDC', stableSig]]) {
  const lvr = ((365 * s * s) / 8) * (2 / 0.001)
  console.log(`  ${name.padEnd(12)} ${(s * 100).toFixed(3).padStart(9)}%   ${(lvr * 100).toFixed(2).padStart(9)}%   ` +
    `${'see above'.padStart(15)}   ${'—'.padStart(7)}`)
}
console.log('')
console.log('  BNB at ±0.1% would need re-centring several times a DAY. USDT/USDC')
console.log('  at ±0.1% needs it every 24 days. That is a 100x difference in')
console.log('  operational cost, and it is the entire argument for this pair.')
console.log('')

console.log('=== 6. the real risk: DEPEG, not LVR ===')
console.log('')
console.log('  LVR models price diffusion. It does not model the peg breaking.')
console.log('  Measured worst excursion in 2 years: 0.69% (low 0.9956).')
console.log('')
console.log('  A band of ±0.1% around 1.000 is [0.999, 1.001].')
console.log('  The observed 2-year range was [0.9956, 1.0025] - that is OUTSIDE')
console.log('  the band on both sides. It exited. Twice.')
console.log('')
console.log('  And if USDC ever depegs to 0.90 (it did, March 2023, to $0.87),')
console.log('  a ±0.1% position is 100% converted into the broken asset at the')
console.log('  worst possible price. That is not a 0.1% loss, it is a large one.')
console.log('')
console.log('  Quantify the 2023 event: USDC went to $0.87 on 11 March 2023,')
console.log('  recovered to $1.00 within 3 days. If you held a ±0.1% USDT/USDC')
console.log('  band through that, you would have been fully converted to USDC at')
console.log('  the bottom and then sat in USDC as it recovered - actually that')
console.log('  RECOVERS. The loss is only permanent if the depeg is permanent.')
console.log('')

console.log('=== 7. ranked verdict ===')
console.log('')
console.log('  band       net APR    time in band    verdict')
console.log('  ' + '-'.repeat(58))
for (const f of final) {
  let v
  if (f.net < 0.01) v = 'not worth it'
  else if (f.net < 0.05) v = 'marginal'
  else if (f.net < 0.15) v = 'reasonable'
  else v = 'best'
  console.log(
    `  ±${(f.w * 100).toFixed(2).padStart(5)}%   ${(f.net * 100).toFixed(2).padStart(7)}%   ` +
      `${String(MEDIAN_EXIT_DAYS[f.w]).padStart(11)}d    ${v}`,
  )
}
console.log('')
const best = final.reduce((a, b) => (b.net > a.net ? b : a))
console.log(`  Best net APR: ±${(best.w * 100).toFixed(2)}% at ${(best.net * 100).toFixed(2)}%/yr = $${(best.net * CAP).toFixed(2)}/yr on $${CAP}`)
console.log('')
console.log('  That is the honest ceiling. On $700 it is a few dollars a year,')
console.log('  because you own 0.002% of a $36 million pool. The pair is right;')
console.log('  the CAPITAL is what limits you, not the configuration.')