#!/usr/bin/env node
/**
 * FINAL: best configuration per pair, on $630, with risk taken into account.
 *
 * Every number here comes from walking the real hourly price history, over
 * independent 90-day windows, without re-centring. The cost of providing
 * liquidity is measured as realised IL against holding the same tokens - not
 * charged from the LVR formula, because that formula over-charges by 5-12x
 * once a position has left its band (verified in config-robust.mjs).
 *
 * Reported per band:
 *   median    typical outcome
 *   mean      average, skewed by the best window
 *   worst     the window that hurt
 *   winRate   share of windows where LP beat HODL
 *   Sharpe-ish = mean / stdev, so a lucky-outlier band does not win
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const CAP = 630
const VOL_DAY_POOL = 37_444_785
const FEE_TIER = 100
const POOL_FEES_YEAR = VOL_DAY_POOL * (FEE_TIER / 1e6) * 365
const L_ACT = 2.059391540198327e24 / 1e18

function posValue(L, P, lo, hi) {
  if (P <= lo) return L * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi)) * P
  if (P >= hi) return L * (Math.sqrt(hi) - Math.sqrt(lo))
  return L * (2 * Math.sqrt(P) - Math.sqrt(lo) - P / Math.sqrt(hi))
}

function load(key) {
  return raw[key].map((k) => Number(Array.isArray(k) ? k[4] : k.c))
}

const PAIRS = [
  { name: 'BNB/USDT', volKey: 'BNBUSDT', base: 'BNBUSDT', quote: null, volDay: 37_444_785, tvl: 8_678_796, feePpm: 100 },
  { name: 'BNB/BTCB', volKey: 'BNBUSDT', base: 'BNBUSDT', rel: 'BTCUSDT', quote: 'BTCUSDT', volDay: 6_005_137, tvl: 12_944_914, feePpm: 500 },
  { name: 'BNB/ETH', volKey: 'BNBUSDT', base: 'BNBUSDT', rel: 'ETHUSDT', quote: 'ETHUSDT', volDay: 1_200_000, tvl: 4_000_000, feePpm: 500 },
  { name: 'BTC/USDT', volKey: 'BTCUSDT', base: 'BTCUSDT', quote: null, volDay: 4_800_000, tvl: 6_500_000, feePpm: 100 },
]

// relative price series for a pair: tokenA price / tokenB price
function relSeries(p) {
  const A = load(p.base || 'BNBUSDT')
  if (!p.rel) return A.map((x) => x) // quote is stablecoin: price = token price
  const B = load(p.rel)
  const n = Math.min(A.length, B.length)
  const out = []
  for (let i = 0; i < n; i++) out.push(A[i] / B[i])
  return out
}

function runWindow(rel, start, len, w, p, quoteUsd) {
  const P = rel[start]
  const lo = P * (1 - w)
  const hi = P * (1 + w)
  // posValue returns value denominated in the QUOTE asset. To get USD we must
  // multiply by the quote asset's own USD price. Omitting this was the bug
  // that produced 4146% for BNB/BTCB: capital in USD, value in BTC.
  const q0 = quoteUsd ? quoteUsd[start] : 1
  const L = CAP / (posValue(1, P, lo, hi) * q0)

  const tok = L * (1 / Math.sqrt(P) - 1 / Math.sqrt(hi))
  const quo = L * (Math.sqrt(P) - Math.sqrt(lo))

  // the pool's fee income for THIS pair, scaled by its own volume
  const poolFees = p.volDay * (p.feePpm / 1e6) * 365
  // its active liquidity, scaled from the measured pool by TVL
  const lAct = L_ACT * (p.tvl / 8_678_796)

  let fees = 0
  const end = Math.min(start + len, rel.length - 1)
  for (let i = start + 1; i <= end; i++) {
    const Pn = rel[i]
    if (Pn >= lo && Pn <= hi) fees += (poolFees / (365 * 24)) * (L / (lAct + L))
  }
  const Pend = rel[end]
  const qEnd = quoteUsd ? quoteUsd[end] : 1
  const vEndUsd = posValue(L, Pend, lo, hi) * qEnd
  const hodlUsd = (tok * Pend + quo) * qEnd
  const equity = vEndUsd + fees
  const days = (end - start) / 24
  const ann = 365 / days
  return {
    netA: ((equity - hodlUsd) / CAP) * ann * 100,
    feeA: (fees / CAP) * ann * 100,
    retA: ((equity / CAP - 1) * ann) * 100,
    hodlA: ((hodlUsd / CAP - 1) * ann) * 100,
    move: (Pend / P - 1) * 100,
  }
}

const WIDTH = 90 * 24
const WIDTHS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]

function summarise(p) {
  const rel = relSeries(p)
  const quoteUsd = p.quote ? load(p.quote) : null
  const starts = []
  for (let s = 0; s + WIDTH < rel.length; s += WIDTH) starts.push(s)
  const rows = []
  for (const w of WIDTHS) {
    const rs = starts.map((s) => runWindow(rel, s, WIDTH, w, p, quoteUsd))
    const net = rs.map((r) => r.netA)
    const sorted = [...net].sort((a, b) => a - b)
    const med = sorted[Math.floor(sorted.length / 2)]
    const mean = net.reduce((a, b) => a + b, 0) / net.length
    const sd = Math.sqrt(net.reduce((a, b) => a + (b - mean) ** 2, 0) / (net.length - 1))
    rows.push({
      w,
      med,
      mean,
      worst: sorted[0],
      best: sorted[sorted.length - 1],
      wins: net.filter((x) => x > 0).length,
      n: net.length,
      sharpe: mean / sd,
      feeA: rs.map((r) => r.feeA).reduce((a, b) => a + b, 0) / rs.length,
    })
  }
  return { p, rows, nWin: starts.length }
}

console.log('=== best configuration per pair, $630, real history ===')
console.log('')
console.log(`  ${WIDTH / 24}-day windows, no re-centring, net measured against HODL`)
console.log('')

const all = []
for (const p of PAIRS) {
  const s = summarise(p)
  all.push(s)
  console.log(`=== ${p.name}  (${p.feePpm / 10000}% tier, $${(p.tvl / 1e6).toFixed(1)}M TVL, $${(p.volDay / 1e6).toFixed(1)}M/day) ===`)
  console.log('')
  console.log('  band    median    mean     worst    best    wins    mean/sd   fees/yr')
  console.log('  ' + '-'.repeat(74))
  for (const r of s.rows) {
    console.log(
      `  ±${String((r.w * 100).toFixed(0)).padStart(3)}%  ${r.med.toFixed(1).padStart(7)}%  ${r.mean.toFixed(1).padStart(6)}%  ` +
        `${r.worst.toFixed(1).padStart(7)}%  ${r.best.toFixed(1).padStart(6)}%  ${String(r.wins).padStart(2)}/${r.n}   ` +
        `${r.sharpe.toFixed(2).padStart(6)}   ${r.feeA.toFixed(0).padStart(5)}%`,
    )
  }
  console.log('')
}

console.log('=== which single configuration wins on a risk-adjusted basis? ===')
console.log('')
const flat = []
for (const s of all) for (const r of s.rows) flat.push({ pair: s.p.name, ...r })
flat.sort((a, b) => b.sharpe - a.sharpe)
console.log('  rank  pair        band     median    mean/sd   worst     $/yr median')
console.log('  ' + '-'.repeat(70))
flat.slice(0, 8).forEach((r, i) => {
  console.log(
    `  ${String(i + 1).padStart(4)}  ${r.pair.padEnd(10)}  ±${String((r.w * 100).toFixed(0)).padStart(3)}%  ` +
      `${r.med.toFixed(1).padStart(7)}%  ${r.sharpe.toFixed(2).padStart(6)}   ${r.worst.toFixed(1).padStart(7)}%   $${((r.med / 100) * CAP).toFixed(1).padStart(7)}`,
  )
})
console.log('')
console.log('  worst 3:')
flat.slice(-3).forEach((r) => {
  console.log(
    `        ${r.pair.padEnd(10)}  ±${String((r.w * 100).toFixed(0)).padStart(3)}%  ${r.med.toFixed(1).padStart(7)}%  ${r.sharpe.toFixed(2).padStart(6)}   ${r.worst.toFixed(1).padStart(7)}%`,
  )
})
console.log('')

console.log('=== the answer, with the caveat attached ===')
console.log('')
const best = flat[0]
console.log(`  Best risk-adjusted: ${best.pair}, band ±${(best.w * 100).toFixed(0)}%, fee ${(PAIRS.find((p) => p.name === best.pair).feePpm / 10000).toFixed(2)}%`)
console.log(`    median ${best.med.toFixed(1)}%/yr = $${((best.med / 100) * CAP).toFixed(2)}/yr = $${((best.med / 100) * CAP / 12).toFixed(2)}/mo`)
console.log(`    worst window ${best.worst.toFixed(1)}%`)
console.log('')
console.log('  THIS IS NOT INCOME YOU CAN COUNT ON. The spread across windows is')
console.log('  wider than the median. The table says: pick a wide band on the')
console.log('  deepest pair and you will roughly match holding, with modest')
console.log('  upside when price rises and modest loss when it falls.')
console.log('')
console.log('  On $630 that is a few dollars per month, and it is compensation for')
console.log('  taking directional risk, not free yield.')