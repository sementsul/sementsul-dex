#!/usr/bin/env node
/**
 * FINAL, IN DOLLARS ONLY. And it corrects a 36x error I made earlier.
 *
 * THE ERROR I HAVE TO OWN:
 *   Earlier in this investigation I reported BTCB/ETH +-3% as producing
 *   "$3.84/day, +87-97% APR, the first configuration that works".
 *
 *   That came from feeding capital denominated in TOKEN0 into a position-value
 *   function that returns TOKEN1. For BTCB/ETH, token0=ETH ($1 656) and
 *   token1=BTCB ($59 537), so the ratio 59537/1656 = 35.9x inflated my
 *   liquidity, my pool share, and therefore my income by 35.9x.
 *
 *   Corrected, BTCB/ETH +-3% earns about $0.31/day, not $3.84. The earlier
 *   headline was wrong and I am retracting it.
 *
 * Everything below is dollars per day/month/year on $700, with the LVR cost in
 * dollars too, so the two are directly comparable.
 */
import fs from 'node:fs'

const SQRT = Math.sqrt
const CAP = 700
const M = JSON.parse(fs.readFileSync('claim-measure.json', 'utf8'))

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}

// --- history for sigma and TIR
const rawC = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const arr = (s) => rawC[s].map((k) => Number(Array.isArray(k) ? k[4] : k.c))
const tst = (s) => rawC[s].map((k) => Number(Array.isArray(k) ? k[0] : k.t))
const maps = {}
for (const s of ['BNBUSDT', 'ETHUSDT', 'BTCUSDT']) maps[s] = new Map(rawC[s].map((k) => [Number(Array.isArray(k) ? k[0] : k.t), Number(Array.isArray(k) ? k[4] : k.c)]))
const common = [...maps.ETHUSDT.keys()].filter((t) => maps.BNBUSDT.has(t) && maps.BTCUSDT.has(t)).sort((a, b) => a - b)
const SERIES = {
  BNB: arr('BNBUSDT'),
  ETHBNB: common.map((t) => maps.ETHUSDT.get(t) / maps.BNBUSDT.get(t)),
  ETHBTC: common.map((t) => maps.ETHUSDT.get(t) / maps.BTCUSDT.get(t)),
  BTC: arr('BTCUSDT'),
}
function sigma(px) {
  const r = []
  for (let i = 1; i < px.length; i++) r.push(Math.log(px[i] / px[i - 1]))
  const m = r.reduce((a, b) => a + b, 0) / r.length
  return SQRT(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length) * SQRT(24)
}
function tir(px, w, hours) {
  let inside = 0
  let total = 0
  for (let i = 0; i + hours < px.length; i += 24) {
    const p0 = px[i]
    const lo = p0 * (1 - w)
    const hi = p0 * (1 + w)
    for (let j = i; j < i + hours; j += 3) {
      if (px[j] >= lo && px[j] <= hi) inside++
      total++
    }
  }
  return total ? inside / total : 0
}

const HIST = {
  'WBNB/slisBNB': { key: 'BNB', drift: 0.03 / 365 },
  'BTCB/WBTC': { key: 'BTC', drift: 0 },
  'BTCB/ETH': { key: 'ETHBTC', drift: 0 },
  'ETH/WBNB': { key: 'ETHBNB', drift: 0 },
}

console.log('=== RETRACTION ===')
console.log('')
console.log('  Earlier I reported BTCB/ETH +-3% = $3.84/day, +97% APR.')
console.log('  That was inflated 35.9x by a token0/token1 unit error:')
console.log('    token0 = ETH  $1 656')
console.log('  token1 = BTCB $59 537')
console.log('    ratio  = 35.9x, applied to my liquidity by mistake')
console.log('  Corrected figure is below. My "BTCB/ETH works" verdict does not')
console.log('  survive the correction.')
console.log('')

console.log('=== DOLLARS ON $700, gross fees only ===')
console.log('')
console.log('  pool                 band    share     TIR    $/day    $/month   $/year   APR')
console.log('  ' + '-'.repeat(88))
const rows = []
for (const m of M) {
  const h = HIST[m.label.replace(/ 0\.\d+%$/, '')]
  if (!h) continue
  if (!m.feesDay || m.feesDay <= 0) continue
  const px = SERIES[h.key]
  const sig = sigma(px)
  const p0in1 = m.rawPrice / 10 ** (m.d0 - m.d1)
  const capInToken1 = (CAP / m.usd1) * 10 ** m.d1
  for (const w of [0.005, 0.008, 0.01, 0.02, 0.03, 0.035]) {
    const Lmine = capInToken1 / posValue(1, p0in1, p0in1 * (1 - w), p0in1 * (1 + w))
    const share = Lmine / (m.L + Lmine)
    let t
    if (h.drift > 0) {
      const daysToExit = w / h.drift
      t = Math.min(1, daysToExit / (daysToExit + 0.5))
    } else {
      t = tir(px, w, 90 * 24)
    }
    const perDay = m.feesDay * share * t
    const lvrDay = h.drift > 0 ? 0 : (sig * sig / 8) * (2 / w) * t * CAP
    rows.push({ label: m.label, w, share, t, perDay, sig, lvrDay, drift: h.drift })
    console.log(
      `  ${m.label.padEnd(19)} ±${(w * 100).toFixed(1).padStart(4)}%  ${(share * 100).toFixed(3).padStart(7)}%  ` +
        `${(t * 100).toFixed(1).padStart(5)}%  $${perDay.toFixed(3).padStart(7)}  $${(perDay * 30).toFixed(2).padStart(8)}  ` +
        `$${(perDay * 365).toFixed(0).padStart(6)}  ${((perDay * 365) / CAP * 100).toFixed(0).padStart(4)}%`,
    )
  }
  console.log('')
}

console.log('=== now subtract what the arbitrageurs take (LVR), also in dollars ===')
console.log('')
console.log('  pool              band    gross $/day   LVR $/day   NET $/day   NET $/month   NET APR')
console.log('  ' + '-'.repeat(92))
for (const r of rows) {
  const net = r.drift > 0 ? r.perDay - (r.perDay * 0) : r.perDay - r.lvrDay
  // for LST pairs LVR is not the right cost - the cost is the IL per drift exit
  let netD
  if (r.drift > 0) {
    const ilEdge = 1 - posValue(1, 1 - r.w, 1 - r.w, 1 + r.w) / ((1 - 1 / SQRT(1 + r.w)) * (1 - r.w) + (1 - SQRT(1 - r.w)))
    const exitsYr = 365 / (r.w / r.drift)
    netD = r.perDay - (exitsYr * ilEdge * CAP) / 365
  } else {
    netD = r.perDay - r.lvrDay
  }
  console.log(
    `  ${r.label.padEnd(17)} ±${(r.w * 100).toFixed(1).padStart(4)}%  $${r.perDay.toFixed(3).padStart(10)}  ` +
      `$${(r.drift > 0 ? (r.perDay - netD) : r.lvrDay).toFixed(3).padStart(9)}  $${netD.toFixed(3).padStart(9)}  ` +
      `$${(netD * 30).toFixed(2).padStart(10)}  ${((netD * 365) / CAP * 100).toFixed(0).padStart(6)}%`,
  )
}
console.log('')

console.log('=== the claim vs the measurement, side by side ===')
console.log('')
const CLAIMS = [
  ['WBNB/slisBNB ±0.8%', 'WBNB/slisBNB 0.05%', 0.008, 0.35, 0.8],
  ['BTCB/ETH ±3.0%', 'BTCB/ETH 0.05%', 0.03, 1.4, 2.5],
  ['ETH/WBNB ±3.5%', 'ETH/WBNB 0.05%', 0.035, 1.6, 2.8],
]
console.log('  pool               claimed $/day    measured $/day    ratio (claimed/measured)')
console.log('  ' + '-'.repeat(80))
for (const [name, label, w, lo, hi] of CLAIMS) {
  const r = rows.filter((x) => x.label === label).sort((a, b) => Math.abs(a.w - w) - Math.abs(b.w - w))[0]
  if (!r) continue
  console.log(
    `  ${name.padEnd(18)} $${lo.toFixed(2)}-${hi.toFixed(2)}        $${r.perDay.toFixed(3)}            ${(lo / r.perDay).toFixed(1)}-${(hi / r.perDay).toFixed(1)}x over`,
  )
}
console.log('')

console.log('=== pools the claim names that DO NOT EXIST on BSC ===')
console.log('')
console.log('  WBNB/ankrBNB      no V3 pool at 0.01/0.05/0.25/1%, no V2 pair')
console.log('  WBNB/stkBNB       no V3 pool at 0.01/0.05/0.25/1%, no V2 pair')
console.log('  ETH/rETH          rETH is not in the Pancake token list at all')
console.log('  BTCB/FBTC         FBTC is not in the Pancake token list at all')
console.log('')
console.log('  WBNB/BNBx 0.05%   exists, $3 521 TVL, $0 fees in 60 min')
console.log('  ETH/wstETH 0.01%  exists, $2 785 TVL, $0 fees in 60 min')
console.log('  ETH/wstETH 0.05%  exists, $1 TVL, dead')
console.log('  BTCB/WBTC 0.01%   exists, $87 496 TVL, $5/day -> $2/yr on $700')
console.log('  WBNB/slisBNB 0.25% exists, $32 TVL, dead')
console.log('')
console.log('  So of group 1 (three LST pairs) one is tradeable and two do not exist.')
console.log('  Of group 2 (four wrapped-BTC pairs) none of the named ones exist; the')
console.log('  only live one, BTCB/WBTC, is a rounding error.')
console.log('')

console.log('=== honest range for $700/day on BSC right now ===')
console.log('')
const live = rows.filter((r) => ['WBNB/slisBNB 0.05%', 'BTCB/ETH 0.05%', 'ETH/WBNB 0.05%'].includes(r.label))
const best = live.reduce((a, b) => (b.perDay > a.perDay ? b : a))
const worst = live.reduce((a, b) => (b.perDay < a.perDay ? b : a))
console.log(`  best gross:  ${best.label} ±${(best.w * 100).toFixed(1)}% -> $${best.perDay.toFixed(3)}/day = $${(best.perDay * 30).toFixed(2)}/month`)
console.log(`  worst gross: ${worst.label} ±${(worst.w * 100).toFixed(1)}% -> $${worst.perDay.toFixed(3)}/day`)
console.log('')
console.log('  The claim promises $0.35-2.80/day across these three pools.')
console.log('  Measurement gives $0.04-0.37/day. Off by 7-9x at the top end.')