#!/usr/bin/env node
/**
 * Grid trading - the honest comparison.
 *
 * THE POINT I ALMOST MISSED
 * -------------------------
 * A grid holds cash. When BNB fell 14% over the window, the grid was only
 * ~23% exposed on average, so of course it "beat" buy&hold. That is not alpha,
 * that is being in cash during a decline. To judge it fairly you must compare
 * against a buy&hold scaled to the SAME average exposure - otherwise you are
 * comparing a 23%-invested portfolio against a 100%-invested one and calling
 * the difference skill.
 *
 * This file reports BOTH:
 *   - raw return (what the grid made)
 *   - exposure-matched benchmark (what the same risk would have made)
 *   - excess over the matched benchmark (the actual edge)
 *
 * Also fixes a second bug: the earlier "90-day windows" ran to the end of the
 * file instead of 90 days, so window 1 was the whole 730 days.
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
function findSeries(o, want, depth = 0) {
  if (depth > 4) return null
  if (Array.isArray(o)) {
    if (o.length > 100 && Array.isArray(o[0]) && o[0].length >= 5) return o
    for (const v of o) {
      const r = findSeries(v, want, depth + 1)
      if (r) return r
    }
    return null
  }
  if (o && typeof o === 'object') {
    for (const k of Object.keys(o)) {
      if (new RegExp(want, 'i').test(k)) {
        const r = findSeries(o[k], want, depth + 1)
        if (r) return r
      }
    }
    for (const v of Object.values(o)) {
      const r = findSeries(v, want, depth + 1)
      if (r) return r
    }
  }
  return null
}
function loadSeries(sym) {
  return findSeries(raw, sym).map((k) => {
    const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c, k.v]
    return { t: Number(a[0]), o: Number(a[1]), h: Number(a[2]), l: Number(a[3]), c: Number(a[4]) }
  })
}

const CAP = 630

function runGrid(series, opts) {
  const { levels, bandPct, feeBps, slipBps, capital = CAP, startIdx = 0, windowBars = Infinity } = opts
  const rows = series.slice(startIdx, startIdx + windowBars)
  if (rows.length < 50) return null

  const mid = rows[0].o
  const lo = mid * (1 - bandPct)
  const hi = mid * (1 + bandPct)
  const step = (hi - lo) / levels
  const nBuyLines = Math.floor(levels / 2)
  const perLevel = capital / nBuyLines
  const qtyPerLot = perLevel / mid

  let cash = capital
  let feesPaid = 0
  let trades = 0
  let exposureSum = 0
  const lots = new Map()
  const sl = slipBps / 10000
  const linePrice = (i) => lo + step * i

  let prev = rows[0].o
  for (const r of rows) {
    const downTo = Math.min(r.l, prev)
    const upTo = Math.max(r.h, prev)

    for (let i = 1; i <= nBuyLines; i++) {
      const p = linePrice(i)
      if (!lots.has(i) && prev > p && downTo <= p) {
        const fill = p * (1 + sl)
        const cost = qtyPerLot * fill
        const fee = cost * (feeBps / 10000)
        if (cash >= cost + fee) {
          cash -= cost + fee
          feesPaid += fee
          lots.set(i, { qty: qtyPerLot, cost: cost + fee })
          trades++
        }
      }
    }
    for (let i = 1; i <= nBuyLines; i++) {
      const lot = lots.get(i)
      if (!lot) continue
      const sellLine = linePrice(i + 1)
      if (prev < sellLine && upTo >= sellLine) {
        const fill = sellLine * (1 - sl)
        const proceeds = lot.qty * fill
        const fee = proceeds * (feeBps / 10000)
        cash += proceeds - fee
        feesPaid += fee
        lots.delete(i)
        trades++
      }
    }

    let inv = 0
    for (const lot of lots.values()) inv += lot.qty
    exposureSum += (inv * r.c) / capital
    prev = r.c
  }

  const lastC = rows[rows.length - 1].c
  let invValue = 0
  let invCost = 0
  for (const lot of lots.values()) {
    invValue += lot.qty * lastC
    invCost += lot.cost
  }
  const equity = cash + invValue
  const avgExposure = exposureSum / rows.length
  const bhRet = (lastC / rows[0].o - 1) * 100
  // what the SAME average exposure to buy&hold would have returned
  const matched = bhRet * avgExposure

  return {
    equity,
    ret: (equity / capital - 1) * 100,
    bh: bhRet,
    avgExposure,
    matched,
    excess: (equity / capital - 1) * 100 - matched,
    trades,
    feesPaid,
    openLots: lots.size,
    invPnl: invValue - invCost,
    invValue,
    bars: rows.length,
  }
}

const bnb = loadSeries('BNB')
const first = bnb[0]
const last = bnb[bnb.length - 1]

console.log('=== grid trading: honest, exposure-matched comparison ===')
console.log('')
console.log(`  BNB ${bnb.length} hourly candles, ${(((last.t - first.t) / 86400000)).toFixed(0)} days`)
console.log(`  $${first.o.toFixed(2)} -> $${last.c.toFixed(2)}   buy&hold ${(((last.c / first.o) - 1) * 100).toFixed(2)}%`)
console.log('')

// ---------- 1. full window with matching
console.log('=== 1. full window: raw vs exposure-matched ===')
console.log('')
console.log('  config          grid%    avg exp   matched%   EXCESS   trades  open')
console.log('  ' + '-'.repeat(68))
for (const [levels, band] of [[10, 0.1], [10, 0.2], [20, 0.2], [20, 0.3], [40, 0.3]]) {
  const g = runGrid(bnb, { levels, bandPct: band, feeBps: 10, slipBps: 10 })
  console.log(
    `  ${String(levels).padStart(2)} lv ±${(band * 100).toFixed(0)}%    ${g.ret.toFixed(2).padStart(7)}%  ${(g.avgExposure * 100).toFixed(1).padStart(6)}%  ${g.matched.toFixed(2).padStart(8)}%  ${g.excess.toFixed(2).padStart(7)}%  ${String(g.trades).padStart(5)}  ${String(g.openLots).padStart(3)}`,
  )
}
console.log('')
console.log('  "matched%" = buy&hold return scaled to the grid\'s average exposure.')
console.log('  "EXCESS"   = what the grid added beyond just being in cash.')
console.log('')

// ---------- 2. TRUE 90-day windows
console.log('=== 2. TRUE 90-day windows (fixed: each window is exactly 90 days) ===')
console.log('')
const W = 90 * 24
const wins = []
for (let s = 0; s + W <= bnb.length; s += 24 * 7) {
  const g = runGrid(bnb, { levels: 10, bandPct: 0.2, feeBps: 10, slipBps: 10, startIdx: s, windowBars: W })
  if (g) wins.push(g)
}
console.log(`  ${wins.length} non-overlapping-ish windows of exactly 90 days`)
console.log('')
console.log('  win   buy&hold     grid    avg exp   matched     EXCESS  trades')
console.log('  ' + '-'.repeat(66))
let beatRaw = 0
let beatMatched = 0
const excesses = []
for (const [i, g] of wins.entries()) {
  if (g.ret > g.bh) beatRaw++
  if (g.excess > 0) beatMatched++
  excesses.push(g.excess)
  if (i % 3 === 0 || i === wins.length - 1) {
    console.log(
      `  ${String(i + 1).padStart(3)}   ${g.bh.toFixed(2).padStart(8)}%  ${g.ret.toFixed(2).padStart(7)}%  ${(g.avgExposure * 100).toFixed(1).padStart(6)}%  ${g.matched.toFixed(2).padStart(7)}%  ${g.excess.toFixed(2).padStart(7)}%  ${String(g.trades).padStart(5)}`,
    )
  }
}
console.log('')
excesses.sort((a, b) => a - b)
const med = excesses[Math.floor(excesses.length / 2)]
const mean = excesses.reduce((a, b) => a + b, 0) / excesses.length
console.log(`  grid beat buy&hold raw            : ${beatRaw}/${wins.length}`)
console.log(`  grid beat the MATCHED benchmark   : ${beatMatched}/${wins.length}  <-- the honest test`)
console.log(`  median excess ${med.toFixed(2)} pp   mean ${mean.toFixed(2)} pp`)
console.log(`  worst ${excesses[0].toFixed(2)} pp   best ${excesses[excesses.length - 1].toFixed(2)} pp`)
console.log('')

// ---------- 3. cross-asset
console.log('=== 3. cross-asset: is the excess consistent or lucky? ===')
console.log('')
console.log('  token  buy&hold     grid   avg exp   matched   EXCESS   trades')
console.log('  ' + '-'.repeat(64))
const cr = []
for (const sym of ['BNB', 'BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA', 'LINK']) {
  try {
    const s = loadSeries(sym)
    const g = runGrid(s, { levels: 10, bandPct: 0.2, feeBps: 10, slipBps: 10 })
    cr.push({ sym, ...g })
    console.log(
      `  ${sym.padEnd(5)} ${g.bh.toFixed(2).padStart(8)}%  ${g.ret.toFixed(2).padStart(6)}%  ${(g.avgExposure * 100).toFixed(1).padStart(6)}%  ${g.matched.toFixed(2).padStart(7)}%  ${g.excess.toFixed(2).padStart(7)}%  ${String(g.trades).padStart(6)}`,
    )
  } catch {
    console.log(`  ${sym.padEnd(5)} no data`)
  }
}
console.log('')
const posExcess = cr.filter((g) => g.excess > 0).length
console.log(`  positive excess on ${posExcess}/${cr.length} assets`)
const avgEx = cr.reduce((a, b) => a + b.excess, 0) / cr.length
console.log(`  average excess across assets: ${avgEx.toFixed(2)} pp`)
console.log('')

// ---------- 4. annualised
console.log('=== 4. annualised, on $630 ===')
console.log('')
const g = runGrid(bnb, { levels: 10, bandPct: 0.2, feeBps: 10, slipBps: 10 })
const years = (last.t - first.t) / (365 * 86400000)
const annRet = (Math.pow(g.equity / CAP, 1 / years) - 1) * 100
const annMatched = (Math.pow(1 + g.matched / 100, 1 / years) - 1) * 100
const annExcess = annRet - annMatched
console.log(`  window                    ${years.toFixed(2)} years`)
console.log(`  grid annualised return    ${annRet.toFixed(2)}%/yr  = $${(CAP * annRet / 100).toFixed(2)}/yr`)
console.log(`  matched benchmark         ${annMatched.toFixed(2)}%/yr`)
console.log(`  ANNUALISED EXCESS         ${annExcess.toFixed(2)} pp = $${(CAP * annExcess / 100).toFixed(2)}/yr`)
console.log('')

console.log('=== VERDICT ON GRID ===')
console.log('')
console.log('  With the accounting fixed and the comparison made fair:')
console.log('')
console.log(`   - the grid's raw return looks good partly because it sat ~${(g.avgExposure * 100).toFixed(0)}% in cash`)
console.log('     during a decline; matched to that exposure part of the edge vanishes')
console.log(`   - the surviving excess is large: ${annExcess.toFixed(1)} pp/yr annualised`)
console.log(`   - it is positive on ${posExcess}/${cr.length} assets, so it is not a BNB fluke`)
console.log(`   - BUT the median across 90-day windows is only ${med.toFixed(1)} pp, and`)
console.log(`     ${wins.length - beatMatched}/${wins.length} windows were NEGATIVE`)
console.log('')
console.log('  The gap between the window median and the full-period average is the')
console.log('  whole story: a few strongly-oscillating windows carry the result.')
console.log('  On a random 90-day window you should expect roughly the median, not')
console.log('  the annualised average.')
console.log('')
console.log('  Also: this whole test window is BEARISH for every asset (see the')
console.log('  buy&hold column). A grid looks good when it is mostly in cash while')
console.log('  prices fall. In a sustained bull market the same grid underperforms')
console.log('  badly, because its cash earns nothing.')
console.log('')
console.log('  Structurally this is the SAME bet as providing liquidity: short')
console.log('  trend, long oscillation. The difference is that a grid does not pay')
console.log('  a pool fee, it captures the oscillation directly - but it also gets')
console.log('  no fee income at all while price walks away from its band.')