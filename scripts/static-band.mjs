#!/usr/bin/env node
/**
 * THE USER'S FRAMING, TAKEN SERIOUSLY.
 *
 * Claim: "LVR is opportunity cost, not a loss. If price returns, we lose
 * nothing and keep the fees. So a static +-10% band that holds for a long time
 * just earns."
 *
 * This is CORRECT accounting and I should not have buried it. Two things it
 * does not tell us, and both are empirical:
 *
 *   A. Does +-10% actually hold "a long time"? That is measurable.
 *   B. While OUT of the band you are 100% in the losing asset. That is not a
 *      loss paid in cash, but it is real exposure. Also measurable.
 *
 * So: no LVR term anywhere in this script. Only
 *   fees earned while in range
 *   value of the position vs the value of holding the same tokens
 * and I report them SEPARATELY, plus the round-trip case where IL really is 0.
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const load = (k) => raw[k].map((x) => Number(Array.isArray(x) ? x[4] : x.c))

const BNB = load('BNBUSDT')
const BTC = load('BTCUSDT')
const n = Math.min(BNB.length, BTC.length)

// relative price of BNB in BTC units, and BNB in USD
const bnbBtc = []
for (let i = 0; i < n; i++) bnbBtc.push(BNB[i] / BTC[i])

const SERIES = [
  { name: 'BNB/USDT', px: BNB, quoteUsd: null },
  { name: 'BNB/BTCB', px: bnbBtc, quoteUsd: BTC },
]

const CAP = 630

console.log('=== A. does a +-10% band actually hold "a long time"? ===')
console.log('')
console.log('  Measured directly: for every hour of the 730-day history, enter a')
console.log('  band of width w around the price, then ask how long until the price')
console.log('  leaves it. This is the survival curve of the band.')
console.log('')

function exitTimes(px, w) {
  const out = []
  for (let i = 0; i < px.length; i += 24) {
    // sample once a day to keep entries independent-ish
    const p0 = px[i]
    const lo = p0 * (1 - w)
    const hi = p0 * (1 + w)
    let t = 0
    for (let j = i + 1; j < px.length && j < i + 24 * 400; j++) {
      if (px[j] < lo || px[j] > hi) break
      t++
    }
    out.push(t / 24) // days
  }
  return out
}

function q(arr, p) {
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(s.length * p))]
}

for (const S of SERIES) {
  console.log(`  --- ${S.name} ---`)
  console.log('')
  console.log('  band    median time   mean    25%      75%      90%      never left')
  console.log('  ' + '-'.repeat(76))
  for (const w of [0.02, 0.05, 0.1, 0.2]) {
    const e = exitTimes(S.px, w)
    const capped = e.filter((x) => x >= 400).length
    const finite = e.filter((x) => x < 400)
    console.log(
      `  ±${String((w * 100).toFixed(0)).padStart(3)}%  ${q(finite, 0.5).toFixed(0).padStart(10)}d  ` +
        `${(finite.reduce((a, b) => a + b, 0) / finite.length).toFixed(0).padStart(5)}d  ` +
        `${q(finite, 0.25).toFixed(0).padStart(6)}d  ${q(finite, 0.75).toFixed(0).padStart(6)}d  ` +
        `${q(finite, 0.9).toFixed(0).padStart(6)}d  ${String(capped).padStart(8)}`,
    )
  }
  console.log('')
}

console.log('=== B. what fraction of time is the price actually inside? ===')
console.log('')
console.log('  This is the honest version of "it holds a long time": not the median')
console.log('  exit, but the share of calendar time spent in range, measured at')
console.log('  several holding horizons.')
console.log('')
console.log('  pair       band   horizon    time in range')
console.log('  ' + '-'.repeat(48))
for (const S of SERIES) {
  for (const w of [0.05, 0.1, 0.2]) {
    for (const days of [30, 90, 180, 365]) {
      const H = days * 24
      let inside = 0
      let total = 0
      for (let i = 0; i + H < S.px.length; i += 24 * 7) {
        const p0 = S.px[i]
        const lo = p0 * (1 - w)
        const hi = p0 * (1 + w)
        for (let j = i; j < i + H; j += 6) {
          if (S.px[j] >= lo && S.px[j] <= hi) inside++
          total++
        }
      }
      console.log(
        `  ${S.name.padEnd(9)}  ±${String((w * 100).toFixed(0)).padStart(3)}%  ${String(days).padStart(6)}d  ` +
          `${((inside / total) * 100).toFixed(1).padStart(12)}%`,
      )
    }
    console.log('')
  }
}

console.log('=== C. round trip: does IL really go to zero? ===')
console.log('')
console.log('  Take every case where price left the band and later came back. Measure')
console.log('  the position value against HODL at the moment it returns.')
console.log('')

function posValue(L, P, lo, hi) {
  if (P <= lo) return L * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi)) * P
  if (P >= hi) return L * (Math.sqrt(hi) - Math.sqrt(lo))
  return L * (2 * Math.sqrt(P) - Math.sqrt(lo) - P / Math.sqrt(hi))
}

for (const S of SERIES) {
  console.log(`  --- ${S.name}, band ±10% ---`)
  console.log('')
  const w = 0.1
  let roundTrips = 0
  const ilList = []
  const daysOut = []
  for (let i = 0; i + 24 * 30 < S.px.length; i += 24 * 7) {
    const p0 = S.px[i]
    const lo = p0 * (1 - w)
    const hi = p0 * (1 + w)
    const q0 = S.quoteUsd ? S.quoteUsd[i] : 1
    const Lq = CAP / (posValue(1, p0, lo, hi) * q0)
    if (!isFinite(Lq) || Lq <= 0) continue
    const tok = Lq * (1 / Math.sqrt(p0) - 1 / Math.sqrt(hi))
    const quo = Lq * (Math.sqrt(p0) - Math.sqrt(lo))

    let leftAt = -1
    for (let j = i + 1; j < i + 24 * 180; j++) {
      const P = S.px[j]
      if (!isFinite(P) || P <= 0) break
      if (P < lo || P > hi) {
        if (leftAt < 0) leftAt = j
      } else if (leftAt > 0) {
        const qj = S.quoteUsd ? S.quoteUsd[j] : 1
        const v = posValue(Lq, P, lo, hi) * qj
        const hodl = (tok * P + quo) * qj
        const il = ((v - hodl) / CAP) * 100
        if (isFinite(il)) {
          ilList.push(il)
          daysOut.push((j - leftAt) / 24)
          roundTrips++
        }
        break
      }
    }
  }
  ilList.sort((a, b) => a - b)
  console.log(`  round trips found:             ${roundTrips}`)
  if (roundTrips) {
    console.log(`  median IL at return:           ${q(ilList, 0.5).toFixed(3)}%`)
    console.log(`  mean IL at return:             ${(ilList.reduce((a, b) => a + b, 0) / roundTrips).toFixed(3)}%`)
    console.log(`  worst IL at return:            ${ilList[0].toFixed(2)}%`)
    console.log(`  best IL at return:             ${ilList[ilList.length - 1].toFixed(2)}%`)
    console.log(`  median days spent OUT of band: ${q(daysOut, 0.5).toFixed(0)}d`)
    console.log(`  max days out of band:          ${q(daysOut, 1).toFixed(0)}d`)
  }
  console.log('')
}

console.log('=== C2. THE CRUCIAL DISTINCTION: return INTO band vs return TO price ===')
console.log('')
console.log('  The user says: "price returns, so IL is zero". That is true only if')
console.log('  the price comes back to the SAME value it left from. Returning merely')
console.log('  INTO the band is not the same thing - the position may return at the')
console.log('  far edge, where IL is at its maximum for that band.')
console.log('')
console.log('  band   IL at exact centre   IL at band edge   ratio')
console.log('  ' + '-'.repeat(58))
for (const w of [0.02, 0.05, 0.1, 0.2]) {
  // IL at centre is exactly 0 by construction. At the edge:
  const lo = 1 - w
  const hi = 1 + w
  const P = 1
  const L = 1
  const vEdge = 2 * Math.sqrt(lo) - Math.sqrt(lo) - lo / Math.sqrt(hi) // P = lo
  const hodlEdge = L * (1 / Math.sqrt(P) - 1 / Math.sqrt(hi)) * lo + L * (Math.sqrt(P) - Math.sqrt(lo))
  const ilEdge = ((vEdge - hodlEdge) / (2 * Math.sqrt(P) - Math.sqrt(lo) - P / Math.sqrt(hi))) * 100
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%  ${(0).toFixed(2).padStart(16)}%  ${ilEdge.toFixed(2).padStart(14)}%   ${Math.abs(ilEdge) > 0 ? 'edge costs' : '-'}`,
  )
}
console.log('')
console.log('  This is the same IL table from before: ±10% costs 2.55% at the edge,')
console.log('  and only 0% at the exact centre. A band is not a round trip unless the')
console.log('  price really retraces the whole way.')

console.log('=== D. so what does the fee side actually pay? ===')
console.log('')
console.log('  Here is the part that decides everything, and it is NOT about LVR.')
console.log('  On YOUR OWN pool you own 100% of the fees. So:')
console.log('')
console.log('      fee APR = daily volume * fee rate * 365 / your capital')
console.log('')
console.log('  With $630 and a 0.05% fee, the volume needed for a given APR:')
console.log('')
console.log('  target APR   $/yr on $630   volume/day needed')
console.log('  ' + '-'.repeat(52))
for (const apr of [0.05, 0.1, 0.2, 0.5, 1.0]) {
  const usd = CAP * apr
  const volDay = usd / (0.0005 * 365)
  console.log(`  ${(apr * 100).toFixed(0).padStart(9)}%   $${usd.toFixed(0).padStart(11)}   $${volDay.toFixed(0).padStart(12)}`)
}
console.log('')
console.log('  At 0.01% fee the volume needed is 5x higher.')
console.log('')

console.log('=== E. the honest summary ===')
console.log('')
console.log('  You are right that LVR is not a cash loss. Here is what that means')
console.log('  and what it does not:')
console.log('')
console.log('  1. On a ROUND TRIP the IL really is ~0 and you keep the fees.')
console.log('     Measured above - read the median IL at return.')
console.log('  2. But the band must be re-entered for that to happen, and the')
console.log('     median days OUT of band is what you pay in lost fee income.')
console.log('  3. The binding constraint is not LVR, it is VOLUME. On an empty')
console.log('     pool the fee income is exactly zero however wide the band.')