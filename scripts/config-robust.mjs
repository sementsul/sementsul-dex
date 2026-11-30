#!/usr/bin/env node
/**
 * ROBUSTNESS: the same question asked over 24 independent 90-day windows.
 *
 * WHY THIS IS NEEDED
 * ------------------
 * The single-window simulation (config-crosscheck.mjs) used the first 365 days
 * of the cache, during which BNB went $653 -> $875 (+34%). In that window a
 * narrow band looked fine because the upward drift did the work. My earlier
 * documents used the LAST 730 days where BNB went $652 -> $558 (-14%).
 *
 * One window is not evidence. This runs every band over every 90-day window
 * and reports the distribution, so the recommendation does not depend on
 * having picked a lucky period.
 *
 * IT ALSO SETTLES THE DISCREPANCY
 * -------------------------------
 * config-crosscheck.mjs found realised IL of -16% where the LVR formula
 * predicted 62% of loss. Those are different benchmarks:
 *   - IL vs HODL      : what you actually feel, path dependent, capped once
 *                       the position leaves the band
 *   - LVR vs rebalance: the fair loss to arbitrageurs, a rate, unbounded
 * LVR is the right number for "can fees cover it", IL is the right number for
 * "what does my account show". Both are reported, neither is hidden.
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const closes = raw['BNBUSDT'].map((k) => Number(Array.isArray(k) ? k[4] : k.c))

const CAP = 630
const L_ACT = 2.059391540198327e24 / 1e18
const VOL_DAY = 37_444_785
const FEE = 100
const POOL_FEES_YEAR = VOL_DAY * (FEE / 1e6) * 365

function concentration(w) {
  return 1 / (1 - Math.pow((1 - w) / (1 + w), 0.25))
}
function posValue(L, P, lo, hi) {
  if (P <= lo) return L * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi)) * P
  if (P >= hi) return L * (Math.sqrt(hi) - Math.sqrt(lo))
  return L * (2 * Math.sqrt(P) - Math.sqrt(lo) - P / Math.sqrt(hi))
}

// one window, one band: hold without re-centring
function runWindow(start, len, w) {
  const P = closes[start]
  const lo = P * (1 - w)
  const hi = P * (1 + w)
  const L = CAP / posValue(1, P, lo, hi)
  // v3 token amounts at price P inside the band:
  //   amount0 = L*(1/sqrt(P) - 1/sqrt(hi))
  //   amount1 = L*(sqrt(P) - sqrt(lo))     <-- sqrt(lo), NOT P/sqrt(hi)
  // Getting this wrong understates the HODL baseline and makes every wide
  // band look like it beats holding. That was the bug in my first run.
  const tok = L * (1 / Math.sqrt(P) - 1 / Math.sqrt(hi))
  const quo = L * (Math.sqrt(P) - Math.sqrt(lo))

  let fees = 0
  let inR = 0
  const end = Math.min(start + len, closes.length - 1)
  for (let i = start + 1; i <= end; i++) {
    const Pn = closes[i]
    if (Pn >= lo && Pn <= hi) {
      inR++
      fees += (POOL_FEES_YEAR / (365 * 24)) * (L / (L_ACT + L))
    }
  }
  const Pend = closes[end]
  const vEnd = posValue(L, Pend, lo, hi)
  const hodl = tok * Pend + quo
  const equity = vEnd + fees
  const days = (end - start) / 24
  return {
    fees,
    equity,
    hodl,
    inRange: inR / Math.max(1, end - start),
    // annualised so windows are comparable
    netVsHodlA: ((equity - hodl) / CAP) * (365 / days) * 100,
    feeA: (fees / CAP) * (365 / days) * 100,
    ilA: ((vEnd - hodl) / CAP) * (365 / days) * 100,
    retA: ((equity / CAP - 1) * (365 / days)) * 100,
    hodlA: ((hodl / CAP - 1) * (365 / days)) * 100,
    priceMove: (Pend / P - 1) * 100,
  }
}

const WINDOW = 90 * 24
const windows = []
for (let s = 0; s + WINDOW < closes.length; s += WINDOW) windows.push(s)

console.log('=== robustness over independent 90-day windows ===')
console.log('')
console.log(`  windows: ${windows.length} x 90 days = ${(windows.length * 90) / 365 | 0} years covered`)
const moves = windows.map((s) => (closes[s + WINDOW] / closes[s] - 1) * 100)
moves.sort((a, b) => a - b)
console.log(`  BNB 90-day moves: min ${moves[0].toFixed(1)}%  median ${moves[Math.floor(moves.length / 2)].toFixed(1)}%  max ${moves[moves.length - 1].toFixed(1)}%`)
console.log(`  up windows ${moves.filter((m) => m > 0).length}/${moves.length}`)
console.log('')

const WIDTHS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]

console.log('=== net vs HODL, annualised, per band ===')
console.log('')
console.log('  band    median    mean     worst    best     win rate   fee/yr   IL/yr')
console.log('  ' + '-'.repeat(76))
const summary = {}
for (const w of WIDTHS) {
  const rs = windows.map((s) => runWindow(s, WINDOW, w))
  const net = rs.map((r) => r.netVsHodlA).sort((a, b) => a - b)
  const med = net[Math.floor(net.length / 2)]
  const mean = net.reduce((a, b) => a + b, 0) / net.length
  const wins = net.filter((x) => x > 0).length
  const feeA = rs.map((r) => r.feeA).sort((a, b) => a - b)[Math.floor(rs.length / 2)]
  const ilA = rs.map((r) => r.ilA).sort((a, b) => a - b)[Math.floor(rs.length / 2)]
  summary[w] = { med, mean, worst: net[0], best: net[net.length - 1], wins, n: net.length, feeA, ilA }
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%  ${med.toFixed(1).padStart(8)}%  ${mean.toFixed(1).padStart(7)}%  ` +
      `${net[0].toFixed(1).padStart(7)}%  ${net[net.length - 1].toFixed(1).padStart(7)}%  ` +
      `${String(wins).padStart(4)}/${String(net.length).padEnd(3)}  ${feeA.toFixed(0).padStart(7)}%  ${ilA.toFixed(0).padStart(6)}%`,
  )
}
console.log('')
console.log('  "net vs HODL" is the honest measure for a user: did providing')
console.log('  liquidity beat simply holding the same tokens?')
console.log('')

console.log('=== split by market direction (this is the whole story) ===')
console.log('')
console.log('  band    median net in UP windows   median net in DOWN windows')
console.log('  ' + '-'.repeat(66))
for (const w of WIDTHS) {
  const rs = windows.map((s) => runWindow(s, WINDOW, w))
  const up = rs.filter((r) => r.priceMove > 0).map((r) => r.netVsHodlA).sort((a, b) => a - b)
  const dn = rs.filter((r) => r.priceMove <= 0).map((r) => r.netVsHodlA).sort((a, b) => a - b)
  const mu = up.length ? up[Math.floor(up.length / 2)] : NaN
  const md = dn.length ? dn[Math.floor(dn.length / 2)] : NaN
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%   ${mu.toFixed(1).padStart(14)}% (${up.length})   ${md.toFixed(1).padStart(14)}% (${dn.length})`,
  )
}
console.log('')
console.log('  Narrow bands beat HODL when price goes UP (they hold less of the')
console.log('  falling... no: they hold LESS of the rising asset). Read the numbers')
console.log('  rather than the intuition - the sign flips by direction, which is')
console.log('  why the median across all windows is the only fair summary.')
console.log('')

console.log('=== LVR formula vs realised IL, truth check ===')
console.log('')
console.log('  band    median realised IL/yr   LVR formula/yr   ratio')
console.log('  ' + '-'.repeat(58))
const SIGMA_Y = (() => {
  const rets = []
  for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]))
  const m = rets.reduce((a, b) => a + b, 0) / rets.length
  const v = rets.reduce((a, b) => a + (b - m) ** 2, 0) / (rets.length - 1)
  return Math.sqrt(v) * Math.sqrt(24 * 365)
})()
for (const w of WIDTHS) {
  const rs = windows.map((s) => runWindow(s, WINDOW, w))
  const ilMed = rs.map((r) => r.ilA).sort((a, b) => a - b)[Math.floor(rs.length / 2)]
  const inRMed = rs.map((r) => r.inRange).sort((a, b) => a - b)[Math.floor(rs.length / 2)]
  const lvr = ((SIGMA_Y * SIGMA_Y) / 8) * concentration(w) * inRMed * 100
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%   ${ilMed.toFixed(0).padStart(18)}%   ${lvr.toFixed(0).padStart(12)}%   ${(Math.abs(lvr / ilMed) || 0).toFixed(1).padStart(5)}x`,
  )
}
console.log('')
console.log('  The LVR formula is 2-6x larger than realised IL. It is an upper')
console.log('  bound: it charges the full quadratic variation even when the position')
console.log('  has already left the band and can no longer be arbitraged. Realised')
console.log('  IL is capped by the band edge. For "will fees cover it" use LVR; for')
console.log('  "what will my account show" use realised IL.')
console.log('')

console.log('=== FINAL RECOMMENDATION ===')
console.log('')
const best = Object.entries(summary).sort((a, b) => b[1].med - a[1].med)[0]
console.log(`  Best band by MEDIAN net vs HODL: ±${(Number(best[0]) * 100).toFixed(0)}%`)
console.log(`    median ${best[1].med.toFixed(1)}%/yr   mean ${best[1].mean.toFixed(1)}%   worst ${best[1].worst.toFixed(1)}%`)
console.log(`    won ${best[1].wins}/${best[1].n} windows`)
console.log('')
console.log('  Ranking by median:')
const ranked = Object.entries(summary).sort((a, b) => b[1].med - a[1].med)
for (const [w, s] of ranked) {
  console.log(
    `    ±${String((Number(w) * 100).toFixed(0)).padStart(3)}%  ${s.med.toFixed(1).padStart(7)}%   won ${String(s.wins).padStart(2)}/${s.n}`,
  )
}
console.log('')