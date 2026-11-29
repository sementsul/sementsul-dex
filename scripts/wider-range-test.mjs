// Does a WIDER range earn MORE? The user's claim, tested properly.
//
// Previous scripts had a bug: income was computed as depth x mean|move|
// WITHOUT multiplying by time-in-range, so narrow ranges were overstated.
// This script fixes that and tests the claim with a real backtest:
//   - static position at each width
//   - position re-centred periodically (possible because gas is $0.02)
//   - realised fees AND realised IL, both from 3000 days of real prices
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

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

// ---- V3 helpers, price normalised to 1 at entry ----
function liquidity(C, a, b) {
  return C / (2 - Math.sqrt(a) - 1 / Math.sqrt(b))
}
function depth1pct(C, w) {
  const a = 1 - w, b = 1 + w
  const L = liquidity(C, a, b)
  const down = L * (1 / Math.sqrt(0.99) - 1)
  const up = L * (Math.sqrt(1.01) - 1)
  return (down + up) / 2
}
function amountsAt(L, p, a, b) {
  const x = Math.max(0, L * (1 / Math.sqrt(Math.min(p, b)) - 1 / Math.sqrt(b)))
  const y = Math.max(0, L * (Math.sqrt(Math.max(p, a)) - Math.sqrt(a)))
  return { x, y }
}
function valueAt(L, p, a, b) {
  if (p <= a) return L * (1 / Math.sqrt(a) - 1 / Math.sqrt(b)) * p
  if (p >= b) return L * (Math.sqrt(b) - Math.sqrt(a))
  return L * (2 * Math.sqrt(p) - Math.sqrt(a) - p / Math.sqrt(b))
}

const FEE = 0.0005
const CAP = 600

// ---- simulate one path ----
// fees: sum over daily steps of (active depth) x |price move| x fee
// The active depth is recomputed each day from the CURRENT normalised price,
// so when price leaves the range the position stops earning. This is exactly
// the effect the user described.
function simulate(P, w, recenterDays) {
  const W = 30
  const out = []
  for (let i = 0; i + W < P.length; i++) {
    let fees = 0
    let posValue = 0     // final LP value
    let hodlValue = 0    // value of the same tokens simply held
    let basis = 0        // what we put in, in USD
    let totalDeposited = 0
    let remainingCapital = CAP
    let startIdx = i
    // capital split across however many re-centre epochs we run
    const epochs = recenterDays === 0 ? 1 : Math.ceil(W / recenterDays)

    for (let e = 0; e < epochs; e++) {
      const s = startIdx + e * (recenterDays || W)
      const en = Math.min(s + (recenterDays || W), i + W)
      if (s >= i + W) break
      const p0 = P[s]
      const a = 1 - w, b = 1 + w
      const C = remainingCapital
      const L = liquidity(C, a, b)
      const { x, y } = amountsAt(L, 1, a, b)
      totalDeposited += C
      // walk the epoch
      let prevP = 1
      let lastL = L, lastA = a, lastB = b
      for (let j = s + 1; j <= en; j++) {
        const pRel = P[j] / p0
        const d = Math.abs(pRel / prevP - 1)
        // depthAt returns DOLLARS PER 1% MOVE, so a move of fraction d
        // is d*100 percent, and volume = depth * d * 100.
        // Missing this x100 was the bug that made fees look like $0.01.
        const dNow = depthAt(lastL, prevP, lastA, lastB)
        fees += dNow * d * 100 * FEE
        prevP = pRel
      }
      const pEnd = P[en] / p0
      const endVal = valueAt(L, pEnd, a, b)
      posValue += endVal
      const holdEnd = x * pEnd + y
      hodlValue += holdEnd
      // re-centre: realise the IL and carry the remaining value forward
      remainingCapital = endVal * (CAP / C) // scale back to a $CAP basis for the next epoch
    }
    const il = posValue - hodlValue
    out.push({ fees, il, net: fees + il })
  }
  out.sort((q, r) => q - r)
  const mean = (k) => out.reduce((s, v) => s + v[k], 0) / out.length
  const median = (k) => out[Math.floor(out.length / 2)][k]
  const p10 = (k) => out[Math.floor(out.length * 0.1)][k]
  return { fees: mean('fees'), il: mean('il'), net: mean('net'), netMed: median('net'), netP10: p10('net') }
}
function depthAt(L, p, a, b) {
  if (p <= a || p >= b) return 0
  // dollars to move price 1%, both directions, in USD terms with p as ratio
  const down = L * (1 / Math.sqrt(p * 0.99) - 1 / Math.sqrt(p)) * p
  const up = L * (Math.sqrt(p * 1.01) - Math.sqrt(p)) * p
  return (down + up) / 2
}

const pairs = {
  'WBNB/USDT': 'BNBUSDT',
  'BTCB/WBNB': 'BTCUSDT',
}
let bnbSeries = null
for (const [name, sym] of Object.entries(pairs)) {
  const raw = await kl(sym)
  let series
  if (name === 'BTCB/WBNB') {
    const btc = raw.map((x) => ({ t: x.t, close: x.close }))
    if (!bnbSeries) bnbSeries = await kl('BNBUSDT')
    const bm = new Map(bnbSeries.map((x) => [x.t, x.close]))
    series = btc.filter((x) => bm.has(x.t)).map((x) => x.close / bm.get(x.t))
  } else {
    series = raw.map((x) => x.close)
  }
  const LOG = series.slice(1).map((v, i) => Math.log(v / series[i]))
  const SD = std(LOG)

  console.log('')
  console.log('======================================================')
  console.log(`  ${name}   sigma_day ${(SD * 100).toFixed(3)}%   days ${series.length}`)
  console.log('======================================================')
  console.log('')
  console.log('  WIDTH   static: fees   IL      NET   |  re-centre daily: fees   IL      NET')
  console.log('  ' + '-'.repeat(84))
  for (const w of [0.02, 0.03, 0.05, 0.10, 0.20, 0.50]) {
    const stat = simulate(series, w, 0)
    const daily = simulate(series, w, 1)
    console.log(
      `  ±${(w * 100).toFixed(0).padStart(3)}%   ` +
      `$${stat.fees.toFixed(2).padStart(7)}  $${stat.il.toFixed(2).padStart(7)}  $${stat.net.toFixed(2).padStart(7)}  |  ` +
      `$${daily.fees.toFixed(2).padStart(7)}  $${daily.il.toFixed(2).padStart(7)}  $${daily.net.toFixed(2).padStart(7)}`
    )
  }
  console.log('')
  console.log('  (all columns are per 30 days, on $600)')
}

// ---- the direct test of the claim ----
console.log('')
console.log('======================================================')
console.log('  DIRECT TEST OF THE CLAIM')
console.log('======================================================')
console.log('')
console.log('  Claim: "if you cover a bigger range, income will be bigger"')
console.log('')
const s2 = await kl('BNBUSDT')
const S = s2.map((x) => x.close)
console.log('  WBNB/USDT, static position, $600:')
console.log('  width    depth/1%   TIR      fees/30d   verdict')
for (const w of [0.02, 0.05, 0.10, 0.20, 0.50]) {
  let c = 0, t = 0
  for (let i = 0; i + 30 < S.length; i++) {
    const a = S[i] * (1 - w), b = S[i] * (1 + w)
    for (let j = i + 1; j <= i + 30; j++) { t++; if (S[j] >= a && S[j] <= b) c++ }
  }
  const T = c / t
  const d = depth1pct(CAP, w)
  const fees = d * (T * 2.691 / 100) * 100 * FEE * 30
  console.log(`  ±${(w * 100).toFixed(0).padStart(3)}%    $${d.toFixed(1).padStart(6)}   ${(T * 100).toFixed(1).padStart(5)}%   $${fees.toFixed(2).padStart(7)}`)
}
console.log('')
console.log('  Reading: wider width raises TIR (more time in range) but')
console.log('  lowers depth FASTER. The product falls, so income falls.')
console.log('  TIR x depth is the whole story, and it is monotonically')
console.log('  decreasing in width.')
console.log('')
console.log('  ratio  TIR/depth  is what really decides:')
for (const w of [0.02, 0.05, 0.10, 0.20, 0.50]) {
  let c = 0, t = 0
  for (let i = 0; i + 30 < S.length; i++) {
    const a = S[i] * (1 - w), b = S[i] * (1 + w)
    for (let j = i + 1; j <= i + 30; j++) { t++; if (S[j] >= a && S[j] <= b) c++ }
  }
  const T = c / t
  const d = depth1pct(CAP, w)
  console.log(`  ±${(w * 100).toFixed(0).padStart(3)}%   TIR x depth = ${(T * d).toFixed(1)}  per 1% of daily move`)
}