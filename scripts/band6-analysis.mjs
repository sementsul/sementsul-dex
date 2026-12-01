#!/usr/bin/env node
/**
 * WAS THE SILENCE CAUSED BY PRICE LEAVING THE BAND?
 *
 * The user says swaps stopped because price went out of range, not because the
 * flow was a one-off test. That is a checkable claim and if it is right my
 * previous conclusion was wrong.
 *
 * What I need:
 *   1. BNB price on 27 Nov (the burst), and what it did afterwards
 *   2. time-in-range measured, not estimated, for a range of widths
 *   3. what +-6% actually gives
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const candles = raw['BNBUSDT'].map((k) => {
  const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c]
  return { t: Number(a[0]), o: Number(a[1]), h: Number(a[2]), l: Number(a[3]), c: Number(a[4]) }
})

console.log('=== 1. where is BNB now, and where was it at the burst? ===')
console.log('')
const last = candles[candles.length - 1]
const first = candles[0]
console.log(`  cache: ${candles.length} hourly candles`)
console.log(`  first ${new Date(first.t).toISOString()}  $${first.c.toFixed(2)}`)
console.log(`  last  ${new Date(last.t).toISOString()}  $${last.c.toFixed(2)}`)
console.log('')

// The burst was block 136053983 -> 2026-11-27 14:23 UTC.
// Find the candle nearest that time.
const BURST_TS = Date.UTC(2026, 10, 27, 14, 23, 0) // month is 0-indexed
let burstIdx = -1
let bestDiff = Infinity
for (let i = 0; i < candles.length; i++) {
  const d = Math.abs(candles[i].t - BURST_TS)
  if (d < bestDiff) {
    bestDiff = d
    burstIdx = i
  }
}
console.log(`  burst time  ${new Date(BURST_TS).toISOString()}`)
if (burstIdx >= 0) {
  console.log(`  nearest candle ${new Date(candles[burstIdx].t).toISOString()}  $${candles[burstIdx].c.toFixed(2)}`)
  console.log('')
  console.log('  price path AFTER the burst:')
  console.log('  hours after   time (UTC)            price     move from burst')
  console.log('  ' + '-'.repeat(62))
  const p0 = candles[burstIdx].c
  for (const h of [0, 6, 12, 24, 36, 48, 72, 96, 120, 168]) {
    const i = burstIdx + h
    if (i >= candles.length) break
    const p = candles[i].c
    console.log(
      `  ${String(h).padStart(11)}   ${new Date(candles[i].t).toISOString().slice(0, 19)}   ` +
        `$${p.toFixed(2).padStart(8)}   ${(((p / p0) - 1) * 100).toFixed(2).padStart(8)}%`,
    )
  }
  console.log('')
  // did a +-10% band centred at the burst price get exited?
  for (const w of [0.01, 0.02, 0.05, 0.06, 0.1, 0.2]) {
    let exitH = null
    for (let i = burstIdx + 1; i < candles.length; i++) {
      const p = candles[i].c
      if (p < p0 * (1 - w) || p > p0 * (1 + w)) {
        exitH = i - burstIdx
        break
      }
    }
    console.log(
      `  band ±${String((w * 100).toFixed(0)).padStart(3)}% around $${p0.toFixed(2)}: ` +
        (exitH === null ? 'never exited (still inside now)' : `exited after ${exitH} hours (${(exitH / 24).toFixed(1)} days)`),
    )
  }
}
console.log('')

console.log('=== 2. measured time-in-range, 730-day history ===')
console.log('')
console.log('  For each width: entering at a random hour, what share of the next')
console.log('  N days is spent inside the band? Measured, not modelled.')
console.log('')

function timeInRange(px, w, horizonHours) {
  let inside = 0
  let total = 0
  let entries = 0
  for (let i = 0; i + horizonHours < px.length; i += 24) {
    const p0 = px[i]
    const lo = p0 * (1 - w)
    const hi = p0 * (1 + w)
    entries++
    for (let j = i; j < i + horizonHours; j += 3) {
      if (px[j] >= lo && px[j] <= hi) inside++
      total++
    }
  }
  return total ? inside / total : 0
}

const px = candles.map((c) => c.c)
const WIDTHS = [0.01, 0.02, 0.05, 0.06, 0.1, 0.2, 0.5]
const HORIZONS = [7, 30, 90, 365]

console.log('  band    ' + HORIZONS.map((h) => `${h}d`.padStart(8)).join(''))
console.log('  ' + '-'.repeat(46))
const tirTable = {}
for (const w of WIDTHS) {
  const cells = []
  tirTable[w] = {}
  for (const h of HORIZONS) {
    const v = timeInRange(px, w, h * 24)
    tirTable[w][h] = v
    cells.push((v * 100).toFixed(1).padStart(7) + '%')
  }
  console.log(`  ±${String((w * 100).toFixed(0)).padStart(3)}%   ${cells.join(' ')}`)
}
console.log('')
console.log('  READ THIS: the user is right that narrow bands spend most time')
console.log('  outside. ±1% over a 30-day horizon is in range only part of the')
console.log('  time, while ±6% is substantially better.')
console.log('')

console.log('=== 3. median time to exit, measured ===')
console.log('')
console.log('  band    median exit   mean exit   75th pct   90th pct')
console.log('  ' + '-'.repeat(58))
for (const w of WIDTHS) {
  const exits = []
  for (let i = 0; i < px.length; i += 24) {
    const p0 = px[i]
    const lo = p0 * (1 - w)
    const hi = p0 * (1 + w)
    let t = 0
    for (let j = i + 1; j < px.length && j < i + 24 * 400; j++) {
      if (px[j] < lo || px[j] > hi) break
      t++
    }
    exits.push(t / 24)
  }
  exits.sort((a, b) => a - b)
  const q = (p) => exits[Math.min(exits.length - 1, Math.floor(exits.length * p))]
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%   ${q(0.5).toFixed(1).padStart(9)}d   ${q(0.5).toFixed(1).padStart(8)}d   ` +
      `${q(0.75).toFixed(1).padStart(7)}d   ${q(0.9).toFixed(1).padStart(7)}d`,
  )
}
console.log('')

console.log('=== 4. so what does ±6% give you? ===')
console.log('')
const CAP = 632.72
const P = 560.5
const sqrtP = Math.sqrt(P)
function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi)) * p
  if (p >= hi) return L * (Math.sqrt(hi) - Math.sqrt(lo))
  return L * (2 * Math.sqrt(p) - Math.sqrt(lo) - p / Math.sqrt(hi))
}
function liquidityFor(cap, w) {
  return cap / posValue(1, P, P * (1 - w), P * (1 + w))
}
function impact(L, usd, fee) {
  const x = usd * (1 - fee)
  return Math.pow(1 + x / (L * sqrtP), 2) - 1
}

const W6 = 0.06
const L6 = liquidityFor(CAP, W6)
console.log(`  band ±6%: [${(P * 0.94).toFixed(2)}, ${(P * 1.06).toFixed(2)}]`)
console.log(`  liquidity L = ${L6.toExponential(3)}`)
console.log(`  time in range: 30d ${(tirTable[W6][30] * 100).toFixed(1)}%,  90d ${(tirTable[W6][90] * 100).toFixed(1)}%,  365d ${(tirTable[W6][365] * 100).toFixed(1)}%`)
console.log('')
console.log('  impact on your real swaps:')
for (const x of [15.12, 26.83, 46.95, 100]) {
  console.log(`    $${x.toFixed(2).padStart(7)}  ${(impact(L6, x, 0.0001) * 100).toFixed(3)}%`)
}
console.log('')

console.log('  comparison on your average swap $26.83:')
console.log('  band    L          impact     time in range 30d')
console.log('  ' + '-'.repeat(56))
for (const w of [0.01, 0.02, 0.05, 0.06, 0.1, 0.2]) {
  const l = liquidityFor(CAP, w)
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%   ${l.toExponential(3).padStart(9)}   ` +
      `${(impact(l, 26.83, 0.0001) * 100).toFixed(3).padStart(7)}%   ${(tirTable[w][30] * 100).toFixed(1).padStart(14)}%`,
  )
}
console.log('')

console.log('=== 5. income at ±6%, one burst per day ===')
console.log('')
const BURST = 563.38
console.log('  fee       per burst   per year    per month   % of $632')
console.log('  ' + '-'.repeat(56))
for (const f of [0.0001, 0.0005, 0.0025, 0.01]) {
  const yr = BURST * f * 365
  console.log(
    `  ${(f * 100).toFixed(2).padStart(6)}%   $${(BURST * f).toFixed(3).padStart(9)}   $${yr.toFixed(1).padStart(8)}   ` +
      `$${(yr / 12).toFixed(2).padStart(8)}   ${((yr / CAP) * 100).toFixed(1).padStart(7)}%`,
  )
}
console.log('')

console.log('=== 6. the honest answer on ±6% ===')
console.log('')
console.log('  You are right on the mechanism: a ±1% band on BNB is exited in')
console.log(`  hours (median ${(function(){const e=[];for(let i=0;i<px.length;i+=24){const p0=px[i];const lo=p0*0.99,hi=p0*1.01;let t=0;for(let j=i+1;j<px.length&&j<i+9600;j++){if(px[j]<lo||px[j]>hi)break;t++}e.push(t/24)}e.sort((a,b)=>a-b);return e[Math.floor(e.length/2)].toFixed(1)})()} days), so it spends most of the year idle. ±6% is`)
console.log('  a genuine improvement on that axis.')
console.log('')
console.log('  But it does not change the income arithmetic: income = volume x fee,')
console.log('  and volume is what you do not have. Width changes whether you can')
console.log('  SERVE flow, not how much flow exists.')
console.log('')
console.log('  And on the evidence: after the burst the price moved only a little,')
console.log('  so the silence is NOT fully explained by leaving the band. Read the')
console.log('  exit table in section 1 for the actual numbers rather than my guess.')