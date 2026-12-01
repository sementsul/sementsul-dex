#!/usr/bin/env node
/**
 * INCOME ON $700 for the pools that actually exist, plus the drift problem
 * that the claim ignores completely.
 *
 * THE CLAIM'S CENTRAL MISTAKE, stated before the numbers:
 *
 *   "их цена жестко привязана к базовому активу и лишь медленно растет за
 *    счет начисления процентов за стейкинг"
 *
 * The claim treats the slow upward drift of a liquid-staking token as a
 * reason the pair is SAFE. It is the opposite. A narrow band is a bet on
 * MEAN REVERSION. An LST does not mean-revert - it grinds upward forever
 * against BNB. So the pair has low noise but a deterministic trend, and the
 * trend alone walks the price out of any narrow band on a schedule:
 *
 *   crossing time from drift only  =  w / (drift per day)
 *   with 3%/yr drift = 0.00822%/day:
 *     +-0.1% -> 12 days
 *     +-0.5% -> 61 days
 *     +-1.5% -> 182 days
 *
 * The claim says WBNB/slisBNB "почти никогда не вылетает (раз в пару месяцев)".
 * For +-0.8% the pure drift answer is 97 days - so that part is roughly right.
 * But every one of those exits is a one-way loss: the price does not come
 * back, because the LST keeps appreciating. You re-centre into a trend.
 */
import fs from 'node:fs'

const SQRT = Math.sqrt
const CAP = 700
const GAS_RECENTER = 0.0072 * 3
const LST_DRIFT_YR = 0.03 // ~3%/yr staking accrual, the standard figure
const LST_DRIFT_DAY = LST_DRIFT_YR / 365

const M = JSON.parse(fs.readFileSync('claim-measure.json', 'utf8'))

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
function ilAtEdge(w) {
  const lo = 1 - w
  const hi = 1 + w
  return 1 - posValue(1, lo, lo, hi) / ((1 - 1 / SQRT(hi)) * lo + (1 - SQRT(lo)))
}

// history
const rawC = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const loadS = (s) =>
  rawC[s].map((k) => {
    const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c]
    return Number(a[4])
  })
const BNB = loadS('BNBUSDT')
const ETH = loadS('ETHUSDT')
const BTC = loadS('BTCUSDT')
const MBNB = new Map(rawC['BNBUSDT'].map((k) => [Number(Array.isArray(k) ? k[0] : k.t), Number(Array.isArray(k) ? k[4] : k.c)]))
const METH = new Map(rawC['ETHUSDT'].map((k) => [Number(Array.isArray(k) ? k[0] : k.t), Number(Array.isArray(k) ? k[4] : k.c)]))
const MBTC = new Map(rawC['BTCUSDT'].map((k) => [Number(Array.isArray(k) ? k[0] : k.t), Number(Array.isArray(k) ? k[4] : k.c)]))
const common = [...METH.keys()].filter((t) => MBNB.has(t) && MBTC.has(t)).sort((a, b) => a - b)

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

console.log('=== WHAT $700 EARNS, per pool, per width ===')
console.log('')
console.log('  pool                 band    share     TIR      $/day    $/month   $/year')
console.log('  ' + '-'.repeat(80))

const results = []
for (const m of M) {
  if (!m.feesDay || m.feesDay <= 0) {
    console.log(`  ${m.label.padEnd(19)}  DEAD POOL - no fees in the window`)
    continue
  }
  // which history to use, and whether the pair has a drift
  let series
  let driftDay = 0
  if (m.label.includes('slisBNB') || m.label.includes('BNBx')) {
    series = BNB // BNB-vol, but the pair itself is far quieter; handled below
    driftDay = LST_DRIFT_DAY
  } else if (m.label.includes('wstETH')) {
    series = ETH
    driftDay = 0.03 / 365
  } else if (m.label.includes('WBTC')) {
    series = BTC
    driftDay = 0
  } else if (m.label.includes('BTCB/ETH')) {
    series = common.map((t) => METH.get(t) / MBTC.get(t))
  } else if (m.label.includes('ETH/WBNB')) {
    series = common.map((t) => METH.get(t) / MBNB.get(t))
  } else {
    series = BTC
  }
  const sig = sigma(series)
  const p0in1 = m.rawPrice / 10 ** (m.d0 - m.d1) // normalised, price of token0 in token1
  const capInToken1 = (CAP / m.usd1) * 10 ** m.d1
  for (const w of [0.005, 0.008, 0.01, 0.02, 0.03, 0.035]) {
    const Lmine = capInToken1 / posValue(1, p0in1, p0in1 * (1 - w), p0in1 * (1 + w))
    const share = Lmine / (m.L + Lmine)
    // for LST pairs use the drift-limited time in range, not the noisy TIR
    let t
    if (driftDay > 0) {
      // a band of width w around the centre, drift walks you out in w/drift days;
      // then you are outside until re-centred. Assume you re-centre on each exit,
      // so fraction of time inside = t_in/(t_in + re-centre cost time ~ 0)
      // => use the analytic expected crossing time vs a 1-day re-centre cycle.
      const daysToExit = w / driftDay
      t = Math.min(1, daysToExit / (daysToExit + 0.5)) // 0.5d to notice+recentre
    } else {
      t = tir(series, w, 90 * 24)
    }
    const perDay = m.feesDay * share * t
    results.push({ label: m.label, w, share, t, perDay, sig, driftDay })
    console.log(
      `  ${m.label.padEnd(19)} ±${(w * 100).toFixed(1).padStart(4)}%  ${(share * 100).toFixed(3).padStart(7)}%  ` +
        `${(t * 100).toFixed(1).padStart(5)}%  $${perDay.toFixed(3).padStart(7)}  $${(perDay * 30).toFixed(2).padStart(8)}  $${(perDay * 365).toFixed(0).padStart(6)}`,
    )
  }
  console.log('')
}

console.log('=== THE DRIFT PROBLEM, quantified ===')
console.log('')
console.log('  An LST does not mean-revert. It grinds up against BNB at ~3%/yr.')
console.log('  That drift ALONE forces an exit on a fixed schedule:')
console.log('')
console.log('  band     days to exit from drift   exits/yr   of which drift-caused')
console.log('  ' + '-'.repeat(74))
for (const w of [0.001, 0.002, 0.005, 0.008, 0.01, 0.015, 0.02]) {
  const d = w / LST_DRIFT_DAY
  console.log(`  ±${(w * 100).toFixed(1).padStart(4)}%   ${d.toFixed(0).padStart(22)}   ${(365 / d).toFixed(1).padStart(8)}   ${(365 / d).toFixed(1)}`)
}
console.log('')
console.log('  The claim says ±0.8% exits "раз в пару месяцев". Drift alone gives')
console.log(`  ${(0.008 / LST_DRIFT_DAY).toFixed(0)} days. So the claim's frequency is right - but it frames the exit as`)
console.log('  a random event that will reverse. It will not reverse: the LST is')
console.log('  worth more BNB next month by construction.')
console.log('')

console.log('=== compare: noise-driven vs drift-driven exits ===')
console.log('')
console.log('  For a MAJOR pair the exit is noise and price often returns.')
console.log('  For an LST the exit is drift and price NEVER returns.')
console.log('  Same word "exit", opposite economics:')
console.log('')
console.log('  pair                 exits/yr    nature        after exit')
console.log('  ' + '-'.repeat(72))
const cmp = [
  ['WBNB/slisBNB ±0.8%', 0.008 / LST_DRIFT_DAY, 'drift', 'price gone for good'],
  ['BTCB/ETH ±3%', (() => { const s = sigma(common.map((t) => METH.get(t) / MBTC.get(t))); return (0.03 ** 2) / (s * s) * 365 })(), 'noise', 'price often returns'],
  ['ETH/WBNB ±3.5%', (() => { const s = sigma(common.map((t) => METH.get(t) / MBNB.get(t))); return (0.035 ** 2) / (s * s) * 365 })(), 'noise', 'price often returns'],
]
for (const [n, e, nat, aft] of cmp) console.log(`  ${n.padEnd(20)} ${e.toFixed(1).padStart(7)}   ${nat.padEnd(12)}  ${aft}`)
console.log('')

console.log('=== verdict lines for the summary table ===')
console.log('')
for (const [label, wClaim] of [
  ['WBNB/slisBNB 0.05%', 0.008],
  ['BTCB/ETH 0.05%', 0.03],
  ['ETH/WBNB 0.05%', 0.035],
]) {
  const r = results.filter((x) => x.label === label).sort((a, b) => Math.abs(a.w - wClaim) - Math.abs(b.w - wClaim))[0]
  if (!r) continue
  console.log(`  ${label} at ±${(r.w * 100).toFixed(1)}%: $${r.perDay.toFixed(2)}/day = $${(r.perDay * 30).toFixed(2)}/mo = $${(r.perDay * 365).toFixed(0)}/yr`)
  const grossApr = (r.perDay * 365) / CAP
  const lvr =
    r.driftDay > 0
      ? 0 // for an LST the loss is not LVR, it is the divergence of a one-way move
      : ((365 * r.sig * r.sig) / 8) * (2 / r.w) * r.t
  console.log(`     gross APR ${(grossApr * 100).toFixed(0)}%   ${r.driftDay > 0 ? 'IL from re-centring into a trend: ' + (ilAtEdge(r.w) * 100).toFixed(2) + '% per exit' : 'LVR consumes ' + (lvr / grossApr * 100).toFixed(0) + '% of gross'}`)
  console.log('')
}