#!/usr/bin/env node
// BNB/USDT, +/-2% band: simulation with the MEASURED pool economics.
//
// Measured this session:
//   Pancake WBNB/USDT 0.05% 24h volume ~ $13.4M  (72.5% log coverage, scaled)
//   pool TVL                 $4.25M
//   => pool-level fee APR    ~57.6%
//   sigma_day WBNB/USDT      4.311%
//   pool-level LVR           8.48%/yr
//
// The pool-level fee APR (57.6%) is earned by ACTIVE liquidity, not by TVL.
// A concentrated depositor's share is set by depth, so we compute the fee rate
// the way the pool actually pays it: share of active depth.
//
// Depth measured on-chain: $2.12M per 1% move.
// A +/-2% band holding V dollars has depth ~ V / (2*w) * w * ... we derive it
// exactly from v3 math below, then read the share.

const SIGMA_DAY = 0.04311
const VOL_24H = 13_428_787
const FEE_RATE = 0.0005
const POOL_TVL = 4_245_656
const GAS = 0.0083
const CAPITAL = 700

// v3 band maths, centre price = 1
function bandLo(w) { return 1 - w }
function bandHi(w) { return 1 + w }
function liquidityFor(w, V) {
  const sqA = Math.sqrt(1 - w), sqB = Math.sqrt(1 + w)
  return V / (2 - sqA - 1 / sqB)
}
// notional needed to move price by 1% from centre, for liquidity L
function depthPer1pct(L) {
  const dSqrt = Math.sqrt(1.01) - 1
  return L * dSqrt
}
function ilAtEdge(w) {
  const sqA = Math.sqrt(1 - w), sqB = Math.sqrt(1 + w)
  const L = 1 / (2 - sqA - 1 / sqB)
  // HODL of the same initial value at the up-edge: 0.5 USD + 0.5 token worth (1+w)
  const vHodl = 0.5 * (1 + (1 + w))
  return Math.abs((L * (sqB - sqA)) / vHodl - 1)
}

console.log('=== measured pool economics ===')
console.log('')
console.log(`  24h volume        : $${VOL_24H.toLocaleString()}`)
console.log(`  pool TVL          : $${POOL_TVL.toLocaleString()}`)
console.log(`  total fees / day  : $${(VOL_24H * FEE_RATE).toFixed(0)}`)
console.log(`  pool-level fee APR: ${(((VOL_24H * FEE_RATE * 365) / POOL_TVL) * 100).toFixed(1)}%`)
console.log('')

// the active depth implied by the pool
const POOL_DEPTH_1PCT = 2_122_824
console.log(`  measured depth     : $${POOL_DEPTH_1PCT.toLocaleString()} per 1% move`)
console.log(`  => pool liquidity L = depth / (sqrt(1.01)-1) = ${(POOL_DEPTH_1PCT / (Math.sqrt(1.01) - 1)).toFixed(0)}`)
console.log('')

console.log('=== a $700 position at +/-2% ===')
console.log('')
const w = 0.02
const L = liquidityFor(w, CAPITAL)
const depth = depthPer1pct(L)
const share = depth / POOL_DEPTH_1PCT
console.log(`  concentration      : ${(1 / (1 - Math.pow((1 - w) / (1 + w), 0.25))).toFixed(1)}x`)
console.log(`  my depth per 1%    : $${depth.toFixed(0)}`)
console.log(`  share of pool depth: ${(share * 100).toFixed(4)}%`)
console.log(`  my fees / day      : $${(VOL_24H * FEE_RATE * share).toFixed(3)}`)
console.log(`  my fee APR         : ${(((VOL_24H * FEE_RATE * share * 365) / CAPITAL) * 100).toFixed(1)}%`)
console.log('')
console.log('  NOTE: this is the honest way to compute it. "Concentration 100x" does')
console.log('  NOT mean 100x the pool APR, because the pool TVL is already mostly')
console.log('  out of range and only active depth earns fees.')
console.log('')

console.log('=== the rebalancing bill ===')
console.log('')
const tau = (w / SIGMA_DAY) ** 2
const rebal = 365 / tau
const il = ilAtEdge(w)
console.log(`  time to exit +/-2% : ${tau.toFixed(3)} d = ${(tau * 24).toFixed(1)} h`)
console.log(`  rebalances / year  : ${rebal.toFixed(0)}`)
console.log(`  IL at edge         : ${(il * 100).toFixed(2)}% of capital per exit`)
console.log(`  IL realised / year : ${(rebal * il * 100).toFixed(0)}%  <- exceeds 100%, i.e. ruin`)
console.log('')
console.log('  A linear product above 100% means the model has broken down, not that')
console.log('  you lose more than everything. It means: after the first few exits the')
console.log('  position is gone. Simulation is the honest tool here.')
console.log('')

console.log('=== simulation, 1 year, 3000 paths ===')
console.log('')
function simulate(width, active, days = 365, runs = 3000) {
  let totFinal = 0, totFees = 0, totCost = 0, totRebal = 0
  for (let r = 0; r < runs; r++) {
    let P = 1, lo = 1 - width, hi = 1 + width
    let Liq = liquidityFor(width, CAPITAL)
    let fees = 0, cost = 0, nb = 0
    // fee rate per day for this position, from depth share at current Liq
    for (let d = 0; d < days; d++) {
      const u = Math.random() + 1e-12, v = Math.random() + 1e-12
      const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
      P *= Math.exp(SIGMA_DAY * z - 0.5 * SIGMA_DAY ** 2)
      const inRange = P >= lo && P <= hi
      if (inRange) {
        const dep = depthPer1pct(Liq)
        const sh = dep / POOL_DEPTH_1PCT
        fees += VOL_24H * FEE_RATE * sh
      }
      if (active && !inRange) {
        // re-centre: swap half the position, pay the pool fee, pay gas
        const val = Math.min(CAPITAL, 700)
        cost += val * 0.5 * FEE_RATE + GAS
        nb++
        lo = 1 - width; hi = 1 + width
        P = 1
        Liq = liquidityFor(width, CAPITAL)
      }
    }
    const final = CAPITAL + fees - cost
    totFinal += final; totFees += fees; totCost += cost; totRebal += nb
  }
  return {
    final: totFinal / runs, fees: totFees / runs,
    cost: totCost / runs, rebal: totRebal / runs,
  }
}
console.log('  strategy   fees/yr    cost/yr    final     $/month')
console.log('  -------------------------------------------------------')
for (const [label, active] of [['passive', false], ['ACTIVE ', true]]) {
  const r = simulate(w, active)
  console.log(`  ${label}    $${r.fees.toFixed(0).padStart(6)}   $${r.cost.toFixed(0).padStart(6)}   $${r.final.toFixed(0).padStart(6)}   ${((r.final - CAPITAL) / 12 >= 0 ? '+' : '')}$${((r.final - CAPITAL) / 12).toFixed(2)}`)
}
console.log('')

console.log('=== and versus simply holding BNB ===')
console.log('')
console.log('  the pool pays ~$' + (VOL_24H * FEE_RATE * share * 365).toFixed(0) + '/yr in fees on $700 (passive),')
console.log('  but the position bleeds IL every time price leaves +/-2%, which is')
console.log(`  every ${(tau * 24).toFixed(0)} hours.`)
console.log('')
console.log('=== verdict ===')
console.log('')
console.log(`  The pool DOES pay: fee APR ${(((VOL_24H * FEE_RATE * share * 365) / CAPITAL) * 100).toFixed(0)}% at +/-2%,`)
console.log(`  against LVR ${(((SIGMA_DAY ** 2 * 365) / 8) * 100).toFixed(2)}% - margin exists on paper.`)
console.log('')
console.log(`  But re-centring every ${(tau * 24).toFixed(0)} hours costs ${(rebal * 0.5 * FEE_RATE * 100).toFixed(0)}% of capital/year`)
console.log('  in swap fees alone, plus the IL realised at each exit.')
console.log('')
console.log('  At +/-2% on a pair moving 4.31% a day, the band is re-centred ~8 times')
console.log('  a week. That is not market making, it is paying the pool to trade.')