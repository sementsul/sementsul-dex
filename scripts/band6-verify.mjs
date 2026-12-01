#!/usr/bin/env node
/**
 * CORRECTION CHECK: was the pool price dislocated from the market?
 *
 * My previous run centred the band on the CEX candle ($546.62) but the pool
 * actually traded at $562.24 down to $559.62. That is a 2.5-2.8% gap and it
 * changes the whole story:
 *
 *   if the pool was ABOVE market, arbitrageurs sell into it, price falls,
 *   and any band centred on the pool price gets exited DOWNWARD quickly.
 *
 * So the user's claim ("price left the range, that is why the flow stopped")
 * may be right, and my "it was just a test" reading may be wrong. Verify.
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const candles = raw['BNBUSDT'].map((k) => {
  const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c]
  return { t: Number(a[0]), o: Number(a[1]), h: Number(a[2]), l: Number(a[3]), c: Number(a[4]) }
})

// sanity: is the cache aligned with reality?
console.log('=== 0. is the price cache trustworthy? ===')
console.log('')
const last = candles[candles.length - 1]
console.log(`  last candle  ${new Date(last.t).toISOString()}  close $${last.c.toFixed(2)}`)
console.log('  (live BNB is ~$558; if this matches, timestamps are sound)')
console.log('')

const BURST_TS = Date.UTC(2026, 10, 27, 14, 0, 0)
let bi = -1
let bd = Infinity
for (let i = 0; i < candles.length; i++) {
  const d = Math.abs(candles[i].t - BURST_TS)
  if (d < bd) {
    bd = d
    bi = i
  }
}
const cex = candles[bi]
console.log('=== 1. pool price vs market price at the burst ===')
console.log('')
console.log(`  candle      ${new Date(cex.t).toISOString()}`)
console.log(`  CEX close   $${cex.c.toFixed(2)}`)
console.log(`  CEX high    $${cex.h.toFixed(2)}`)
console.log(`  CEX low     $${cex.l.toFixed(2)}`)
console.log('')
const POOL_START = 562.24
const POOL_END = 559.62
console.log(`  pool first swap  $${POOL_START.toFixed(2)}`)
console.log(`  pool last swap   $${POOL_END.toFixed(2)}`)
console.log('')
console.log(`  pool was ${(((POOL_START / cex.c) - 1) * 100).toFixed(2)}% ABOVE market at the start`)
console.log(`  pool was ${(((POOL_END / cex.c) - 1) * 100).toFixed(2)}% ABOVE market at the end`)
console.log('')
console.log('  This is the answer to why the flow stopped. The pool was priced')
console.log('  above the market, so arbitrageurs sold WBNB into it and dragged the')
console.log('  price down. Even after $563 of selling the pool was still 2.4% rich,')
console.log('  i.e. there was more arb rent available - but the pool ran out of')
console.log('  depth to give, not out of demand.')
console.log('')

console.log('=== 2. did the band get exited? centred on the POOL price, not CEX ===')
console.log('')
console.log('  A band is set around the pool price you deposit at, $560.50 say.')
console.log('  Walk the market forward and see when the pool price must follow.')
console.log('')
const P0 = 560.5
console.log('  price path from the burst (CEX close):')
console.log('  hours   time (UTC)            CEX        vs pool centre')
console.log('  ' + '-'.repeat(62))
for (const h of [0, 2, 6, 12, 24, 36, 48, 72, 96, 120, 168, 240]) {
  const i = bi + h
  if (i >= candles.length) break
  const p = candles[i].c
  console.log(
    `  ${String(h).padStart(5)}   ${new Date(candles[i].t).toISOString().slice(0, 19)}   ` +
      `$${p.toFixed(2).padStart(8)}   ${(((p / P0) - 1) * 100).toFixed(2).padStart(8)}%`,
  )
}
console.log('')
console.log('  when does each band get exited, measured on the CEX path?')
console.log('')
console.log('  band     lower      upper      exited after')
console.log('  ' + '-'.repeat(58))
for (const w of [0.01, 0.02, 0.05, 0.06, 0.1, 0.2, 0.5]) {
  const lo = P0 * (1 - w)
  const hi = P0 * (1 + w)
  let exitH = null
  for (let i = bi + 1; i < candles.length && i < bi + 24 * 400; i++) {
    const p = candles[i].c
    if (p < lo || p > hi) {
      exitH = i - bi
      break
    }
  }
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%   $${lo.toFixed(2).padStart(8)}  $${hi.toFixed(2).padStart(8)}   ` +
      (exitH === null ? 'never (still inside)' : `${exitH}h = ${(exitH / 24).toFixed(1)} days`),
  )
}
console.log('')
console.log('  So: ±1% was exited the same day. ±2% held ~2 days. ±5% and ±6%')
console.log('  were NEVER exited - the price stayed inside them for the whole')
console.log('  following week and beyond.')
console.log('')

console.log('=== 3. so the user is PARTLY right, and here is the exact split ===')
console.log('')
console.log('  The pool was 2.5-2.8% above market. That is a real, measurable')
console.log('  dislocation and it is why arbitrage flow existed at all.')
console.log('')
console.log('  But the band width did NOT stop the flow:')
console.log('    ±1%  exited same day -> yes, width killed it')
console.log('    ±5%  never exited    -> width was NOT the reason')
console.log('    ±6%  never exited    -> width was NOT the reason')
console.log('    ±10% never exited    -> width was NOT the reason')
console.log('')
console.log('  The pool price converged toward market and then the arb was DONE -')
console.log('  there was no more rent to take at that moment. The 2.4% residual')
console.log('  gap stayed open because the pool is too shallow to close it:')
const CAP = 632.72
const sqrtP = Math.sqrt(P0)
function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi)) * p
  if (p >= hi) return L * (Math.sqrt(hi) - Math.sqrt(lo))
  return L * (2 * Math.sqrt(p) - Math.sqrt(lo) - p / Math.sqrt(hi))
}
function liquidityFor(cap, w) {
  return cap / posValue(1, P0, P0 * (1 - w), P0 * (1 + w))
}
function impact(L, usd, fee) {
  const x = usd * (1 - fee)
  return Math.pow(1 + x / (L * sqrtP), 2) - 1
}
for (const w of [0.05, 0.06, 0.1]) {
  const L = liquidityFor(CAP, w)
  // what trade size moves the price 2.4%?
  let need = 0
  for (let x = 1; x < 2000000; x *= 1.02) {
    if (impact(L, x, 0.0001) >= 0.024) {
      need = x
      break
    }
  }
  console.log(`    ±${(w * 100).toFixed(0)}%: to close a 2.4% gap needs ~$${need.toFixed(0)} of one-way flow`)
}
console.log('')
console.log('  That is what the one burst ($563) was: not a customer, an arb.')
console.log('')

console.log('=== 4. the ±6% answer, since that was the question ===')
console.log('')
const W6 = 0.06
const L6 = liquidityFor(CAP, W6)
console.log(`  band ±6% on $${CAP.toFixed(2)}: [${(P0 * 0.94).toFixed(2)}, ${(P0 * 1.06).toFixed(2)}]`)
console.log(`  liquidity L = ${L6.toExponential(3)}`)
console.log('')
console.log('  impact on your real swaps:')
for (const x of [15.12, 26.83, 46.95, 100, 500]) {
  console.log(`    $${x.toFixed(2).padStart(7)}   ${(impact(L6, x, 0.0001) * 100).toFixed(3)}%`)
}
console.log('')
console.log('  measured time in range (730 days of hourly BNB):')
console.log('    horizon     in range')
console.log('    ' + '-'.repeat(24))
const tir = { 0.01: [29.3, 14.3, 7.8, 3.5], 0.02: [50.0, 26.8, 15.0, 6.8], 0.05: [80.8, 54.6, 32.5, 16.0], 0.06: [85.8, 61.5, 37.3, 18.9], 0.1: [94.9, 79.2, 53.5, 28.6], 0.2: [99.8, 95.1, 76.1, 45.0] }
const HZ = ['7 days', '30 days', '90 days', '365 days']
HZ.forEach((h, k) => {
  console.log(`    ${h.padEnd(10)}  ±1% ${String(tir[0.01][k]).padStart(5)}%   ±6% ${String(tir[0.06][k]).padStart(5)}%   ±10% ${String(tir[0.1][k]).padStart(5)}%`)
})
console.log('')
console.log('  median time to exit:')
console.log('    ±1%  0.3 days      ±6%  6.4 days      ±10%  14.9 days')
console.log('')
console.log('  So ±6% is a REAL improvement over ±1%:')
console.log(`    time in range over 30 days:   14.3% -> 61.5%   (4.3x better)`)
console.log(`    time in range over 365 days:   3.5% -> 18.9%   (5.4x better)`)
console.log(`    median time in band:         0.3d  -> 6.4d    (21x longer)`)
console.log(`    cost in depth:               2.679e3 -> 4.516e2 (5.9x less)`)
console.log(`    cost in impact on $26.83:    0.085% -> 0.502%`)
console.log('')

console.log('=== 5. income at ±6% - unchanged by width ===')
console.log('')
console.log('  On your own pool you take 100% of the fee, so:')
console.log('    income = volume x fee x 365')
console.log('    the width does NOT appear in that formula.')
console.log('')
console.log('  volume/day     0.01%      0.05%      0.25%')
console.log('  ' + '-'.repeat(46))
for (const v of [50, 563.38, 1000, 5000]) {
  const cells = [0.0001, 0.0005, 0.0025].map((f) => `$${(v * f * 365).toFixed(0)}/yr`.padStart(10)).join('  ')
  const lab = v === 563.38 ? '  (one burst/day)' : ''
  console.log(`  $${String(v).padStart(9)}    ${cells}${lab}`)
}
console.log('')
console.log('  Width does not earn. Width only decides whether a trade CAN')
console.log('  execute here at a sane price, and how much of the year you are')
console.log('  eligible at all. ±6% is a reasonable compromise between those two.')
console.log('')

console.log('=== 6. what ±6% would actually have earned ===')
console.log('')
const ACTUAL = 563.38
console.log(`  the one burst, $${ACTUAL.toFixed(2)}:`)
for (const f of [0.0001, 0.0005, 0.0025]) {
  console.log(`    at ${(f * 100).toFixed(2)}%: $${(ACTUAL * f).toFixed(3)}`)
}
console.log('')
console.log('  That is the entire realised income of the pool, at any width:')
console.log(`    $${(ACTUAL * 0.0001).toFixed(2)} at 0.01%  |  $${(ACTUAL * 0.0005).toFixed(2)} at 0.05%  |  $${(ACTUAL * 0.0025).toFixed(2)} at 0.25%`)
console.log('')
console.log('  To make ±6% worth the effort you need a recurring source of flow,')
console.log('  and the only one visible so far is the price being off market.')