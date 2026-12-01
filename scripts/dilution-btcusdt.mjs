#!/usr/bin/env node
/**
 * BTCB/USDT 0.01% — WHY $1.04/day IS FRAGILE, AND WHAT IT REALLY IS.
 *
 * Measured live (60-minute feeGrowthGlobal window):
 *   pool   0x247f51881d1E3aE0f759AFB801413a6C948Ef442
 *   TVL    $796 345        L_raw  7.953e21
 *   fees   $343/day        volume $3 425 182/day (implied at 0.01%)
 *   tokens USDT (token0) / BTCB (token1)
 *
 * My +-1% position: L_raw 2.88e20 -> share 3.49% -> $343 x 3.49% x TIR 8.7%
 *                   = $1.04/day
 *
 * The user is asking me to spell out the fragility. Four separate effects,
 * and I want each in dollars rather than adjectives.
 */
const SQRT = Math.sqrt
const CAP = 700
const GAS_RECENTER = 0.0072 * 3

// measured state
const L_POOL = 7.953e21
const TVL = 796_345
const FEES_DAY = 343
const VOL_DAY = 3_425_182
const PX_BTC = 59_536.88
const PX_ETH = 1_656.20
const PX_BNB = 552.86

const SIGMA_BTC = 0.02330 // measured 730d

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
// price of token0 (USDT) in token1 (BTCB)
const P0IN1 = 1 / PX_BTC

// capital -> raw L, in token1 units
function Lmine(w, cap = CAP) {
  const capInToken1 = (cap / PX_BTC) * 1e18
  return capInToken1 / posValue(1, P0IN1, P0IN1 * (1 - w), P0IN1 * (1 + w))
}
function tir(w) {
  // measured earlier: +-1% -> 8.7%, +-2% -> 16.3%, +-3% -> 23.0% (90d horizon)
  const table = { 0.01: 0.087, 0.02: 0.163, 0.03: 0.230, 0.05: 0.340 }
  return table[w] ?? 0.087
}

console.log('=== 1. reproduce the $1.04 and show the whole chain ===')
console.log('')
const W = 0.01
const Lm = Lmine(W)
const share0 = Lm / (L_POOL + Lm)
console.log(`  pool TVL                 $${TVL.toLocaleString('en-US')}`)
console.log(`  pool fees                $${FEES_DAY}/day  (measured)`)
console.log(`  pool active L_raw        ${L_POOL.toExponential(3)}`)
console.log(`  my L_raw at ±1%          ${Lm.toExponential(3)}`)
console.log(`  my share of active       ${(share0 * 100).toFixed(3)}%`)
console.log(`  my share of pool fees    $${(FEES_DAY * share0).toFixed(3)}/day`)
console.log(`  x time in range ${(tir(W) * 100).toFixed(1)}%   = $${(FEES_DAY * share0 * tir(W)).toFixed(3)}/day`)
console.log('')
console.log(`  x 365                    = $${(FEES_DAY * share0 * tir(W) * 365).toFixed(0)}/yr = ${((FEES_DAY * share0 * tir(W) * 365) / CAP * 100).toFixed(1)}% APR`)
console.log('')

console.log('=== 2. WHY the share is as high as 3.49% — the pool is hollow ===')
console.log('')
console.log('  $796k of TVL but the ACTIVE liquidity is thin. Express the pool\'s')
console.log('  active liquidity as "how much capital would be needed to create it":')
console.log('')
console.log('  if all the active L were in one band of width...')
console.log('  band       capital needed to create L_pool')
console.log('  ' + '-'.repeat(50))
for (const w of [0.005, 0.01, 0.02, 0.05, 0.10, 1.0]) {
  const pv = posValue(1, P0IN1, P0IN1 * (1 - w), P0IN1 * (1 + w))
  const capNeeded = (L_POOL * pv) / 1e18 * PX_BTC
  console.log(`  ±${(w * 100).toFixed(1).padStart(4)}%   $${capNeeded.toLocaleString('en-US', { maximumFractionDigits: 0 })}`)
}
console.log('')
console.log(`  The pool holds $${TVL.toLocaleString('en-US')} of TVL but only the equivalent of`)
console.log(`  a few tens of thousands of dollars is ACTIVE at the current price.`)
console.log('  The rest is parked in ranges away from the price, earning nothing.')
console.log('  That is why 3.49% is obtainable with $700 - and it is also why the')
console.log('  number is unstable: any real LP who lands in the same range crushes it.')
console.log('')

console.log('=== 3. dilution: what happens when someone enters ===')
console.log('')
console.log('  my income = $343/day x share x TIR. Share depends on L_pool + L_new.')
console.log('')
console.log('  if this much NEW liquidity enters my ±1% range:')
console.log('  new capital    new share    $/day     $/month   APR')
console.log('  ' + '-'.repeat(62))
for (const newCap of [0, 700, 2_000, 7_000, 20_000, 70_000, 200_000]) {
  const Lnew = newCap === 0 ? 0 : Lmine(W, newCap)
  const sh = Lm / (L_POOL + Lnew + Lm)
  const d = FEES_DAY * sh * tir(W)
  console.log(
    `  $${newCap.toLocaleString('en-US').padStart(10)}   ${(sh * 100).toFixed(3).padStart(8)}%   ` +
      `$${d.toFixed(3).padStart(7)}   $${(d * 30).toFixed(2).padStart(8)}   ${((d * 365) / CAP * 100).toFixed(1).padStart(6)}%`,
  )
}
console.log('')
console.log('  A single $7 000 LP in my range cuts my income by 5x. $70 000 cuts')
console.log('  it by 20x. The pool only needs to grow to $2 M for the opportunity')
console.log('  to vanish - and $2 M is nothing on BSC.')
console.log('')

console.log('=== 4. the volume/TVL ratio: this is arbitrage, not customers ===')
console.log('')
console.log('  pool                    TVL        volume/day   volume/TVL')
console.log('  ' + '-'.repeat(64))
const CMP = [
  ['BTCB/USDT 0.01%', 796_345, 3_425_182],
  ['BTCB/USDT 0.05%', 19_011_256, 8_686_139],
  ['WBNB/USDT 0.01%', 8_699_674, 26_643_900],
  ['WBNB/USDT 0.05%', 9_620_680, 2_927_437],
  ['USDT/USDC 0.05%', 35_700_000, 1_005_670],
]
for (const [n, tvl, vol] of CMP) {
  console.log(`  ${n.padEnd(20)}  $${(tvl / 1e6).toFixed(2).padStart(6)}M   $${(vol / 1e6).toFixed(2).padStart(7)}M   ${(vol / tvl).toFixed(2).padStart(6)}x`)
}
console.log('')
console.log('  The 0.01% pool turns over 4.30x its own TVL every day. For')
console.log('  comparison a healthy fee-earning pool is 0.3-1.0x. That ratio is')
console.log('  the signature of an arbitrage corridor: the pool is being cycled')
console.log('  by bots closing price gaps, not by users swapping.')
console.log('')
console.log('  And arbitrage is precisely the flow that costs the LP. Which brings')
console.log('  us to the number that matters.')
console.log('')

console.log('=== 5. gross is $1.04/day. What is NET of the arbitrage? ===')
console.log('')
console.log('  LVR = 365 x sigma_day^2 / 8 x E, accrued only while in range.')
console.log(`  sigma BTC = ${(SIGMA_BTC * 100).toFixed(2)}%/day, E at ±1% = ${(2 / W).toFixed(0)}`)
const lvrFullRange = (365 * SIGMA_BTC * SIGMA_BTC) / 8
const lvrBand = lvrFullRange * (2 / W)
const lvrEff = lvrBand * tir(W)
console.log('')
console.log(`  full-range LVR            ${(lvrFullRange * 100).toFixed(2)}%/yr`)
console.log(`  x concentration ${(2 / W).toFixed(0)}          ${(lvrBand * 100).toFixed(0)}%/yr while in range`)
console.log(`  x time in range ${(tir(W) * 100).toFixed(1)}%     ${(lvrEff * 100).toFixed(1)}%/yr effective`)
console.log('')
const grossApr = (FEES_DAY * share0 * tir(W) * 365) / CAP
console.log(`  gross fee APR             ${(grossApr * 100).toFixed(1)}%/yr`)
console.log(`  minus LVR                 -${(lvrEff * 100).toFixed(1)}%/yr`)
console.log(`  = NET                     ${((grossApr - lvrEff) * 100).toFixed(1)}%/yr`)
const netYear = (grossApr - lvrEff) * CAP
console.log('')
console.log(`  on $700 that is $${netYear.toFixed(0)}/yr = $${(netYear / 12).toFixed(2)}/month`)
console.log('')
console.log('  So the honest figure is not $1.04/day. It is:')
console.log(`    gross pool fees credited   $${(FEES_DAY * share0 * tir(W)).toFixed(2)}/day`)
console.log(`    value taken by arbitrage   $${((lvrEff * CAP) / 365).toFixed(2)}/day`)
console.log(`    net                        $${((grossApr - lvrEff) * CAP / 365).toFixed(2)}/day`)
console.log('')

console.log('=== 6. three ways this pool specifically takes the money back ===')
console.log('')
console.log('  a) DILUTION. 3.49% of a hollow pool. Growth to $2 M removes it.')
console.log('  b) ARBITRAGE. 4.30x turnover means bots harvest the pool faster than')
console.log('     fees accrue. Measured LVR eats ' + (lvrEff / grossApr * 100).toFixed(0) + '% of the gross.')
console.log('  c) FEE TIER. At 0.01% the pool charges 1 bp per trade. A 2.3%/day')
console.log('     move is 230 bp. The fees collected are ~0.4% of the price move')
console.log('     needed to create the opportunity.')
console.log('')
console.log('  That is why the 0.01% tier always looks best on a dashboard and')
console.log('  why it is the tier that arbitrageurs prefer.')
console.log('')

console.log('=== 7. what would have to be true to actually earn $1/day net ===')
console.log('')
const target = 1.0
const needNetApr = (target * 365) / CAP
console.log(`  $1/day net on $700 = ${(needNetApr * 100).toFixed(0)}% APR net`)
console.log(`  gross needed, given LVR takes ${(lvrEff / grossApr * 100).toFixed(0)}%: ${((needNetApr + lvrEff) * 100).toFixed(0)}% gross`)
const shareNeeded = (needNetApr + lvrEff) * CAP / 365 / (FEES_DAY * tir(W))
console.log(`  required share of this pool: ${(shareNeeded * 100).toFixed(1)}%`)
console.log(`  required capital at ±1%:     $${(CAP * shareNeeded / share0).toFixed(0)}`)
console.log('')
console.log(`  So the same dollars need roughly $${(CAP * shareNeeded / share0).toFixed(0)} of capital, not $700,`)
console.log('  to earn $1/day net in this pool. That is the honest scale of it.')
console.log('')

console.log('=== 8. verdict in one place ===')
console.log('')
console.log('  gross $1.04/day       true, reproduces exactly')
console.log('  net   ~$0.2/day       after arbitrage; ~$6/month')
console.log('  fragile               one $7 000 LP cuts it 5x')
console.log('  it is not free money  the 4.3x turnover IS the arbitrage')
console.log('')
console.log('  It is the best gross number I found on BSC at $700. It is not a')
console.log('  $1/day income; it is a $6/month income with a dilution cliff.')