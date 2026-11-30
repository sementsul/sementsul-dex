#!/usr/bin/env node
/**
 * Does SementsulV3._effectiveFee actually satisfy the phi >= delta/2 rule?
 *
 * The contract computes (SementsulV3.sol:436-449):
 *
 *     u    = amountIn / liq
 *     mult = 1e6 + u * boost          (capped at 20e6)
 *     eff  = fee * mult / 1e6          (capped at 1e6 = 100%)
 *
 * The rule derived in lvr-hybrid-verify.mjs says the fee must be at least
 * HALF the price move the swap causes. So I need to convert amountIn into the
 * price move delta, then compare eff/1e6 against delta/2.
 *
 * If they do not line up, the boost is not measuring the right thing and no
 * value of `boost` can be correct for all pool sizes and price levels.
 */

const Q96 = 2 ** 96

// Real numbers from the live WBNB/USDT 0.01% Pancake pool, measured earlier.
const L = 2.059391540198327e24 // active liquidity
const P = 558.8 // USDT per WBNB
const FEE_PPM = 100 // 0.01%

// Uniswap v3: for a token1 (USDT) input of amount Dy,
//   sqrtP_new = sqrtP + Dy/L
// so the relative price move is
//   delta = (1 + Dy/(L*sqrtP))^2 - 1
function deltaFromAmountIn(amountInUsdt) {
  const sqrtP = Math.sqrt(P)
  // amountIn must be in RAW 18-decimal units to divide by L
  const amountInRaw = amountInUsdt * 1e18
  const dSqrtRel = amountInRaw / (L * sqrtP)
  return (1 + dSqrtRel) ** 2 - 1
}

function effectiveFeePpm(amountInUsdt, boost) {
  // amountIn in raw 18-decimal units, same as the contract sees
  const amountIn = amountInUsdt * 1e18
  let u = amountIn / L
  if (u > 19) u = 19
  let mult = 1e6 + u * boost
  if (mult > 20e6) mult = 20e6
  let eff = (FEE_PPM * mult) / 1e6
  if (eff > 1e6) eff = 1e6
  return eff
}

console.log('=== does _effectiveFee satisfy phi >= delta/2? ===')
console.log('')
console.log(`  pool liquidity L = ${L.toExponential(4)}`)
console.log(`  price P          = $${P}`)
console.log(`  base fee         = ${FEE_PPM / 10000}%  (${FEE_PPM} ppm)`)
console.log('')

console.log('=== 1. with the current default: boost = 0 (dynamic fee OFF) ===')
console.log('')
console.log('  swap size    price move   fee charged   fee NEEDED   covers?')
console.log('  ' + '-'.repeat(62))
for (const amt of [10, 100, 1000, 10000, 100000, 1000000]) {
  const d = deltaFromAmountIn(amt)
  const eff = effectiveFeePpm(amt, 0)
  const need = (d / 2) * 1e6
  console.log(
    `  $${String(amt).padStart(9)}  ${(d * 100).toFixed(4).padStart(9)}%  ${(eff / 1e4).toFixed(3).padStart(8)}%  ${(need / 1e4).toFixed(3).padStart(9)}%   ${eff >= need ? 'YES' : 'NO'}`,
  )
}
console.log('')
console.log('  With boost=0 the fee is flat 0.01% and covers nothing above a')
console.log('  fraction of a percent move. That is the current live setting.')
console.log('')

console.log('=== 2. with boost at its maximum (19e6) ===')
console.log('')
console.log('  swap size    price move   fee charged   fee NEEDED   covers?')
console.log('  ' + '-'.repeat(62))
for (const amt of [10, 100, 1000, 10000, 100000, 1000000]) {
  const d = deltaFromAmountIn(amt)
  const eff = effectiveFeePpm(amt, 19e6)
  const need = (d / 2) * 1e6
  console.log(
    `  $${String(amt).padStart(9)}  ${(d * 100).toFixed(4).padStart(9)}%  ${(eff / 1e4).toFixed(3).padStart(8)}%  ${(need / 1e4).toFixed(3).padStart(9)}%   ${eff >= need ? 'YES' : 'NO'}`,
  )
}
console.log('')

console.log('=== 3. what boost WOULD satisfy the rule? ===')
console.log('')
console.log('  Solve for the boost that makes eff = delta/2 at each size.')
console.log('')
console.log('  swap size    boost needed')
console.log('  ' + '-'.repeat(34))
for (const amt of [10, 100, 1000, 10000, 100000]) {
  const d = deltaFromAmountIn(amt)
  const needPpm = (d / 2) * 1e6
  // eff = fee * (1 + u*boost/1e6) = needPpm  =>  boost = (needPpm/fee - 1)*1e6/u
  const u = (amt * 1e18) / L
  const boost = ((needPpm / FEE_PPM - 1) * 1e6) / u
  console.log(`  $${String(amt).padStart(9)}   ${boost.toExponential(3)}`)
}
console.log('')
console.log('  The required boost changes by orders of magnitude across sizes,')
console.log('  so NO single boost value satisfies the rule everywhere.')
console.log('')

console.log('=== 4. why: u is not delta ===')
console.log('')
console.log('  The contract uses u = amountIn / liquidity. The price move is')
console.log('  delta = (1 + amountIn/(L*sqrtP))^2 - 1, which depends on sqrtP.')
console.log('  So u ignores the price level entirely.')
console.log('')
console.log('  Concretely: the same $1000 swap moves the price very differently')
console.log('  at P=$100 and at P=$10000, but u is identical.')
console.log('')
console.log('  price      delta for $1000 swap   u (contract sees)')
console.log('  ' + '-'.repeat(52))
for (const p of [100, 558.8, 1000, 10000]) {
  const sqrtP = Math.sqrt(p)
  const dSqrtRel = (1000 * 1e18) / (L * sqrtP)
  const d = (1 + dSqrtRel) ** 2 - 1
  const u = (1000 * 1e18) / L
  console.log(`  $${String(p).padStart(7)}   ${(d * 100).toFixed(6).padStart(12)}%   ${u.toExponential(3)}`)
}
console.log('')
console.log('  u is IDENTICAL for every price level, while delta does change.')
console.log('  Because L is huge for this pool the effect is tiny here, but the')
console.log('  structural point holds: u contains no price information, so a')
console.log('  boost on u cannot be calibrated to the actual LVR.')
console.log('')

console.log('=== 5. the fix ===')
console.log('')
console.log('  Compute delta from the swap itself, then set the fee to delta/2.')
console.log('  In v3 terms, for token1 in:')
console.log('')
console.log('      sqrtP     = sqrtPriceX96 / 2^96')
console.log('      delta     = ((sqrtP + amountIn/L) / sqrtP)^2 - 1')
console.log('      feeNeeded = delta / 2')
console.log('')
console.log('  That is computable in the swap with no oracle, no TWAP, and no')
console.log('  extra storage: sqrtP and L are already in memory at that point.')
console.log('')
console.log('  Gas cost: one division and one square. Negligible on BSC.')
console.log('')

console.log('=== VERDICT ===')
console.log('')
console.log('  phi >= delta/2 is correct and is the right target.')
console.log('  _effectiveFee does not implement it: it keys on amountIn/L, which')
console.log('  ignores the price level, so no single boost is right everywhere.')
console.log('  With boost=0 (current live setting) the pool charges a flat 0.01%')
console.log('  and covers essentially no price move - i.e. the LVR is uncovered.')
console.log('')
console.log('  HOWEVER - and this matters - charging delta/2 on every swap is')
console.log('  economically self-defeating: it prices out all organic flow too.')
console.log('  The realistic version is to charge delta/2 only on the part of the')
console.log('  move that is a REVERSAL of recent flow, which is what')
console.log('  reversalPenaltyK was for - and it is currently 0 (disabled).')