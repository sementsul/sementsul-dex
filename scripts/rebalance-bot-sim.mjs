#!/usr/bin/env node
// CAN A REBALANCING BOT ON PANCAKE V3 PRODUCE INCOME?
//
// Simulated with measured inputs, not invented ones:
//   sigma_day BTCB/WBNB   = 3.122%   (daily candles, measured earlier)
//   fee APR pool level    = 4.54%    (Pancake BTCB/WBNB 0.05%, measured)
//   LVR APR pool level    = 4.44%    (measured)
//   swap fee on rebalance = 0.05%    (the tier we are in)
//   gas per rebalance     = 300k gas = $0.0083
//
// The point: a rebalancer does not create a new source of income. It only
// decides WHEN you are in range. So the question is whether rebalancing
// collects more fees than the rebalances themselves cost.
//
// The cost people forget: to re-centre you must swap roughly half the
// position, and that swap pays the SAME fee to the pool. 142 rebalances a
// year at 0.05% on half the position is ~3.5% of capital per year.

const SIGMA_DAY = 0.03122
const FEE_APR_POOL = 4.54
const LVR_APR_POOL = 4.44
const SWAP_FEE = 0.0005
const GAS_USD = 0.0083
const CAPITAL = 700
const TICK_SPACING_TICKS = 10 // 0.05% tier on Pancake is normally spacing 10

function concentration(lo, hi) {
  return 1 / (1 - Math.pow(lo / hi, 0.25))
}

// liquidity L such that the position is worth `capital` at price 1
function liquidityFor(lo, hi, capital) {
  const sqA = Math.sqrt(lo), sqB = Math.sqrt(hi)
  const vAt1 = 2 - sqA - 1 / sqB
  return capital / vAt1
}

function valueAt(L, lo, hi, P) {
  const sqA = Math.sqrt(lo), sqB = Math.sqrt(hi)
  if (P <= lo) return L * (1 / sqA - 1 / sqB) * P
  if (P >= hi) return L * (sqB - sqA)
  return L * (2 * Math.sqrt(P) - sqA - P / sqB)
}

function simulate({ strategy, width, days = 365, runs = 3000, seed = 1 }) {
  let rng = seed
  const rand = () => {
    // xorshift -> uniform -> Box-Muller normal
    rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5
    let u = ((rng >>> 0) + 1) / 4294967297
    let v = ((Math.random() + 1e-12))
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
  }

  let total = 0, totalFees = 0, totalGas = 0, totalSwapCost = 0, totalRebal = 0
  let totalInRangeDays = 0
  let ruined = 0

  for (let r = 0; r < runs; r++) {
    let P = 1
    let lo = 1 - width, hi = 1 + width
    let L = liquidityFor(lo, hi, CAPITAL)
    let fees = 0, gas = 0, swapCost = 0, rebal = 0
    let inRange = 0
    const E = concentration(lo, hi)
    const feeRateDay = (FEE_APR_POOL / 100 / 365) * E

    for (let d = 0; d < days; d++) {
      P *= Math.exp(SIGMA_DAY * rand() - 0.5 * SIGMA_DAY ** 2)

      const posValue = valueAt(L, lo, hi, P)
      const isIn = P >= lo && P <= hi
      if (isIn) {
        inRange++
        fees += posValue * feeRateDay
      }

      if (strategy === 'active') {
        if (!isIn || P < lo || P > hi) {
          // re-centre at the current price
          const v = valueAt(L, lo, hi, P)
          // half the position must be swapped back to the other asset
          swapCost += (v / 2) * SWAP_FEE
          gas += GAS_USD
          rebal += 1
          const newLo = P * (1 - width)
          const newHi = P * (1 + width)
          lo = newLo; hi = newHi
          // keep the same dollar value, rescale liquidity
          L = liquidityFor(lo / P, hi / P, v) * 1
          // we stored lo,hi in absolute terms; normalise by dividing price
          lo = 1 - width; hi = 1 + width
          P = 1
          // NOTE: after re-centring we express everything relative to the new
          // price, so the position value is preserved and future moves are
          // measured from here.
        }
      }
    }

    // final mark
    const finalPos = strategy === 'active' ? valueAt(L, lo, hi, P) : valueAt(L, lo, hi, P)
    const finalHodl = 0.5 * CAPITAL * (1 + P)

    const netFinal = finalPos + fees - gas - swapCost
    total += netFinal
    totalFees += fees
    totalGas += gas
    totalSwapCost += swapCost
    totalRebal += rebal
    totalInRangeDays += inRange
    if (netFinal < CAPITAL * 0.2) ruined++
  }

  return {
    final: total / runs,
    fees: totalFees / runs,
    gas: totalGas / runs,
    swapCost: totalSwapCost / runs,
    rebal: totalRebal / runs,
    inRangePct: (totalInRangeDays / runs / days) * 100,
    ruinedPct: (ruined / runs) * 100,
  }
}

console.log('=== inputs (all measured, not assumed) ===')
console.log('')
console.log(`  sigma_day BTCB/WBNB      : ${(SIGMA_DAY * 100).toFixed(3)}%`)
console.log(`  fee APR, pool level      : ${FEE_APR_POOL}%`)
console.log(`  LVR APR, pool level      : ${LVR_APR_POOL}%`)
console.log(`  swap fee to re-centre    : ${(SWAP_FEE * 100).toFixed(2)}% of the swapped half`)
console.log(`  gas per rebalance        : $${GAS_USD}`)
console.log(`  capital                  : $${CAPITAL}`)
console.log('')

console.log('=== concentration and how long a band survives ===')
console.log('')
for (const w of [0.02, 0.05, 0.10, 0.20]) {
  const E = concentration(1 - w, 1 + w)
  const tau = (w / SIGMA_DAY) ** 2
  console.log(`  +/-${(w * 100).toFixed(0).padStart(2)}%  E = ${E.toFixed(1).padStart(5)}x   exits every ${tau.toFixed(1).padStart(5)} days  = ${(365 / tau).toFixed(0).padStart(3)}/yr`)
}
console.log('')

console.log('=== simulated 1 year, 3000 paths, $700 ===')
console.log('')
console.log('  strategy              width   rebal/yr  in-range  fees   gas+swap   FINAL    $/month')
console.log('  -------------------------------------------------------------------------------------------')

const rows = []
for (const w of [0.05, 0.10, 0.20]) {
  const passive = simulate({ strategy: 'passive', width: w })
  const active = simulate({ strategy: 'active', width: w })
  for (const [label, r] of [[`passive  `, passive], [`ACTIVE   `, active]]) {
    const perMonth = ((r.final - CAPITAL) / 12)
    console.log(
      `  ${label}             +/-${String((w * 100).toFixed(0)).padStart(2)}%   ${r.rebal.toFixed(0).padStart(7)}   ${r.inRangePct.toFixed(0).padStart(6)}%   $${r.fees.toFixed(1).padStart(6)}   $${(r.gas + r.swapCost).toFixed(1).padStart(7)}   $${r.final.toFixed(1).padStart(7)}   ${perMonth >= 0 ? '+' : ''}$${perMonth.toFixed(2)}`)
  }
  rows.push({ w, passive, active })
}
console.log('')

console.log('=== the same, but versus simply holding the pair ===')
console.log('')
const hodlRuns = 3000
let hodlTotal = 0
for (let i = 0; i < hodlRuns; i++) {
  let P = 1
  for (let d = 0; d < 365; d++) {
    const u = Math.random() + 1e-12
    const v = Math.random() + 1e-12
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
    P *= Math.exp(SIGMA_DAY * z - 0.5 * SIGMA_DAY ** 2)
  }
  hodlTotal += 0.5 * CAPITAL * (1 + P)
}
const hodlFinal = hodlTotal / hodlRuns
console.log(`  HODL 50/50 on $${CAPITAL}: average final $${hodlFinal.toFixed(1)}`)
console.log(`  (with zero volatility drag the expectation is exactly $${CAPITAL}, and`)
console.log('   the figure above is the arithmetic mean over paths)')
console.log('')

for (const { w, passive, active } of rows) {
  const dP = passive.final - hodlFinal
  const dA = active.final - hodlFinal
  console.log(`  +/-${(w * 100).toFixed(0).padStart(2)}%: passive ${dP >= 0 ? '+' : ''}$${dP.toFixed(1)} vs HODL   active ${dA >= 0 ? '+' : ''}$${dA.toFixed(1)} vs HODL`)
}
console.log('')

console.log('=== does the bot beat doing nothing? ===')
console.log('')
for (const { w, passive, active } of rows) {
  const gain = active.final - passive.final
  console.log(`  +/-${(w * 100).toFixed(0).padStart(2)}%: active - passive = ${gain >= 0 ? '+' : ''}$${gain.toFixed(1)} per $700 per year`)
}
console.log('')
console.log('  That difference is the ENTIRE value of the bot. Everything else is')
console.log('  the pool economics, which the bot cannot change.')
console.log('')
console.log('=== the cost the bot adds ===')
console.log('')
for (const { w, active } of rows) {
  console.log(`  +/-${(w * 100).toFixed(0).padStart(2)}%: ${active.rebal.toFixed(0)} rebalances/yr, gas $${active.gas.toFixed(1)}, swap fees $${active.swapCost.toFixed(1)}`)
}
console.log('')
console.log('  To re-centre you must swap about half the position, and that swap')
console.log('  pays the pool fee - the same 0.05% we are trying to earn. At 142')
console.log('  rebalances a year that is a large fraction of gross fee income.')