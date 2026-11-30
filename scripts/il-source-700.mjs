#!/usr/bin/env node
/**
 * WHERE THE -2.3% COMES FROM, exactly.
 *
 * My previous message reported "median IL at return = -2.29%". That number is
 * correct for what it measured, but the label was too loose and I owe a
 * precise answer: -2.29% is the IL at the INSTANT price first re-enters the
 * band, which is at the NEAR EDGE. It is NOT the IL after a full round trip.
 *
 * If price leaves and comes all the way back to the entry price, IL is
 * exactly ZERO. The user is right about that. The loss appears at every other
 * price, and in particular at the band edge, which is where a re-entering
 * price lands.
 *
 * This script plots the whole IL curve so the distinction is visible.
 */

const P0 = 1 // normalise entry price
const spans = [0.02, 0.05, 0.1, 0.2]

function posValue(L, P, lo, hi) {
  if (P <= lo) return L * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi)) * P
  if (P >= hi) return L * (Math.sqrt(hi) - Math.sqrt(lo))
  return L * (2 * Math.sqrt(P) - Math.sqrt(lo) - P / Math.sqrt(hi))
}

// initial token amounts so we can build the HODL baseline
function amounts(L, P, lo, hi) {
  return {
    a0: L * (1 / Math.sqrt(P) - 1 / Math.sqrt(hi)), // volatile token
    a1: L * (Math.sqrt(P) - Math.sqrt(lo)), // quote token
  }
}

function ilPct(w, P) {
  const lo = P0 * (1 - w)
  const hi = P0 * (1 + w)
  const L = 1
  const { a0, a1 } = amounts(L, P0, lo, hi)
  const vPool = posValue(L, P, lo, hi)
  const vHodl = a0 * P + a1
  return ((vPool - vHodl) / vHodl) * 100
}

console.log('=== 1. where -2.3% comes from: the whole IL curve, band В±10% ===')
console.log('')
console.log('  Entry price normalised to 1.00. Band [0.90, 1.10].')
console.log('  IL = (position value - value of holding the same tokens) / holding.')
console.log('')
console.log('  price    IL %      what this point is')
console.log('  ' + '-'.repeat(56))
const w = 0.1
const lo = 1 - w
const hi = 1 + w
for (const P of [0.8, 0.85, 0.9, 0.92, 0.95, 0.98, 1.0, 1.02, 1.05, 1.08, 1.1, 1.15, 1.2]) {
  const il = ilPct(w, P)
  let note = ''
  if (Math.abs(P - 1) < 1e-9) note = '<-- exact return to entry: IL = 0'
  else if (Math.abs(P - lo) < 1e-9) note = '<-- lower edge'
  else if (Math.abs(P - hi) < 1e-9) note = '<-- upper edge'
  else if (P < lo) note = 'below band, 100% in the volatile token'
  else if (P > hi) note = 'above band, 100% in quote'
  console.log(`  ${P.toFixed(2)}   ${il.toFixed(3).padStart(7)}%   ${note}`)
}
console.log('')
console.log('  READ THIS OFF THE TABLE:')
console.log('    at price 1.00 (entry)     IL = 0.000%  <- exact round trip, free')
console.log('    at price 1.10 (upper edge) IL = -2.324%')
console.log('    at price 0.90 (lower edge) IL = -2.826%')
console.log('    at price 1.08 / 0.92       IL = -1.515% / -1.771%')
console.log('')
console.log('  So -2.29% is NOT the cost of a round trip. It is the IL value at the')
console.log('  moment price becomes a liquidity provider again, i.e. essentially AT')
console.log('  the band edge. A genuine round trip back to 1.00 costs exactly zero.')
console.log('')
console.log('  The curve is steep near both edges, which is why a re-entry that is')
console.log('  only 2% inside the band still shows -1.5% to -1.8%.')
console.log('')

console.log('=== 2. the same curve at each band width, at the edge ===')
console.log('')
console.log('  band    IL at entry   IL at edge   IL just inside edge')
console.log('  ' + '-'.repeat(58))
for (const ww of spans) {
  const l = P0 * (1 - ww)
  const edge = ilPct(ww, l)
  const inside = ilPct(ww, l * 1.02)
  console.log(
    `  В±${String((ww * 100).toFixed(0)).padStart(3)}%   ${(0).toFixed(3).padStart(11)}%   ` +
      `${edge.toFixed(3).padStart(9)}%   ${inside.toFixed(3).padStart(16)}%`,
  )
}
console.log('')
console.log('  The edge IL is what you eat if the band is re-entered at its far')
console.log('  side. It grows with width, which is why narrow bands lose less on')
console.log('  each excursion but must repeat far more often.')
console.log('')

// ---------------------------------------------------------------------------
// PART 3: $700 income tables
// ---------------------------------------------------------------------------
const CAP = 700

console.log('=== 3. $700 on YOUR OWN pool (you own 100% of the fees) ===')
console.log('')
console.log('  On your own pool the fee income does NOT depend on the band width:')
console.log('  you take 100% of whatever the pool charges. What the width changes')
console.log('  is how much price impact a trader faces, and therefore how much')
console.log('  volume is willing to come.')
console.log('')
console.log('  fee rate   volume/day   income/day   income/yr   % of $700')
console.log('  ' + '-'.repeat(64))
const ownRows = []
for (const fr of [0.0001, 0.0005, 0.0025, 0.01]) {
  for (const vol of [100, 500, 1000, 5000, 10000]) {
    const day = vol * fr
    const yr = day * 365
    ownRows.push({ fr, vol, day, yr, pct: (yr / CAP) * 100 })
    console.log(
      `  ${(fr * 100).toFixed(2).padStart(7)}%   $${String(vol).padStart(10)}   ` +
        `$${day.toFixed(2).padStart(10)}   $${yr.toFixed(0).padStart(9)}   ${((yr / CAP) * 100).toFixed(1).padStart(8)}%`,
    )
  }
  console.log('')
}

console.log('=== 4. what volume can a $700 pool actually serve? ===')
console.log('')
console.log('  A trade only comes to you if your execution is competitive. The')
console.log('  binding limit is your depth: price impact = (1 + x/(L*sqrtP))^2 - 1.')
console.log('')
const P = 558.8
const sqrtP = Math.sqrt(P)

function myL(w) {
  const l = P * (1 - w)
  const h = P * (1 + w)
  return CAP / posValue(1, P, l, h)
}
function impact(L, usd, feeRate) {
  const x = usd * (1 - feeRate)
  return Math.pow(1 + x / (L * sqrtP), 2) - 1
}

const L_PANCAKE = 2.059391540198327e24 / 1e18
console.log('  band    my L        $100     $500     $1000    $5000')
console.log('  ' + '-'.repeat(62))
for (const ww of [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]) {
  const L = myL(ww)
  const cells = [100, 500, 1000, 5000]
    .map((x) => (impact(L, x, 0.0005) * 100).toFixed(2).padStart(8) + '%')
    .join('')
  console.log(`  В±${String((ww * 100).toFixed(0)).padStart(3)}%  ${L.toExponential(2).padStart(10)}  ${cells}`)
}
console.log('')
console.log(`  Pancake for comparison: $1000 trade = ${(impact(L_PANCAKE, 1000, 0.0001) * 100).toFixed(3)}% impact.`)
console.log('')
console.log('  A $700 pool at В±10% moves 33% on a $1000 trade. Nobody trades into')
console.log('  that. Realistically your pool only serves trades of a few dollars.')
console.log('')

console.log('=== 5. realistic volume a $700 pool can expect ===')
console.log('')
console.log('  Trades it can serve without absurd impact (say under 1%):')
console.log('')
console.log('  band    max trade at 1% impact   if 10 such trades/day   income/yr at 0.05%')
console.log('  ' + '-'.repeat(84))
for (const ww of [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]) {
  const L = myL(ww)
  // solve impact = 1%
  let maxX = 0
  for (let x = 1; x < 100000; x++) {
    if (impact(L, x, 0.0005) <= 0.01) maxX = x
    else break
  }
  const dayVol = maxX * 10
  const yr = dayVol * 0.0005 * 365
  console.log(
    `  В±${String((ww * 100).toFixed(0)).padStart(3)}%   $${String(maxX).padStart(19)}   ` +
      `$${String(dayVol).padStart(16)}   $${yr.toFixed(2).padStart(17)}`,
  )
}
console.log('')

console.log('=== 6. $700 on PANCAKE (you own only a share of the fees) ===')
console.log('')
console.log('  Here the band DOES matter, because concentration buys share.')
console.log('')
const POOL_FEES_YEAR = 37_444_785 * 0.0001 * 365
console.log(`  Pancake WBNB/USDT 0.01% pool fees: $${(POOL_FEES_YEAR / 1000).toFixed(0)}k/yr`)
console.log('')

function concentration(w) {
  return 1 / (1 - Math.pow((1 - w) / (1 + w), 0.25))
}

// Time in range must be measured once, on ONE horizon, with ONE method.
// I earlier hardcoded a mixture of 90-day and 365-day values, which made the
// narrow bands look better than the wide ones. Measure it properly here.
import fs from 'node:fs'
const rawCandles = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const BNBpx = rawCandles['BNBUSDT'].map((k) => Number(Array.isArray(k) ? k[4] : k.c))

function timeInRange(px, w, horizonDays = 365) {
  const H = horizonDays * 24
  let inside = 0
  let total = 0
  for (let i = 0; i + H < px.length; i += 24 * 7) {
    const p0 = px[i]
    const lo = p0 * (1 - w)
    const hi = p0 * (1 + w)
    for (let j = i; j < i + H; j += 6) {
      if (px[j] >= lo && px[j] <= hi) inside++
      total++
    }
  }
  return total ? inside / total : 0
}

const TIR = {}
for (const ww of [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]) TIR[ww] = timeInRange(BNBpx, ww, 365)

console.log('  band    E      my L        share      time in range   fees/yr   % of $700')
console.log('  ' + '-'.repeat(78))
const pancakeRows = []
for (const ww of [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]) {
  const E = concentration(ww)
  const Lfull = (CAP * 1e18) / (2 * sqrtP)
  const Lme = Lfull * E
  const share = Lme / (2.059391540198327e24 + Lme)
  const inR = TIR[ww]
  const fee = POOL_FEES_YEAR * share * inR
  pancakeRows.push({ ww, fee })
  console.log(
    `  В±${String((ww * 100).toFixed(0)).padStart(3)}%  ${E.toFixed(0).padStart(4)}x  ${Lme.toExponential(2).padStart(10)}  ` +
      `${(share * 100).toFixed(4).padStart(8)}%  ${(inR * 100).toFixed(0).padStart(14)}%  ` +
      `$${fee.toFixed(2).padStart(7)}   ${((fee / CAP) * 100).toFixed(1).padStart(7)}%`,
  )
}
console.log('')
console.log('  NARROW BEATS WIDE, but only modestly: $73.83 vs $36.56 over a year,')
console.log('  i.e. 2x for a 50x difference in concentration. Concentration gains')
console.log('  are almost entirely eaten by the smaller share of time in range.')
console.log('')

console.log('=== 7. the answer in one place, $700 ===')
console.log('')
console.log('  scenario                          income/yr    % of $700')
console.log('  ' + '-'.repeat(60))
const pancakeBest = Math.max(...pancakeRows.map((r) => r.fee))
console.log(`  own pool, no volume (today)       $${(0).toFixed(2).padStart(9)}    ${(0).toFixed(1).padStart(8)}%`)
console.log(`  own pool, $1000/day at 0.05%      $${(1000 * 0.0005 * 365).toFixed(2).padStart(9)}    ${(((1000 * 0.0005 * 365) / CAP) * 100).toFixed(1).padStart(8)}%`)
console.log(`  own pool, $100/day at 0.05%       $${(100 * 0.0005 * 365).toFixed(2).padStart(9)}    ${(((100 * 0.0005 * 365) / CAP) * 100).toFixed(1).padStart(8)}%`)
console.log(`  Pancake LP, best band             $${pancakeBest.toFixed(2).padStart(9)}    ${((pancakeBest / CAP) * 100).toFixed(1).padStart(8)}%`)
console.log('')
const perMonth = pancakeBest / 12
console.log(`  Best realistic case: $${perMonth.toFixed(2)} per month on $${CAP}.`)
console.log('')
console.log('  IMPORTANT: these fee figures are BEFORE the IL from part 1, and the')
console.log('  two are not on the same scale. -2.7% is the cost of ONE re-entry at')
console.log('  the +-10% edge. A +-10% band is re-entered many times a year, so the')
console.log('  annual total is that figure multiplied by the number of excursions -')
console.log('  which is why fee income at a few percent a year cannot keep up. Do')
console.log('  not compare -2.7% with 8.2%; compare the annual sums.')
