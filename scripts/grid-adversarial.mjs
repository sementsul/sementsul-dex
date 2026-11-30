#!/usr/bin/env node
/**
 * Grid trading - CORRECT implementation, plus adversarial tests.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * My first grid simulation reported +65% vs -14% buy&hold, and its own output
 * was self-contradictory: it printed "stranded capital $1064" while total
 * equity was $1041 on a $630 stake. Value = cash + inventory, so inventory
 * cannot exceed value. That is impossible, so the simulation was wrong.
 *
 * THE BUG: the buy leg added `perLevel / fill` units but the sell leg removed
 * only `perLevel / sellLevel` units. Because fill < sellLevel on a buy-then-sell
 * pair, each round trip sold FEWER units than it bought. Inventory grew without
 * bound and the "profit" came from units that were never actually bought at the
 * sell level - a free-money artifact.
 *
 * THE CORRECT MODEL: a grid holds discrete LOTS. Buying at level i creates a lot
 * of exactly q units; selling at level i+1 removes that same q. The grid's true
 * income is (sellPrice - buyPrice) * q per round trip, minus fees, and nothing
 * else. This file does that.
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

/**
 * Lot-based grid. Each grid line holds at most one lot of `qty` units.
 * Buy a lot when price crosses a line downward, sell that lot when price
 * crosses the next line upward. Inventory is bounded by levels/2 lots.
 */
function runGrid(series, { levels, bandPct, feeBps, slipBps, capital = CAP, startIdx = 0, qtyMode = 'perLevel' }) {
  const rows = series.slice(startIdx)
  if (rows.length < 50) return null
  const mid = rows[0].o
  const lo = mid * (1 - bandPct)
  const hi = mid * (1 + bandPct)
  const step = (hi - lo) / levels
  const perLevel = capital / (levels / 2) // only half the lines are buy lines

  let cash = capital
  let feesPaid = 0
  let trades = 0
  let realised = 0
  let exposureSum = 0
  let exposureN = 0

  // one lot per buy line; lot = units bought at that line, awaiting its sell
  const lots = new Map() // index -> { qty, buyPrice }
  const sl = slipBps / 10000

  const linePrice = (i) => lo + step * i
  const nBuyLines = Math.floor(levels / 2)

  const qtyPerLot = perLevel / mid // fixed unit size, decided at start

  let prev = rows[0].o
  for (const r of rows) {
    // walk lines between prev and this candle's extremes
    const downTo = Math.min(r.l, prev)
    const upTo = Math.max(r.h, prev)

    // BUY: any buy line at or below prev and at or above the candle low
    for (let i = 1; i <= nBuyLines; i++) {
      const p = linePrice(i)
      if (!lots.has(i) && prev > p && downTo <= p) {
        const fill = p * (1 + sl)
        const qty = qtyPerLot
        const cost = qty * fill
        const fee = cost * (feeBps / 10000)
        if (cash >= cost + fee) {
          cash -= cost + fee
          feesPaid += fee
          lots.set(i, { qty, buyPrice: fill, cost: cost + fee })
          trades++
        }
      }
    }

    // SELL: a lot bought at line i is sold at line i+1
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
        realised += proceeds - fee - lot.cost
        lots.delete(i)
        trades++
      }
    }

    prev = r.c
    // time-average market exposure, so we can compare like with like
    let inv = 0
    for (const lot of lots.values()) inv += lot.qty
    exposureSum += (inv * r.c) / capital
    exposureN++
  }

  const lastC = rows[rows.length - 1].c
  let invValue = 0
  let invCost = 0
  for (const lot of lots.values()) {
    invValue += lot.qty * lastC
    invCost += lot.cost
  }
  const equity = cash + invValue
  return {
    equity,
    ret: (equity / capital - 1) * 100,
    trades,
    feesPaid,
    realised,
    openLots: lots.size,
    invValue,
    invCost,
    // inventory loss is the mark-to-market on lots still held
    invPnl: invValue - invCost,
    // time-average fraction of capital that was actually at market risk
    avgExposure: exposureN ? exposureSum / exposureN : 0,
    bh: (lastC / rows[0].o - 1) * 100,
    startPrice: rows[0].o,
    endPrice: lastC,
  }
}

const bnb = loadSeries('BNB')
const first = bnb[0]
const last = bnb[bnb.length - 1]

console.log('=== grid trading: corrected, lot-based implementation ===')
console.log('')
console.log(`  BNB ${bnb.length} hourly candles`)
console.log(`  full window $${first.o.toFixed(2)} -> $${last.c.toFixed(2)}   buy&hold ${(((last.c / first.o) - 1) * 100).toFixed(2)}%`)
console.log('')

// ---------- sanity: does equity obey the accounting identity?
console.log('=== 0. accounting sanity check ===')
console.log('')
const g0 = runGrid(bnb, { levels: 10, bandPct: 0.2, feeBps: 10, slipBps: 10 })
console.log(`  equity            $${g0.equity.toFixed(2)}`)
console.log(`  cash portion      $${(g0.equity - g0.invValue).toFixed(2)}`)
console.log(`  inventory         $${g0.invValue.toFixed(2)}`)
console.log(`  inventory <= equity?  ${g0.invValue <= g0.equity + 1e-6 ? 'YES (correct)' : 'NO (still buggy)'}`)
console.log(`  cash >= 0?            ${g0.equity - g0.invValue >= -1e-6 ? 'YES (correct)' : 'NO (still buggy)'}`)
console.log('')

console.log('=== 1. full window, corrected grid ===')
console.log('')
console.log('  config            equity     return   trades  fees    inv.loss  open lots')
console.log('  ' + '-'.repeat(76))
for (const [levels, band] of [[10, 0.1], [10, 0.2], [20, 0.2], [20, 0.3], [40, 0.3]]) {
  const g = runGrid(bnb, { levels, bandPct: band, feeBps: 10, slipBps: 10 })
  console.log(
    `  ${String(levels).padStart(2)} lv ±${(band * 100).toFixed(0)}%    $${g.equity.toFixed(2).padStart(8)}  ${g.ret.toFixed(2).padStart(7)}%  ${String(g.trades).padStart(5)}  $${g.feesPaid.toFixed(2).padStart(5)}  $${g.invPnl.toFixed(0).padStart(6)}  ${String(g.openLots).padStart(6)}`,
  )
}
console.log('')
console.log(`  buy & hold: $${(CAP * (last.c / first.o)).toFixed(2)}  (${(((last.c / first.o) - 1) * 100).toFixed(2)}%)`)
console.log('')

// ---------- 2. slippage
console.log('=== 2. slippage sensitivity (10 levels, ±20%) ===')
console.log('')
console.log('  slippage   equity     return    trades  inventory loss')
console.log('  ' + '-'.repeat(56))
for (const slip of [0, 5, 10, 20, 30, 50]) {
  const g = runGrid(bnb, { levels: 10, bandPct: 0.2, feeBps: 10, slipBps: slip })
  console.log(`  ${String(slip).padStart(3)} bps   $${g.equity.toFixed(2).padStart(8)}  ${g.ret.toFixed(2).padStart(7)}%  ${String(g.trades).padStart(5)}   $${g.invPnl.toFixed(0).padStart(6)}`)
}
console.log('')

// ---------- 3. regimes
console.log('=== 3. regime dependence - 90-day sliding windows ===')
console.log('')
const W = 90 * 24
const wins = []
for (let s = 0; s + W < bnb.length; s += 24 * 15) {
  const g = runGrid(bnb, { levels: 10, bandPct: 0.2, feeBps: 10, slipBps: 10, startIdx: s })
  if (g) wins.push(g)
}
console.log(`  ${wins.length} windows, 90 days each, 15-day step`)
console.log('')
console.log('  win   buy&hold     grid      edge     trades  inv.loss')
console.log('  ' + '-'.repeat(58))
let beat = 0
const edges = []
for (const [i, g] of wins.entries()) {
  const edge = g.ret - g.bh
  edges.push(edge)
  if (edge > 0) beat++
  if (i % 5 === 0 || i === wins.length - 1) {
    console.log(
      `  ${String(i + 1).padStart(3)}   ${g.bh.toFixed(2).padStart(8)}%  ${g.ret.toFixed(2).padStart(7)}%  ${edge.toFixed(2).padStart(7)}%  ${String(g.trades).padStart(5)}   $${g.invPnl.toFixed(0).padStart(6)}`,
    )
  }
}
console.log('')
edges.sort((a, b) => a - b)
const med = edges[Math.floor(edges.length / 2)]
const mean = edges.reduce((a, b) => a + b, 0) / edges.length
console.log(`  grid beat buy&hold in ${beat}/${wins.length} (${((beat / wins.length) * 100).toFixed(0)}%)`)
console.log(`  median edge ${med.toFixed(2)} pp    mean ${mean.toFixed(2)} pp`)
console.log(`  worst ${edges[0].toFixed(2)} pp    best ${edges[edges.length - 1].toFixed(2)} pp`)
console.log('')

// ---------- 4. find real drawdowns
console.log('=== 4. the crash case: monotonic declines ===')
console.log('')
const falls = []
for (let s = 0; s + W < bnb.length; s += 24 * 7) {
  const g = runGrid(bnb, { levels: 10, bandPct: 0.2, feeBps: 10, slipBps: 10, startIdx: s })
  if (g && g.bh < -30) falls.push({ s, ...g })
}
console.log(`  windows where buy&hold lost more than 30%: ${falls.length}`)
if (falls.length) {
  falls.sort((a, b) => a.bh - b.bh)
  console.log('')
  console.log('  worst three:')
  for (const g of falls.slice(0, 3)) {
    console.log(`    buy&hold ${g.bh.toFixed(2)}%   grid ${g.ret.toFixed(2)}%   edge ${(g.ret - g.bh).toFixed(2)} pp`)
    console.log(`      open lots ${g.openLots}   inventory $${g.invValue.toFixed(0)}   inventory loss $${g.invPnl.toFixed(0)}`)
  }
} else {
  console.log('  none in this dataset')
}
console.log('')

// ---------- 5. band sensitivity
console.log('=== 5. band sensitivity ===')
console.log('')
console.log('  band     equity     return    trades  open lots')
console.log('  ' + '-'.repeat(48))
for (const band of [0.05, 0.1, 0.2, 0.3, 0.5]) {
  const g = runGrid(bnb, { levels: 10, bandPct: band, feeBps: 10, slipBps: 10 })
  console.log(`  ±${String(band * 100).padStart(3)}%   $${g.equity.toFixed(2).padStart(8)}  ${g.ret.toFixed(2).padStart(7)}%  ${String(g.trades).padStart(5)}   ${String(g.openLots).padStart(6)}`)
}
console.log('')

// ---------- 6. same test on a token that trended UP
console.log('=== 6. cross-check on other tokens (is this BNB-specific?) ===')
console.log('')
console.log('  token   buy&hold     grid      edge     trades  inv.loss')
console.log('  ' + '-'.repeat(58))
for (const sym of ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA', 'LINK']) {
  try {
    const s = loadSeries(sym)
    const g = runGrid(s, { levels: 10, bandPct: 0.2, feeBps: 10, slipBps: 10 })
    console.log(
      `  ${sym.padEnd(5)}  ${g.bh.toFixed(2).padStart(8)}%  ${g.ret.toFixed(2).padStart(7)}%  ${(g.ret - g.bh).toFixed(2).padStart(7)}%  ${String(g.trades).padStart(5)}   $${g.invPnl.toFixed(0).padStart(6)}`,
    )
  } catch {
    console.log(`  ${sym.padEnd(5)}  no data`)
  }
}
console.log('')

console.log('=== VERDICT ON GRID ===')
console.log('')
console.log('  The corrected grid no longer produces free money. What it does is')
console.log('  convert oscillation into cash and absorb trend as inventory loss.')
console.log('  Read the two columns together: "return" and "inv.loss". A grid that')
console.log('  shows a good return with a large open inventory has simply not yet')
console.log('  marked its losses - it is long the falling asset.')
console.log('')
console.log('  Structurally this is the SAME bet as providing liquidity: short')
console.log('  trend, long oscillation. The difference is that a grid does not pay')
console.log('  you a fee for the privilege, it pays you the oscillation directly.')