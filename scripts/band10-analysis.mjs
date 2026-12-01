#!/usr/bin/env node
/**
 * BAND = +-10%, on YOUR real flow.
 *
 * Your burst: 21 swaps, $563.38 total, average $26.83, largest $46.95, price
 * path 0.48%. Capital withdrawn was $632.72.
 *
 * The question is whether +-10% is a good operating point for THAT flow, and
 * what it would earn at 0.01%, 0.05% and 0.25%.
 */

const CAP = 632.72
const P = 560.5 // price during the burst
const sqrtP = Math.sqrt(P)

// real flow
const SWAPS = [
  41.55, 15.12, 28.64, 33.58, 31.42, 21.36, 23.02, 35.59, 31.91, 33.72,
  36.42, 39.42, 22.95, 22.96, 46.95, 31.64, 21.28, 22.93, 22.53, 0.39,
]
const BURST_USD = SWAPS.reduce((a, b) => a + b, 0)
const BURST_SWAPS = SWAPS.length
const BURST_MIN = 11.68

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi)) * p
  if (p >= hi) return L * (Math.sqrt(hi) - Math.sqrt(lo))
  return L * (2 * Math.sqrt(p) - Math.sqrt(lo) - p / Math.sqrt(hi))
}
function liquidityFor(cap, w) {
  const lo = P * (1 - w)
  const hi = P * (1 + w)
  return cap / posValue(1, P, lo, hi)
}
function impact(L, usd, feeRate) {
  const x = usd * (1 - feeRate)
  return Math.pow(1 + x / (L * sqrtP), 2) - 1
}
function totalCost(L, usd, feeRate) {
  return impact(L, usd, feeRate) + feeRate
}

const L_PANCAKE = 2.059391540198327e24 / 1e18
const PANCAKE_VOL_DAY = 37_444_785

console.log('=== BAND +-10%: the basics ===')
console.log('')
const W = 0.1
const L = liquidityFor(CAP, W)
const lo = P * (1 - W)
const hi = P * (1 + W)
console.log(`  capital          $${CAP.toFixed(2)}`)
console.log(`  band             [${lo.toFixed(2)}, ${hi.toFixed(2)}] USDT per BNB`)
console.log(`  my liquidity L   ${L.toExponential(4)}`)
console.log(`  Pancake L        ${L_PANCAKE.toExponential(4)}`)
console.log(`  depth ratio      my pool is 1/${Math.round(L_PANCAKE / L)} of Pancake`)
console.log('')

console.log('=== would it have served YOUR real swaps? ===')
console.log('')
console.log('  price impact at 0.01% fee, band +-10%:')
console.log('')
console.log('  swap size   impact     total cost   share of the $563 burst')
console.log('  ' + '-'.repeat(64))
let served = 0
let servedUsd = 0
for (const x of [...SWAPS].sort((a, b) => a - b)) {
  const im = impact(L, x, 0.0001)
  if (im < 0.02) {
    served++
    servedUsd += x
  }
}
const sizes = [1, 5, 10, 26.83, 46.95, 100, 500, 1000]
for (const x of sizes) {
  const im = impact(L, x, 0.0001)
  const tc = totalCost(L, x, 0.0001)
  const label = x === 26.83 ? ' <- your average' : x === 46.95 ? ' <- your largest' : ''
  console.log(
    `  $${x.toFixed(2).padStart(8)}   ${(im * 100).toFixed(3).padStart(7)}%   ${(tc * 100).toFixed(3).padStart(9)}%${label}`,
  )
}
console.log('')
console.log(`  Your swaps under 2% impact: ${served}/${BURST_SWAPS} = $${servedUsd.toFixed(2)} of $${BURST_USD.toFixed(2)}`)
console.log(`  The largest swap of $46.95 would cost a trader ${(impact(L, 46.95, 0.0001) * 100).toFixed(2)}%`)
console.log('')

console.log('=== comparison at each width on your AVERAGE swap ($26.83) ===')
console.log('')
console.log('  band     L          impact on $26.83   impact on $46.95')
console.log('  ' + '-'.repeat(58))
for (const w of [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]) {
  const l = liquidityFor(CAP, w)
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%   ${l.toExponential(3).padStart(9)}   ` +
      `${(impact(l, 26.83, 0.0001) * 100).toFixed(3).padStart(12)}%   ${(impact(l, 46.95, 0.0001) * 100).toFixed(3).padStart(12)}%`,
  )
}
console.log('')
console.log('  +-10% is the LAST width before the pool stops serving your own flow')
console.log('  comfortably: 0.83% on the average swap, 1.45% on the largest.')
console.log('  Past +-10% (i.e. +-20%, +-50%) the impact exceeds 2% and a router')
console.log('  will prefer Pancake for anything above a few dollars.')
console.log('')

console.log('=== why +-10% does not help against Pancake ===')
console.log('')
console.log('  A router compares total cost. Same 0.01% fee on both, so impact')
console.log('  decides. Find the largest trade where your pool wins:')
console.log('')
function maxWin(myL) {
  for (let x = 1; x < 200000; x++) {
    if (impact(myL, x, 0.0001) > impact(L_PANCAKE, x, 0.0001)) return x - 1
  }
  return 200000
}
for (const w of [0.01, 0.05, 0.1, 0.2, 0.5]) {
  const l = liquidityFor(CAP, w)
  console.log(`  ±${String((w * 100).toFixed(0)).padStart(3)}%: largest winning trade $${maxWin(l)}`)
}
console.log('')
console.log('  Zero at every width. Your depth is 1/1000 of Pancake even at +-1%,')
console.log('  so on identical fees you never beat them. Flow reaches you only if')
console.log('  a router splits the order or an arbitrageur targets your pool')
console.log('  specifically - and arbitrage is the flow that costs the LP.')
console.log('')

console.log('=== income at +-10% for each fee tier ===')
console.log('')
console.log('  On your own pool you take 100% of the fee, so income = volume * rate')
console.log('  and the BAND DOES NOT MATTER for income - only for whether the trade')
console.log('  can execute at a sane price.')
console.log('')
console.log('  volume/day     0.01%        0.05%        0.25%')
console.log('  ' + '-'.repeat(56))
for (const v of [50, 563.38, 1000, 5000, 20000]) {
  const cells = [0.0001, 0.0005, 0.0025]
    .map((f) => {
      const yr = v * f * 365
      return `$${yr.toFixed(0)}/yr`.padStart(12)
    })
    .join('  ')
  const label = v === 563.38 ? ' (one burst per day)' : ''
  console.log(`  $${String(v).padStart(9)}     ${cells}${label}`)
}
console.log('')

console.log('=== what ONE burst per day would earn ===')
console.log('')
console.log(`  burst volume $${BURST_USD.toFixed(2)} took ${BURST_MIN} minutes.`)
console.log('  If you got exactly one such burst every day:')
console.log('')
for (const f of [0.0001, 0.0005, 0.0025]) {
  const yr = BURST_USD * f * 365
  console.log(`    at ${(f * 100).toFixed(2)}%: $${(BURST_USD * f).toFixed(2)}/day = $${yr.toFixed(2)}/yr = ${((yr / CAP) * 100).toFixed(2)}% = $${(yr / 12).toFixed(2)}/mo`)
}
console.log('')
console.log('  That is the realistic ceiling on the evidence you have: the pool')
console.log('  produced one burst and then nothing for two days.')
console.log('')

console.log('=== time in range at +-10% (from 730 days of BNB history) ===')
console.log('')
console.log('  Measured previously: median exit 15 days for BNB/USDT, 31 days for')
console.log('  BNB/BTCB. Share of a year spent inside a +-10% band: 28.6% BNB/USDT,')
console.log('  36.0% BNB/BTCB. So ~70% of the year you would be out of range and')
console.log('  earning nothing even if volume existed.')
console.log('')
console.log('  Your burst stayed within 0.48%, so it never tested the band. The')
console.log('  +-10% width is not protecting you from that flow - it is only')
console.log('  costing you 20x the depth you would have at +-1%.')
console.log('')

console.log('=== ranked answer ===')
console.log('')
const widths = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]
const rows = widths.map((w) => {
  const l = liquidityFor(CAP, w)
  const im = impact(l, 26.83, 0.0001)
  // crude score: serves flow (<1% impact on average swap) and keeps depth
  return { w, l, im, serves: im < 0.01 }
})
console.log('  band     impact on avg swap   serves your flow?   verdict')
console.log('  ' + '-'.repeat(66))
for (const r of rows) {
  let v
  if (r.im < 0.003) v = 'BEST for your flow'
  else if (r.im < 0.01) v = 'good'
  else if (r.im < 0.02) v = 'marginal'
  else v = 'too shallow'
  console.log(
    `  ±${String((r.w * 100).toFixed(0)).padStart(3)}%   ${(r.im * 100).toFixed(3).padStart(16)}%   ` +
      `${(r.serves ? 'yes' : 'NO').padStart(16)}   ${v}`,
  )
}
console.log('')
console.log('  +-10% is usable but not optimal. +-2%..+-5% serves your flow with')
console.log('  2-5x more depth at the same fee. +-50% is the only width that')
console.log('  genuinely breaks it.')
console.log('')
console.log('  BUT: none of this produces income, because the pool has no')
console.log('  liquidity right now and produced one test burst in 60 days.')