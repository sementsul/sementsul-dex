// WBNB/USDT: what ladder design actually works?
//
// Previous version had a broken repositioning model (it showed IL FALLING
// when repositioning more often, which is backwards: staying in range means
// realising the divergence loss continuously). This version closes the
// position to USD on each reposition and reopens, so IL is always measured
// against holding the ORIGINAL tokens. That is the honest comparison.
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }) })

const BASE = 'https://api.binance.com'
async function kl(symbol, pages = 3, limit = 1000) {
  let all = [], end = Date.now()
  for (let p = 0; p < pages; p++) {
    const r = await fetch(`${BASE}/api/v3/klines?symbol=${symbol}&interval=1d&limit=${limit}&endTime=${end}`)
    if (!r.ok) return []
    const j = await r.json()
    if (!j.length) break
    all = j.map((k) => ({ t: k[0], close: +k[4] })).concat(all)
    end = j[0][0] - 1
    if (j.length < limit) break
  }
  const s = new Set()
  return all.filter((x) => (s.has(x.t) ? false : (s.add(x.t), true)))
}
const std = (a) => {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1))
}

const raw = await kl('BNBUSDT')
const P = raw.map((x) => x.close)
const LOG = P.slice(1).map((v, i) => Math.log(v / P[i]))
const SD = std(LOG)
const SY = SD * Math.sqrt(365)
const EABS = LOG.reduce((s, v) => s + Math.abs(v), 0) / LOG.length

console.log('=== WBNB/USDT ===')
console.log(`  ${P.length} days   sigma_day ${(SD * 100).toFixed(3)}%   sigma_yr ${(SY * 100).toFixed(1)}%`)
console.log(`  mean |daily move| ${(EABS * 100).toFixed(3)}%   last $${P[P.length - 1].toFixed(2)}`)

// ---- exact V3 math ----
function Liq(C, p0, a, b) {
  if (p0 <= a) return C / (p0 * (1 / Math.sqrt(a) - 1 / Math.sqrt(b)))
  if (p0 >= b) return C / (Math.sqrt(b) - Math.sqrt(a))
  return C / (2 * Math.sqrt(p0) - Math.sqrt(a) - p0 / Math.sqrt(b))
}
function amts(L, p, a, b) {
  if (p <= a) return { x: L * (1 / Math.sqrt(a) - 1 / Math.sqrt(b)), y: 0 }
  if (p >= b) return { x: 0, y: L * (Math.sqrt(b) - Math.sqrt(a)) }
  return { x: L * (1 / Math.sqrt(p) - 1 / Math.sqrt(b)), y: L * (Math.sqrt(p) - Math.sqrt(a)) }
}
function val(L, p, a, b) {
  if (p <= a) return L * (1 / Math.sqrt(a) - 1 / Math.sqrt(b)) * p
  if (p >= b) return L * (Math.sqrt(b) - Math.sqrt(a))
  return L * (2 * Math.sqrt(p) - Math.sqrt(a) - p / Math.sqrt(b))
}
function depth(L, p, a, b) {
  if (p <= a || p >= b) return 0
  const down = L * (1 / Math.sqrt(p * 0.99) - 1 / Math.sqrt(p)) * p
  const up = L * (Math.sqrt(p * 1.01) - Math.sqrt(p)) * p
  return (down + up) / 2
}

// ---- one path: rungs at fixed offsets from the entry, optional re-centring ----
// Returns {fees, il} in USD for a $CAP deposit over W days.
function run(P, rungs, CAP, recenterDays) {
  const W = 30
  const out = []
  for (let i = 0; i + W < P.length; i++) {
    const p0 = P[i]
    let fees = 0
    // open positions, price expressed RELATIVE to the centre it was opened at
    let positions = []           // {L, a, b} in relative units
    let cashValue = 0            // USD currently in LP, for repositioning
    let hodlX = 0, hodlY = 0     // ORIGINAL tokens bought at t0, held to the end
    let first = true

    const openAll = (centrePrice, usd) => {
      const per = usd / rungs.length
      const ps = []
      for (const r of rungs) {
        // r.a/r.b are relative to the centre price of this epoch
        const a = centrePrice * (1 - r.w), b = centrePrice * (1 + r.w)
        const L = Liq(per, centrePrice, a, b)
        ps.push({ L, a, b })
      }
      return ps
    }

    positions = openAll(p0, CAP)
    if (first) {
      for (const ps of positions) {
        const am = amts(ps.L, p0, ps.a, ps.b)
        hodlX += am.x
        hodlY += am.y
      }
      first = false
    }

    let prevP = p0
    const step = recenterDays === 0 ? W : recenterDays
    for (let j = i + 1; j <= i + W; j++) {
      // fees accrue on the move from prevP to P[j]
      const d = Math.abs(P[j] / prevP - 1)
      let dep = 0
      for (const ps of positions) dep += depth(ps.L, prevP, ps.a, ps.b)
      fees += dep * d * 100 * 0.0005
      prevP = P[j]

      // reposition at the end of each epoch
      const isEpochEnd = ((j - i) % step === 0) || j === i + W
      if (isEpochEnd && j < i + W) {
        // close everything to USD at P[j], then reopen centred on P[j]
        let usd = 0
        for (const ps of positions) usd += val(ps.L, P[j], ps.a, ps.b)
        positions = openAll(P[j], usd)
      }
    }
    // final value
    let endVal = 0
    for (const ps of positions) endVal += val(ps.L, P[i + W], ps.a, ps.b)
    const hodlVal = hodlX * P[i + W] + hodlY
    out.push({ fees, il: endVal - hodlVal, net: fees + endVal - hodlVal })
  }
  const mean = (k) => out.reduce((s, v) => s + v[k], 0) / out.length
  const s = out.map((v) => v.k, 0)
  const ilArr = out.map((v) => v.il).sort((a, b) => a - b)
  return {
    fees: mean('fees'), il: mean('il'), net: mean('net'),
    med: ilArr[Math.floor(ilArr.length / 2)], p10: ilArr[Math.floor(ilArr.length * 0.1)],
  }
}

const CAP = 610
const D = {
  '±2%': [{ w: 0.02 }],
  '±5%': [{ w: 0.05 }],
  '±10%': [{ w: 0.10 }],
  '±20%': [{ w: 0.20 }],
  '±50%': [{ w: 0.50 }],
  '3x±2% (covers ±6%)': [{ w: 0.02 }, { w: 0.02 }, { w: 0.02 }],
  '5x±2% (covers ±10%)': [{ w: 0.02 }, { w: 0.02 }, { w: 0.02 }, { w: 0.02 }, { w: 0.02 }],
  '3x±5% (covers ±15%)': [{ w: 0.05 }, { w: 0.05 }, { w: 0.05 }],
  '5x±5% (covers ±25%)': [{ w: 0.05 }, { w: 0.05 }, { w: 0.05 }, { w: 0.05 }, { w: 0.05 }],
}

console.log('')
console.log('=== STATIC, $610, mean of all 30-day windows in 3000 days ===')
console.log('  design                 fees      IL        NET        NET/yr')
for (const [n, r] of Object.entries(D)) {
  const x = run(P, r, CAP, 0)
  console.log(`  ${n.padEnd(22)} $${x.fees.toFixed(2).padStart(6)}  $${x.il.toFixed(2).padStart(7)}  $${x.net.toFixed(2).padStart(7)}   $${(x.net * 12).toFixed(0).padStart(6)}`)
}

for (const rd of [7, 1]) {
  console.log('')
  console.log(`=== REPOSITION EVERY ${rd} DAY(S), $610 ===`)
  console.log('  design                 fees      IL        NET        NET/yr')
  for (const [n, r] of Object.entries(D)) {
    const x = run(P, r, CAP, rd)
    console.log(`  ${n.padEnd(22)} $${x.fees.toFixed(2).padStart(6)}  $${x.il.toFixed(2).padStart(7)}  $${x.net.toFixed(2).padStart(7)}   $${(x.net * 12).toFixed(0).padStart(6)}`)
  }
}

// ---- analytic cross-check ----
console.log('')
console.log('=== ANALYTIC CROSS-CHECK (independent of the simulation) ===')
console.log('  income / LVR = 8f / sigma, width-invariant')
console.log(`  sigma_yr = ${(SY * 100).toFixed(1)}%`)
for (const f of [0.0005, 0.0025, 0.01]) {
  const ratio = 8 * f / SY
  const breakeven = SY / 8
  console.log(`  fee ${(f * 100).toFixed(2).padStart(4)}%: income/LVR = ${ratio.toFixed(4)}  -> income covers ${(ratio * 100).toFixed(1)}% of the loss`)
}
console.log('')
console.log(`  breakeven needs fee > sigma/8 = ${(SY / 8 * 100).toFixed(2)}%`)
console.log(`  our highest tier is 1.00% -> ${(SY / 8 / 0.01).toFixed(1)}x too small`)
console.log('')
console.log('  Note: 8f/sigma is a FULL-RANGE, continuously-arbitraged bound.')
console.log('  A narrow, repositioned position behaves differently, which is why')
console.log('  the simulation above is the more relevant number for this plan.')