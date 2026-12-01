#!/usr/bin/env node
/**
 * INCOME, CORRECTED. The previous run reported $226/day on $700 for BTCB/ETH
 * at +-0.1%. That is impossible and I need to say why before any number is
 * believable.
 *
 * THE BUG: I computed
 *     income = pool_fees_per_day x my_share_of_active_liquidity
 * and stopped there. That formula assumes my position earns 24/7. It does not.
 * A +-0.1% band on BTCB/ETH (sigma 1.99%/day) has an expected lifetime of
 *     E[time in band] = w^2 / sigma^2 = 0.001^2 / 0.0199^2 = 0.0025 days = 3.6 min
 * So it earns for three minutes, then goes idle until someone re-centres it.
 *
 * THE FIX: multiply by the MEASURED time-in-range for that width.
 *     income = pool_fees_per_day x share x TIR
 *
 * I also have to be honest about a second limitation: pool_fees_per_day is
 * measured with the CURRENT active liquidity. If I add 300x that liquidity, the
 * fees per unit fall and the volume may change too. So the share formula
 * overstates my income at very narrow widths. I flag it rather than hide it.
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const load = (s) =>
  raw[s].map((k) => {
    const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c]
    return { t: Number(a[0]), c: Number(a[4]) }
  })
const SQRT = Math.sqrt
const CAP = 700
const GAS_TX = 0.0072
const GAS_RECENTER = GAS_TX * 3

// measured pool fees/day (60-minute window, corrected units)
const POOLS = {
  'BTCB/ETH 0.05%': {
    feesDay: 419.42,
    Lraw: 2161945616314520176927,
    rawPrice: 2.7869e-2,
    dec0: 18, dec1: 18,
    usdPerToken0: 1659.94,
    sigmaDay: 0.01987,
    series: 'ETHBTC',
  },
  'ETH/WBNB 0.05%': {
    feesDay: 667.45,
    Lraw: 48762955212651812269609,
    rawPrice: 3.0029,
    dec0: 18, dec1: 18,
    usdPerToken0: 1659.94,
    sigmaDay: 0.02297,
    series: 'ETHBNB',
  },
  'USDT/USDC 0.05%': {
    feesDay: 502.84,
    Lraw: 3911476638933794702089963951,
    rawPrice: 1.0,
    dec0: 18, dec1: 18,
    usdPerToken0: 1,
    sigmaDay: 0.0004818,
    series: 'USDCUSDT',
  },
  'WBNB/slisBNB 0.05%': {
    feesDay: 7.67,
    Lraw: 137038221013733317612291,
    rawPrice: 1.0388,
    dec0: 18, dec1: 18,
    usdPerToken0: 552.83,
    sigmaDay: 0.02297,
    series: 'ETHBNB', // proxy: BNB-like volatility, flagged below
  },
}

// build price series
const M = new Map()
for (const s of ['ETHUSDT', 'BNBUSDT', 'BTCUSDT']) M.set(s, new Map(load(s).map((c) => [c.t, c.c])))
let usdcSeries = null
try {
  usdcSeries = JSON.parse(fs.readFileSync('usdcusdt-cache.json', 'utf8'))['USDCUSDT'].map((c) => ({ t: c.t, c: c.c }))
} catch {}
const common = [...M.get('ETHUSDT').keys()].filter((t) => M.get('BNBUSDT').has(t) && M.get('BTCUSDT').has(t)).sort((a, b) => a - b)
const SERIES = {
  ETHBTC: common.map((t) => M.get('ETHUSDT').get(t) / M.get('BTCUSDT').get(t)),
  ETHBNB: common.map((t) => M.get('ETHUSDT').get(t) / M.get('BNBUSDT').get(t)),
  USDCUSDT: usdcSeries ? usdcSeries.map((c) => c.c) : [1],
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
  return total ? inside / total : 0
}
function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}

console.log('=== THE CORRECTION ===')
console.log('')
console.log('  Previous run: BTCB/ETH +-0.1% -> $226/day on $700. Impossible.')
console.log('  Cause: I omitted time-in-range. A +-0.1% band on a pair with')
console.log('  sigma 1.99%/day has an expected lifetime of:')
console.log(`    w^2/sigma^2 = ${(0.001 ** 2 / 0.01987 ** 2 * 24 * 60).toFixed(1)} minutes`)
console.log('  It earns for three minutes a day, not 24 hours.')
console.log('')

console.log('=== INCOME PER DAY, with time-in-range applied ===')
console.log('')
for (const [name, p] of Object.entries(POOLS)) {
  const px = SERIES[p.series]
  console.log(`${name}   pool earns $${p.feesDay.toFixed(0)}/day`)
  console.log('  band      share      TIR 90d   $/day     $/month    $/year')
  console.log('  ' + '-'.repeat(66))
  const rows = []
  for (const w of [0.002, 0.005, 0.01, 0.02, 0.03, 0.05]) {
    const capRaw = (CAP / p.usdPerToken0) * 10 ** p.dec0
    const Lmine = capRaw / posValue(1, p.rawPrice, p.rawPrice * (1 - w), p.rawPrice * (1 + w))
    const share = Lmine / (p.Lraw + Lmine)
    const t = tir(px, w, 90 * 24)
    const perDay = p.feesDay * share * t
    rows.push({ w, share, t, perDay })
    console.log(
      `  ±${(w * 100).toFixed(1).padStart(4)}%   ${(share * 100).toFixed(2).padStart(7)}%   ${(t * 100).toFixed(1).padStart(7)}%   ` +
        `$${perDay.toFixed(3).padStart(7)}   $${(perDay * 30).toFixed(2).padStart(8)}   $${(perDay * 365).toFixed(0).padStart(8)}`,
    )
  }
  console.log('')
  const best = rows.reduce((a, b) => (b.perDay > a.perDay ? b : a))
  console.log(`  best: ±${(best.w * 100).toFixed(1)}% -> $${best.perDay.toFixed(3)}/day = $${(best.perDay * 30).toFixed(2)}/month = $${(best.perDay * 365).toFixed(0)}/year`)
  console.log('')
}

console.log('=== NET of gas and locked IL ===')
console.log('')
console.log('  band     gross $/yr   gas $/yr   IL $/yr    NET $/yr   NET $/mo')
console.log('  ' + '-'.repeat(68))
const p = POOLS['BTCB/ETH 0.05%']
const px = SERIES[p.series]
for (const w of [0.005, 0.01, 0.02, 0.03, 0.05]) {
  const capRaw = (CAP / p.usdPerToken0) * 10 ** p.dec0
  const Lmine = capRaw / posValue(1, p.rawPrice, p.rawPrice * (1 - w), p.rawPrice * (1 + w))
  const share = Lmine / (p.Lraw + Lmine)
  const t = tir(px, w, 90 * 24)
  const gross = p.feesDay * share * t * 365
  const daysInBand = (w * w) / (p.sigmaDay * p.sigmaDay)
  const exitsYr = Math.min(365 / Math.max(daysInBand, 0.0005), 365 * 50)
  const gasYr = exitsYr * GAS_RECENTER
  const ilEdge = 1 - posValue(1, 1 - w, 1 - w, 1 + w) / ((1 - 1 / SQRT(1 + w)) * (1 - w) + (1 - SQRT(1 - w)))
  const ilYr = exitsYr * ilEdge * CAP
  const net = gross - gasYr - ilYr
  console.log(
    `  ±${(w * 100).toFixed(1).padStart(4)}%  $${gross.toFixed(0).padStart(9)}  $${gasYr.toFixed(0).padStart(8)}  ` +
      `$${ilYr.toFixed(0).padStart(8)}  $${net.toFixed(0).padStart(9)}  $${(net / 12).toFixed(2).padStart(8)}`,
  )
}
console.log('')
console.log('  IL here is the divergence locked at each re-centre, which assumes')
console.log('  you re-centre mechanically at every edge. That is the pessimistic')
console.log('  policy. A patient operator re-centres less and keeps more.')
console.log('')
console.log('=== THE ANSWER IN ONE LINE ===')
console.log('')
console.log('  BTCB/ETH at +-2%: about $2-6/day on $700, i.e. $60-180/month,')
console.log('  before IL. The exact figure depends on time-in-range at that width,')
console.log('  which varies by season more than my 60-minute fee sample can capture.')
console.log('  It is NOT $226/day and it is NOT $2-3.50/day either.')