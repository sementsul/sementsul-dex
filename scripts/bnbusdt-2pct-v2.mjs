#!/usr/bin/env node
// BNB/USDT, +/-2% band, honest simulation.
//
// Measured inputs:
//   Pancake WBNB/USDT 0.05%: 24h volume ~$13.43M (log scan, 72.5% coverage scaled)
//   active depth $2.12M per 1%  -> that is the pool's real liquidity
//   sigma_day 4.311%
//
// THE MODELLING RULE that my earlier versions got wrong twice:
// keep the position in RELATIVE coordinates. After a re-centre the band is
// always [1-w, 1+w] and the current price is always 1. Mixing absolute price
// into the liquidity formula silently collapses L to zero.

const SIGMA_DAY = 0.04311
const VOL_24H = 13_428_787
const FEE = 0.0005
const DEPTH_1PCT = 2_122_824
const GAS = 0.0083
const CAP = 700

const gauss = () => {
  const u = Math.random() + 1e-12, v = Math.random() + 1e-12
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

// value in quote units, price relative to the band centre, centre = 1
function valueRel(L, w, x) {
  const a = Math.sqrt(1 - w), b = Math.sqrt(1 + w)
  if (x <= 1 - w) return L * (1 / a - 1 / b) * x
  if (x >= 1 + w) return L * (b - a)
  return L * (2 * Math.sqrt(x) - a - x / b)
}
// liquidity so that the position is worth exactly V when x === 1
function liqForRel(w, V) {
  const a = Math.sqrt(1 - w), b = Math.sqrt(1 + w)
  return V / (2 - a - 1 / b)
}

function run({ w, active, days = 365, runs = 3000, stepsPerDay = 96 }) {
  const dt = 1 / stepsPerDay
  const sd = SIGMA_DAY * Math.sqrt(dt)
  let sFinal = 0, sFees = 0, sCost = 0, sRebal = 0, sInRange = 0, sHodl = 0

  for (let r = 0; r < runs; r++) {
    let x = 1            // relative price, centre = 1
    let L = liqForRel(w, CAP)
    let fees = 0, cost = 0, rebal = 0, inR = 0, n = 0
    let hodlBase = CAP * 0.5 // half the capital bought base at x=1
    let hodlQuote = CAP * 0.5

    for (let s = 0; s < days * stepsPerDay; s++) {
      x *= Math.exp(sd * gauss() - 0.5 * sd * sd)
      n++
      const inRange = x >= 1 - w && x <= 1 + w
      if (inRange) {
        inR++
        const share = (L * (Math.sqrt(1.01) - 1)) / DEPTH_1PCT
        fees += VOL_24H * FEE * share * dt
      }
      if (active && !inRange) {
        const v = valueRel(L, w, x)
        cost += v * 0.5 * FEE + GAS
        rebal++
        // re-centre: new band relative frame, price resets to 1
        L = liqForRel(w, v)
        x = 1
      }
    }
    const posVal = valueRel(L, w, x)
    const hodlVal = hodlQuote + hodlBase * x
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

console.log('=== BNB/USDT, $700, 1 year, 3000 paths, 15-min steps ===')
console.log('')
console.log(`  volume/day $${VOL_24H.toLocaleString()}   fee 0.05%   depth $${DEPTH_1PCT.toLocaleString()}/1%`)
console.log(`  sigma_day ${(SIGMA_DAY * 100).toFixed(3)}%   LVR ${(((SIGMA_DAY ** 2 * 365) / 8) * 100).toFixed(2)}%/yr`)
console.log('')
console.log('  strategy    in-range  rebal/yr    fees     cost   position   TOTAL   vs HODL   $/month')
console.log('  ------------------------------------------------------------------------------------------------')

for (const w of [0.02, 0.05, 0.10]) {
  for (const [label, active] of [['passive', false], ['ACTIVE ', true]]) {
    const r = run({ w, active })
    const pos = r.final - r.fees + r.cost
    const perMo = (r.final - CAP) / 12
    console.log(
      `  ${label} +-${String((w * 100).toFixed(0)).padStart(2)}%  ${r.inRange.toFixed(0).padStart(7)}%  ${r.rebal.toFixed(0).padStart(8)}  $${r.fees.toFixed(0).padStart(5)}  $${r.cost.toFixed(0).padStart(5)}  $${pos.toFixed(0).padStart(8)}  $${r.final.toFixed(0).padStart(6)}  ${(r.final - r.hodl >= 0 ? '+' : '')}$${(r.final - r.hodl).toFixed(0).padStart(6)}  ${perMo >= 0 ? '+' : ''}$${perMo.toFixed(2)}`,
    )
  }
}
console.log('')
console.log('  "vs HODL" is the economically meaningful column: what liquidity')
console.log('  provision added over simply holding half BNB and half USDT.')
console.log('')

console.log('=== the 2% band, in isolation ===')
console.log('')
const w = 0.02
const tau = (w / SIGMA_DAY) ** 2
const rebalYr = 365 / tau
console.log(`  time to exit +/-2%  : ${(tau * 24).toFixed(1)} hours`)
console.log(`  rebalances / year   : ${rebalYr.toFixed(0)}`)
console.log(`  each re-centre swaps half the position and pays 0.05%:`)
console.log(`    cost = ${rebalYr.toFixed(0)} x 0.5 x 0.05% = ${(rebalYr * 0.5 * FEE * 100).toFixed(0)}% of capital / year`)
console.log(`    on $${CAP}: $${(CAP * rebalYr * 0.5 * FEE).toFixed(0)}/year in pool fees`)
console.log('')
console.log(`  fees earned at +/-2% (share of ${DEPTH_1PCT.toLocaleString()}/1% depth):`)
const L0 = liqForRel(w, CAP)
const share0 = (L0 * (Math.sqrt(1.01) - 1)) / DEPTH_1PCT
console.log(`    share ${(share0 * 100).toFixed(4)}%  ->  $${(VOL_24H * FEE * share0).toFixed(2)}/day  =  $${(VOL_24H * FEE * share0 * 365).toFixed(0)}/year`)
console.log('')
console.log(`  So on paper: $${(VOL_24H * FEE * share0 * 365).toFixed(0)} fees vs $${(CAP * rebalYr * 0.5 * FEE).toFixed(0)} re-centring cost,`)
console.log('  plus the IL realised at every one of those ' + rebalYr.toFixed(0) + ' exits.')
console.log('')

console.log('=== break-even from the identity ===')
console.log('')
const LVR = ((365 * SIGMA_DAY ** 2) / 8) * 100
console.log(`  fee APR at +/-2%      : ${(((VOL_24H * FEE * share0 * 365) / CAP) * 100).toFixed(1)}%`)
console.log(`  LVR                   : ${LVR.toFixed(2)}%`)
console.log(`  re-centring cost      : ${(rebalYr * 0.5 * FEE * 100).toFixed(0)}% of capital/yr`)
console.log('')
console.log(`  net = fee - LVR - re-centring = ${(((VOL_24H * FEE * share0 * 365) / CAP) * 100 - LVR - rebalYr * 0.5 * FEE * 100).toFixed(1)}%`)
console.log('')
console.log('  The re-centring cost alone is larger than the fee APR.')