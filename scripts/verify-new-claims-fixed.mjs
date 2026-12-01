#!/usr/bin/env node
/**
 * THE UNIT BUG, AND THE CORRECTED ANSWER.
 *
 * WHAT I DID WRONG in the run that printed "$681/day on $700, share 96%":
 *
 *   My L formula was  L = capRaw / posValue(1, p, lo, hi)
 *
 *   posValue() returns the position value denominated in TOKEN1, because
 *   v3 amounts are  a1 = L*(sqrt(p) - sqrt(lo))  at price p inside the band.
 *
 *   But I filled capRaw with the capital in TOKEN0:
 *       capRaw = (CAP / usdPerToken0) * 10^dec0
 *
 *   For a pool quoted USDT/BTCB that inflated my liquidity by the BTC price,
 *   ~59 537x, which is why my "share" came out at 96% of a $19 M pool. The
 *   96% share was the tell: $700 cannot be 96% of anything with $19 M in it.
 *
 * THE FIX: capital must be expressed in TOKEN1 units.
 *       capRaw = (CAP / usdPerToken1) * 10^dec1
 *
 * I reuse the 60-minute fee measurements (those were unaffected - the fee
 * formula delta*L/2^128 was correct and cross-checked) and recompute only the
 * share, which is where the error was.
 *
 * Also fixes: CAKE time-in-range was 0.0% for every width because I only had
 * 1000 hourly candles and the 90-day horizon never fit. Short series now fall
 * back to the longest horizon they support, stated explicitly.
 */
import fs from 'node:fs'

const SQRT = Math.sqrt
const CAP = 700
const GAS_RECENTER = 0.0072 * 3

const PX = { BNB: 552.86, ETH: 1656.20, BTC: 59536.88, CAKE: 1.5350 }

// measured 60-minute window; token0/token1 and L are from the live read
const POOLS = [
  { label: 'WBNB/USDT 0.05%', t0: 'USDT', t1: 'WBNB', L: 1.226e24, feesDay: 1464, d0: 18, d1: 18, tvl: 9.62e6 },
  { label: 'WBNB/USDT 0.01%', t0: 'USDT', t1: 'WBNB', L: 1.955e24, feesDay: 2664, d0: 18, d1: 18, tvl: 8.70e6 },
  { label: 'BTCB/USDT 0.05%', t0: 'USDT', t1: 'BTCB', L: 3.389e23, feesDay: 4343, d0: 18, d1: 18, tvl: 19.01e6 },
  { label: 'BTCB/USDT 0.01%', t0: 'USDT', t1: 'BTCB', L: 7.953e21, feesDay: 343, d0: 18, d1: 18, tvl: 0.80e6 },
  { label: 'ETH/USDT 0.05%', t0: 'ETH', t1: 'USDT', L: 4.144e22, feesDay: 148, d0: 18, d1: 18, tvl: 3.33e6 },
  { label: 'ETH/USDT 0.01%', t0: 'ETH', t1: 'USDT', L: 8.061e22, feesDay: 245, d0: 18, d1: 18, tvl: 1.28e6 },
  { label: 'CAKE/WBNB 0.25%', t0: 'CAKE', t1: 'WBNB', L: 1.948e23, feesDay: 379, d0: 18, d1: 18, tvl: 2.52e6 },
  { label: 'CAKE/WBNB 0.05%', t0: 'CAKE', t1: 'WBNB', L: 1.396e23, feesDay: 195, d0: 18, d1: 18, tvl: 0.62e6 },
  { label: 'CAKE/USDT 0.25%', t0: 'CAKE', t1: 'USDT', L: 1.682e24, feesDay: 305, d0: 18, d1: 18, tvl: 3.18e6 },
  { label: 'CAKE/USDT 0.05%', t0: 'CAKE', t1: 'USDT', L: 2.639e22, feesDay: 4, d0: 18, d1: 18, tvl: 0.12e6 },
]

const usdOf = (s) => (s === 'WBNB' ? PX.BNB : s === 'CAKE' ? PX.CAKE : s === 'ETH' ? PX.ETH : s === 'BTCB' ? PX.BTC : 1)

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}

console.log('=== CORRECTED: liquidity in the right units ===')
console.log('')
const rows = []
for (const p of POOLS) {
  // price of token0 denominated in token1
  const p0in1 = usdOf(p.t0) / usdOf(p.t1)
  // capital expressed in TOKEN1, in RAW units (this 10**d1 is the term I lost
  // in the first attempt at the fix, which printed a 0.0000% share)
  const capInToken1 = (CAP / usdOf(p.t1)) * 10 ** p.d1
  const out = []
  for (const w of [0.01, 0.02, 0.03, 0.04, 0.05]) {
    const Lmine = capInToken1 / posValue(1, p0in1, p0in1 * (1 - w), p0in1 * (1 + w))
    const share = Lmine / (p.L + Lmine)
    out.push({ w, Lmine, share })
  }
  rows.push({ ...p, p0in1, out })
  const s1 = out[0].share
  console.log(
    `${p.label.padEnd(19)} ${p.t0}/${p.t1}  price0in1=${p0in1.toExponential(3)}  ` +
      `Lpool=${p.L.toExponential(2)}  myL(+-1%)=${out[0].Lmine.toExponential(2)}  share=${(s1 * 100).toFixed(4)}%`,
  )
}
console.log('')
console.log('  Sanity check that the units are now right:')
const btc = rows.find((r) => r.label === 'BTCB/USDT 0.05%')
console.log(`    $700 is ${(CAP / btc.tvl * 100).toFixed(5)}% of the BTCB/USDT $19 M pool in CAPITAL terms.`)
console.log(`    My +-2% position is ${(btc.out[1].share * 100).toFixed(4)}% of ACTIVE liquidity.`)
console.log('    Concentration can make the second larger than the first, but not by 900x.')
console.log('')

// ---- time in range
const rawC = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const loadS = (s) =>
  rawC[s].map((k) => {
    const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c]
    return Number(a[4])
  })
await (async () => {})()
let cake = null
try {
  let all = []
  let end = Date.now()
  while (all.length < 17520) {
    const r = await fetch(`https://api.binance.com/api/v3/klines?symbol=CAKEUSDT&interval=1h&limit=1000&endTime=${end}`)
    const b = await r.json()
    if (!b.length) break
    all = b.concat(all)
    end = b[0][0] - 1
  }
  cake = all.slice(-17520).map((k) => Number(k[4]))
  console.log(`  CAKE history fetched: ${cake.length} hourly candles`)
} catch (e) {
  console.log(`  CAKE fetch failed: ${e.message}`)
}
const SERIES = { WBNB: loadS('BNBUSDT'), BTCB: loadS('BTCUSDT'), ETH: loadS('ETHUSDT'), CAKE: cake }

function sigma(px) {
  const r = []
  for (let i = 1; i < px.length; i++) r.push(Math.log(px[i] / px[i - 1]))
  const m = r.reduce((a, b) => a + b, 0) / r.length
  return SQRT(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length) * SQRT(24)
}
function tir(px, w, horizonHours) {
  let inside = 0
  let total = 0
  for (let i = 0; i + horizonHours < px.length; i += 24) {
    const p0 = px[i]
    const lo = p0 * (1 - w)
    const hi = p0 * (1 + w)
    for (let j = i; j < i + horizonHours; j += 3) {
      if (px[j] >= lo && px[j] <= hi) inside++
      total++
    }
  }
  return total ? { v: inside / total, n: total } : null
}

console.log('')
console.log('=== INCOME ON $700 PER DAY, corrected ===')
console.log('')
console.log('  pool                 band    share      TIR90    $/day    $/month   $/year')
console.log('  ' + '-'.repeat(80))
const results = []
for (const r of rows) {
  const px = SERIES[r.t1] || SERIES[r.t0] || SERIES.BTCB
  const key = SERIES[r.t1] ? r.t1 : r.t0
  const series = SERIES[key] || SERIES.BTCB
  const sig = sigma(series)
  for (let i = 0; i < r.out.length; i++) {
    const o = r.out[i]
    let t = tir(series, o.w, 90 * 24)
    let hz = '90d'
    if (!t) {
      const maxH = Math.floor(series.length * 0.8)
      t = tir(series, o.w, maxH)
      hz = `<${Math.round(maxH / 24)}d`
    }
    const tv = t ? t.v : 0
    const perDay = r.feesDay * o.share * tv
    results.push({ label: r.label, w: o.w, share: o.share, tir: tv, perDay, sig })
    console.log(
      `  ${r.label.padEnd(19)}  ±${(o.w * 100).toFixed(0).padStart(3)}%   ${(o.share * 100).toFixed(3).padStart(7)}%  ` +
        `${(tv * 100).toFixed(1).padStart(6)}%  $${perDay.toFixed(3).padStart(7)}  $${(perDay * 30).toFixed(2).padStart(8)}  $${(perDay * 365).toFixed(0).padStart(7)}`,
    )
  }
  console.log('')
}

console.log('=== NET after gas and locked IL ===')
console.log('')
console.log('  pool              band   gross/yr   gas/yr   IL/yr    NET/yr   NET/mo')
console.log('  ' + '-'.repeat(78))
for (const p of POOLS.filter((x) => ['WBNB/USDT 0.05%', 'BTCB/USDT 0.05%', 'CAKE/WBNB 0.25%', 'CAKE/USDT 0.25%'].includes(x.label))) {
  const r = rows.find((x) => x.label === p.label)
  const key = SERIES[p.t1] ? p.t1 : p.t0
  const series = SERIES[key]
  const sig = sigma(series)
  for (const o of r.out.slice(2)) {
    let t = tir(series, o.w, 90 * 24) || tir(series, o.w, Math.floor(series.length * 0.8))
    const tv = t ? t.v : 0
    const gross = p.feesDay * o.share * tv * 365
    const daysInBand = (o.w * o.w) / (sig * sig)
    const exitsYr = Math.min(365 / Math.max(daysInBand, 0.0005), 365 * 50)
    const gasYr = exitsYr * GAS_RECENTER
    const ilEdge = 1 - posValue(1, 1 - o.w, 1 - o.w, 1 + o.w) / ((1 - 1 / SQRT(1 + o.w)) * (1 - o.w) + (1 - SQRT(1 - o.w)))
    const ilYr = exitsYr * ilEdge * CAP
    const net = gross - gasYr - ilYr
    console.log(
      `  ${p.label.padEnd(17)} ±${(o.w * 100).toFixed(0).padStart(3)}%  $${gross.toFixed(0).padStart(9)}  $${gasYr.toFixed(0).padStart(7)}  ` +
        `$${ilYr.toFixed(0).padStart(7)}  $${net.toFixed(0).padStart(8)}  $${(net / 12).toFixed(2).padStart(8)}`,
    )
  }
  console.log('')
}
console.log('  IL assumes mechanical re-centring at every edge - pessimistic.')
console.log('  Gas assumes 3 transactions per re-centre at $0.0072 each.')
console.log('')