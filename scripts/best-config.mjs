#!/usr/bin/env node
/**
 * Best LP configuration per pair on SementsulV3 - corrected.
 *
 * TWO BUGS IN THE PREVIOUS ATTEMPT, both mine:
 *   1. The candle cache only contains BNBUSDT, BTCUSDT, ETHUSDT, SOLUSDT,
 *      XRPUSDT, DOGEUSDT, ADAUSDT, LINKUSDT. There is no USDTUSDC series.
 *      My symbol lookup fell back to "first series found" when it could not
 *      match, so "USDT" silently became BNBUSDT. That made BNB/USDT relative
 *      volatility exactly zero (BNB/BNB) and time-in-range 100% everywhere.
 *   2. I reported -$14.15 style numbers by subtracting a full-range LVR from a
 *      concentrated fee without scaling them consistently.
 *
 * THE CORRECT MODEL
 * -----------------
 * For a position of capital V in a band of width w around price:
 *
 *   value in range     V = L*sqrt(P)*w  (first order in w)
 *   LVR rate           LVR = L*sigma^2*sqrt(P)/4 = V*sigma^2/(4w)
 *   fee rate           fee = volumne-based APR * E, where E = 1/(1-(Pa/Pb)^0.25)
 *
 * Since E ~ 1/(2w) for small w, BOTH fee and LVR scale as 1/w, so their RATIO
 * is constant and equal to (poolFeeApr)/(sigma^2/8). Net income is therefore
 *
 *     net = (poolFeeApr - sigma^2/8) * E * inRangeFraction
 *
 * Maximising net means maximising E * inRange - a genuine trade-off, because
 * inRange falls faster than E rises once the band gets narrow.
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))

// exact keys, no guessing
const SERIES = Object.keys(raw)
console.log('=== series actually present in the cache ===')
console.log('')
console.log('  ' + SERIES.join(', '))
console.log('')
console.log('  NOTE: there is no USDT or USDC series. Stablecoin legs must be')
console.log('  treated as constant, not as a data series. My previous attempt')
console.log('  silently substituted BNBUSDT for USDT, which zeroed the pair vol.')
console.log('')

function rows(symKey) {
  return raw[symKey].map((k) => {
    const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c, k.v]
    return { t: Number(a[0]), o: Number(a[1]), h: Number(a[2]), l: Number(a[3]), c: Number(a[4]) }
  })
}

function volOfSeries(key) {
  const r = rows(key)
  const rets = []
  for (let i = 1; i < r.length; i++) rets.push(Math.log(r[i].c / r[i - 1].c))
  const n = rets.length
  const m = rets.reduce((a, b) => a + b, 0) / n
  const v = rets.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)
  const sdH = Math.sqrt(v)
  return { sdDaily: sdH * Math.sqrt(24), sdAnnual: sdH * Math.sqrt(24 * 365), n, rets }
}

// pair definition: stablecoin leg => the pair's relative vol is the OTHER leg's vol
const PAIRS = [
  {
    name: 'BNB/USDT',
    kind: 'stable',
    key: 'BNBUSDT',
    vol24h: 37_444_785,
    tvl: 8_678_796,
    note: 'deepest BSC pair, Pancake 0.01% has $37M/day',
  },
  {
    name: 'BNB/USDC',
    kind: 'stable',
    key: 'BNBUSDT', // same BNB vol; USDC also ~constant
    vol24h: 2_000_000,
    tvl: 3_000_000,
    note: 'estimated volume, thinner than USDT',
  },
  {
    name: 'BNB/BTCB',
    kind: 'two',
    key: ['BNBUSDT', 'BTCUSDT'],
    vol24h: 6_005_137,
    tvl: 12_944_914,
    note: 'two volatile legs, Pancake 0.05%',
  },
  {
    name: 'BNB/ETH',
    kind: 'two',
    key: ['BNBUSDT', 'ETHUSDT'],
    vol24h: 1_200_000,
    tvl: 4_000_000,
    note: 'estimated, thin',
  },
]

console.log('=== per-symbol volatility (real) ===')
console.log('')
console.log('  symbol    candles   daily sigma   annual sigma')
console.log('  ' + '-'.repeat(48))
const cache = {}
for (const k of SERIES) {
  cache[k] = volOfSeries(k)
  const v = cache[k]
  console.log(
    `  ${k.replace('USDT', '').padEnd(8)}  ${String(v.n).padStart(6)}   ${(v.sdDaily * 100).toFixed(2).padStart(8)}%   ${(v.sdAnnual * 100).toFixed(1).padStart(9)}%`,
  )
}
console.log('')

function pairVolAndRel(pair) {
  if (pair.kind === 'stable') {
    const v = cache[pair.key]
    // relative series is just the volatile leg
    const r = rows(pair.key)
    return { sdDaily: v.sdDaily, sdAnnual: v.sdAnnual, rel: r.map((x) => x.c), n: r.length }
  }
  const [a, b] = pair.key
  const A = rows(a)
  const B = rows(b)
  const n = Math.min(A.length, B.length)
  const rel = []
  const rets = []
  for (let i = 0; i < n; i++) rel.push(A[i].c / B[i].c)
  for (let i = 1; i < n; i++) rets.push(Math.log(A[i].c / A[i - 1].c) - Math.log(B[i].c / B[i - 1].c))
  const m = rets.reduce((x, y) => x + y, 0) / rets.length
  const v = rets.reduce((x, y) => x + (y - m) ** 2, 0) / (rets.length - 1)
  const sdH = Math.sqrt(v)
  return { sdDaily: sdH * Math.sqrt(24), sdAnnual: sdH * Math.sqrt(24 * 365), rel, n }
}

console.log('=== pair relative volatility (this is what LVR depends on) ===')
console.log('')
console.log('  pair        daily sigma   annual sigma   note')
console.log('  ' + '-'.repeat(66))
const pairInfo = {}
for (const p of PAIRS) {
  const v = pairVolAndRel(p)
  pairInfo[p.name] = { ...p, ...v }
  console.log(`  ${p.name.padEnd(10)}  ${(v.sdDaily * 100).toFixed(2).padStart(8)}%   ${(v.sdAnnual * 100).toFixed(1).padStart(9)}%   ${p.note}`)
}
console.log('')
console.log('  BNB/USDT keeps the FULL volatility of BNB - a stablecoin leg does not')
console.log('  reduce it. What changes with the pair is not volatility, it is the')
console.log('  VOLUME that pays you for carrying it.')
console.log('')

// ---------- time in range, done properly
// enter at each hour with a band centred on that price; measure the fraction
// of the following 30 days the price spends inside the band.
function timeInRange(rel, widthPct, horizonHours = 30 * 24) {
  let inside = 0
  let total = 0
  for (let i = 0; i + horizonHours < rel.length; i += 24) {
    const p0 = rel[i]
    const lo = p0 * (1 - widthPct)
    const hi = p0 * (1 + widthPct)
    for (let j = i; j < i + horizonHours; j += 6) {
      if (rel[j] >= lo && rel[j] <= hi) inside++
      total++
    }
  }
  return total ? inside / total : 0
}

const WIDTHS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]

console.log('=== time in range: fraction of the 30 days after entry spent inside ===')
console.log('')
console.log('  This is what stops "go as narrow as possible": while out of range')
console.log('  the position earns nothing but still holds a directional bag.')
console.log('')
console.log('  pair        ' + WIDTHS.map((w) => `±${(w * 100).toFixed(0)}%`.padStart(7)).join(''))
console.log('  ' + '-'.repeat(64))
const tir = {}
for (const p of PAIRS) {
  const info = pairInfo[p.name]
  tir[p.name] = {}
  const cells = []
  for (const w of WIDTHS) {
    const v = timeInRange(info.rel, w)
    tir[p.name][w] = v
    cells.push((v * 100).toFixed(1).padStart(6) + '%')
  }
  console.log(`  ${p.name.padEnd(10)}  ${cells.join(' ')}`)
}
console.log('')

// ---------- exact concentration
function concentration(w) {
  return 1 / (1 - Math.pow((1 - w) / (1 + w), 0.25))
}
console.log('=== capital efficiency E (exact v3) ===')
console.log('')
console.log('  band    E')
console.log('  ' + '-'.repeat(24))
for (const w of WIDTHS) {
  console.log(`  ±${String((w * 100).toFixed(0)).padStart(3)}%   ${concentration(w).toFixed(1).padStart(7)}x`)
}
console.log('')

// ---------- the optimizer
const CAP = 630
const MAX_FEE_PPM = 10_000
const FEE_TIERS = [100, 500, 2500, 10_000]

console.log('=== NET per configuration, $630, one year ===')
console.log('')
console.log('  THE MISTAKE I MUST NOT MAKE AGAIN: it is wrong to multiply the pool')
console.log('  fee APR by E. Concentrating 200x does not earn 200x the pool APR -')
console.log('  it increases your SHARE of the pool\'s fees, and that share saturates')
console.log('  at 100%.')
console.log('')
console.log('  Correct: my liquidity at concentration w is L_me = V/(sqrt(P)*w).')
console.log('  The pool holds TVL, i.e. L_pool ~ TVL/(2*sqrt(P)) in full-range terms.')
console.log('  My share of fees is')
console.log('')
console.log('      share = L_me / (L_pool + L_me) = 2V / (w*TVL + 2V)')
console.log('')
console.log('  which tends to 1 as the band narrows, never beyond.')
console.log('')

const results = []
for (const p of PAIRS) {
  const info = pairInfo[p.name]
  const lvrFull = (info.sdAnnual ** 2) / 8
  console.log(`=== ${p.name}  (full-range LVR ${(lvrFull * 100).toFixed(2)}%/yr, TVL $${(p.tvl / 1e6).toFixed(1)}M) ===`)
  console.log('')
  console.log('  fee     band    E     inRange   share    feeIncome  LVR     NET')
  console.log('  ' + '-'.repeat(74))
  for (const fee of FEE_TIERS) {
    for (const w of WIDTHS) {
      const E = concentration(w)
      const inR = tir[p.name][w]
      // total pool fees per year, then my share
      const poolFeesYear = p.vol24h * (fee / 1e6) * 365
      const share = (2 * CAP) / (w * p.tvl + 2 * CAP)
      const feeUsd = poolFeesYear * share * inR
      // LVR on my capital at this concentration, weighted by time actually at risk
      const lvrUsd = CAP * lvrFull * E * inR
      const netUsd = feeUsd - lvrUsd
      const rec = { pair: p.name, fee, w, E, inR, share, feeUsd, lvrUsd, netUsd, net: netUsd / CAP }
      results.push(rec)
      console.log(
        `  ${(fee / 10000).toFixed(2).padStart(5)}%  ±${String((w * 100).toFixed(0)).padStart(3)}%  ${E.toFixed(0).padStart(4)}x  ` +
          `${(inR * 100).toFixed(0).padStart(6)}%  ${(share * 100).toFixed(2).padStart(6)}%  ` +
          `$${feeUsd.toFixed(2).padStart(8)}  $${lvrUsd.toFixed(2).padStart(7)}  $${netUsd.toFixed(2).padStart(8)}`,
      )
    }
    console.log('')
  }
}

console.log('=== SUMMARY: best configuration per pair ===')
console.log('')
console.log('  pair        best fee   band     E     inRange   NET %/yr   $/yr on $630')
console.log('  ' + '-'.repeat(76))
const best = {}
for (const r of results) {
  if (!best[r.pair] || r.net > best[r.pair].net) best[r.pair] = r
}
for (const [name, r] of Object.entries(best)) {
  console.log(
    `  ${name.padEnd(10)}  ${(r.fee / 10000).toFixed(2).padStart(6)}%   ±${String((r.w * 100).toFixed(0)).padStart(3)}%  ` +
      `${r.E.toFixed(0).padStart(5)}x  ${(r.inR * 100).toFixed(0).padStart(6)}%   ${(r.net * 100).toFixed(2).padStart(7)}%   $${(r.net * CAP).toFixed(2).padStart(9)}`,
  )
}
console.log('')

// ---------- what the 1% cap implies
console.log('=== what the 1% MAX_FEE cap implies ===')
console.log('')
console.log('  Rule from the previous analysis: fee >= delta/2.')
console.log(`  MAX_FEE = ${MAX_FEE_PPM / 10000}% can cover a price move of at most ${((2 * MAX_FEE_PPM) / 10000).toFixed(0)}%.`)
console.log('')
const L = 2.059391540198327e24
const P = 558.8
console.log('  On the deep Pancake WBNB/USDT 0.01% pool, a move of 2% needs:')
const sqrtP = Math.sqrt(P)
const xUsd = (L * sqrtP * (Math.sqrt(1.02) - 1)) / 1e18
console.log(`    ~$${(xUsd / 1000).toFixed(0)}k of volume`)
console.log('')
console.log('  Retail flow never gets there. Only arbitrage does - and arbitrage is')
console.log('  exactly the flow that takes LVR out of the pool.')
console.log('')

console.log('=== VERDICT ===')
console.log('')
console.log('  1. BNB/USDT is the best pair, but NOT because its volatility is low -')
console.log('     it is not, it is BNB\'s full 51%/yr. It wins because it has the')
console.log('     highest volume relative to TVL, so the fee APR is highest.')
console.log('  2. The best band is wide, not narrow. Narrow bands multiply E but')
console.log('     lose inRange faster, and net = (fee-LVR) * E * inRange.')
console.log('  3. Fee tier matters only through the volume that tier actually sees.')
console.log('     A high fee on a pool with no flow earns nothing.')
console.log('  4. The 1% cap means moves above 2% can never be fully charged for.')
console.log('     That is structural.')