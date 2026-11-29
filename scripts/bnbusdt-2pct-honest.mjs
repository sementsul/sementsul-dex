#!/usr/bin/env node
// BNB/USDT +/-2% band, honest simulation.
//
// Measured inputs:
//   Pancake WBNB/USDT 0.05%: 24h volume ~$13.4M (log-scanned, 72.5% coverage scaled)
//   pool TVL $4.25M -> pool-level fee APR 57.7%
//   active depth $2.12M per 1%  ->  L_pool = 4.26e8
//   sigma_day = 4.311%
//
// Key modelling rule I got wrong on the first pass and fix here: a position's
// own value must be tracked explicitly. "fees - costs" is not the result; the
// result is (position value + fees - costs) versus HODL.

const SIGMA_DAY = 0.04311
const VOL_24H = 13_428_787
const FEE_RATE = 0.0005
const POOL_DEPTH_1PCT = 2_122_824
const GAS = 0.0083
const CAP = 700

// Value of a v3 position in QUOTE (USDT) units, price P = quote per base.
// token0 = base, token1 = quote, so P = USDT per BNB.
// amount0 (base)  = L*(1/sqrt(P) - 1/sqrt(hi))   -> all base at P <= lo
// amount1 (quote) = L*(sqrt(P) - sqrt(lo))       -> all quote at P >= hi
const valueAt = (L, lo, hi, P) => {
  const sqA = Math.sqrt(lo), sqB = Math.sqrt(hi)
  if (P <= lo) return L * (1 / sqA - 1 / sqB) * P // all base
  if (P >= hi) return L * (sqB - sqA)              // all quote
  return L * (2 * Math.sqrt(P) - sqA - P / sqB)
}
const liqFor = (lo, hi, P, V) => V / (2 * Math.sqrt(P) - Math.sqrt(lo) - P / Math.sqrt(hi))
const depthOf = (L, P) => L * (Math.sqrt(1.01) - 1) * Math.sqrt(P)

function gauss() {
  const u = Math.random() + 1e-12
  const v = Math.random() + 1e-12
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

function run({ width, active, days = 365, runs = 3000 }) {
  let sFinal = 0, sFees = 0, sCost = 0, sRebal = 0, sInRange = 0, sHodl = 0
  // step in small increments so a 2% band is crossed gradually, not in one jump
  const stepsPerDay = 96 // every 15 minutes
  const dt = 1 / stepsPerDay
  const sd = SIGMA_DAY * Math.sqrt(dt)

  for (let r = 0; r < runs; r++) {
    let P = 1
    let lo = 1 - width, hi = 1 + width
    let L = liqFor(lo, hi, P, CAP)
    let fees = 0, cost = 0, rebal = 0, inR = 0, n = 0

    for (let d = 0; d < days * stepsPerDay; d++) {
      P *= Math.exp(sd * gauss() - 0.5 * sd ** 2)
      n++
      const inRange = P >= lo && P <= hi
      if (inRange) {
        inR++
        // fees this step: our share of depth x total fees for dt of a day
        const share = depthOf(L, P) / (POOL_DEPTH_1PCT * Math.sqrt(P))
        fees += VOL_24H * FEE_RATE * share * dt
      }
      if (active && !inRange) {
        const v = valueAt(L, lo, hi, P)
        // re-centre at current price, paying the swap fee on half the position
        cost += v * 0.5 * FEE_RATE + GAS
        rebal++
        lo = P * (1 - width); hi = P * (1 + width)
        L = liqFor(lo, hi, P, v)
      }
    }
    const posVal = valueAt(L, lo, hi, P)
    // HODL: half USD, half token bought at P=1
    const hodlVal = CAP * 0.5 * (1 + P)
    sFinal += posVal + fees - cost
    sFees += fees
    sCost += cost
    sRebal += rebal
    sInRange += inR / n
    sHodl += hodlVal
  }
  return {
    final: sFinal / runs, fees: sFees / runs, cost: sCost / runs,
    rebal: sRebal / runs, inRange: (sInRange / runs) * 100, hodl: sHodl / runs,
  }
}

console.log('=== BNB/USDT, $700, +/-2% band, 1 year, 3000 paths ===')
console.log('')
console.log(`  volume/day $${VOL_24H.toLocaleString()}   fee 0.05%   depth $${POOL_DEPTH_1PCT.toLocaleString()}/1%`)
console.log(`  sigma_day ${(SIGMA_DAY * 100).toFixed(3)}%   LVR ${(((SIGMA_DAY ** 2 * 365) / 8) * 100).toFixed(2)}%/yr`)
console.log('')
console.log('  strategy   in-range  rebal/yr   fees     cost     position   TOTAL    vs HODL   $/month')
console.log('  ---------------------------------------------------------------------------------------------')

for (const w of [0.02, 0.05, 0.10]) {
  for (const [label, active] of [['passive', false], ['ACTIVE ', true]]) {
    const r = run({ width: w, active })
    const perMo = (r.final - CAP) / 12
    console.log(
      `  ${label} +-${String((w * 100).toFixed(0)).padStart(2)}%  ${r.inRange.toFixed(0).padStart(6)}%  ${r.rebal.toFixed(0).padStart(7)}  $${r.fees.toFixed(0).padStart(5)}  $${r.cost.toFixed(0).padStart(5)}  $${(r.final - r.fees + r.cost).toFixed(0).padStart(7)}  $${r.final.toFixed(0).padStart(6)}  ${(r.final - r.hodl >= 0 ? '+' : '')}$${(r.final - r.hodl).toFixed(0).padStart(6)}  ${perMo >= 0 ? '+' : ''}$${perMo.toFixed(2)}`,
    )
  }
}
console.log('')
console.log('  "vs HODL" is the only number that matters economically: it is what')
console.log('  providing liquidity added over simply holding half BNB and half USDT.')
console.log('')

console.log('=== costs of the 2% band in isolation ===')
console.log('')
const tau = (0.02 / SIGMA_DAY) ** 2
console.log(`  time to exit +/-2% : ${(tau * 24).toFixed(1)} hours`)
console.log(`  exchange-rate cost of re-centring (swap fee on half the position):`)
const rebalPerYear = 365 / tau
console.log(`    ${rebalPerYear.toFixed(0)} x 0.5 x 0.05% = ${(rebalPerYear * 0.5 * 0.0005 * 100).toFixed(0)}% of capital per year`)
console.log(`    on $${CAP}: $${((CAP * rebalPerYear * 0.5 * 0.0005)).toFixed(0)}/year in pool fees alone`)
console.log('')
console.log(`  That is the pool charging you for the privilege of re-entering it`)
console.log(`  ${rebalPerYear.toFixed(0)} times a year.`)