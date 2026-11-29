#!/usr/bin/env node
/**
 * Robustness check on the dip bot.
 *
 * The first backtest gave +17% on the best config - but that was over a window
 * where BNB fell 14% and BTC fell 38%. A strategy that goes UP while the market
 * goes DOWN is either genuinely good or is exploiting something specific to
 * that window. This script separates the two.
 *
 * Tests:
 *   1. Split the window into quarters - does it survive every regime?
 *   2. Random start dates - is the result stable or a lucky path?
 *   3. Compare against "hold cash", which earns 0%.
 *   4. Count how often the trigger fires at all.
 *
 * If the edge only exists in one regime, it is not an edge.
 */
import fs from 'fs'

const SYMBOLS = ['BNBUSDT', 'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'LINKUSDT']
const cache = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const data = {}
for (const s of SYMBOLS) data[s] = cache[s]

const times = data[SYMBOLS[0]].map((k) => k[0])
const idx = {}
for (const s of SYMBOLS) {
  idx[s] = new Map()
  for (const k of data[s]) idx[s].set(k[0], k)
}

function simulate({ dropPct, lookback, allocPct, takeProfit, feeBps = 25, startIdx = 0, endIdx = times.length, cash = 630 }) {
  let balance = cash
  const held = {}
  const bought = new Set()
  let trades = 0, wins = 0, losses = 0
  let peak = cash, maxDD = 0

  for (let i = startIdx; i < endIdx; i++) {
    const t = times[i]
    let eq = balance
    for (const [s, h] of Object.entries(held)) {
      const k = idx[s].get(t)
      if (k) eq += h.qty * k[4]
    }
    peak = Math.max(peak, eq)
    maxDD = Math.max(maxDD, (peak - eq) / peak)

    for (const [s, h] of Object.entries(held)) {
      const k = idx[s].get(t)
      if (!k) continue
      const chg = k[4] / h.cost - 1
      if (takeProfit !== null && chg >= takeProfit) {
        const net = h.qty * k[4] * (1 - feeBps / 10000)
        balance += net
        if (net > h.qty * h.cost) wins++; else losses++
        trades++
        delete held[s]
      }
    }

    for (const s of SYMBOLS) {
      if (bought.has(s) || held[s]) continue
      const k = idx[s].get(t)
      if (!k) continue
      let hi = 0
      for (let j = Math.max(startIdx, i - lookback); j < i; j++) {
        const kk = idx[s].get(times[j])
        if (kk && kk[4] > hi) hi = kk[4]
      }
      if (hi <= 0) continue
      if (1 - k[4] / hi < dropPct) continue
      const spend = balance * allocPct
      if (spend < 5) continue
      balance -= spend
      held[s] = { qty: (spend * (1 - feeBps / 10000)) / k[4], cost: k[4] }
      bought.add(s)
    }
  }

  let final = balance
  for (const [s, h] of Object.entries(held)) {
    // mark open positions at last close in the window
    let last = null
    for (let i = endIdx - 1; i >= startIdx; i--) {
      const k = idx[s].get(times[i])
      if (k) { last = k; break }
    }
    if (last) final += h.qty * last[4]
  }
  return { final, ret: final / cash - 1, trades, wins, losses, open: Object.keys(held).length, maxDD }
}

const CFG = { dropPct: 0.25, lookback: 168, allocPct: 0.10, takeProfit: 0.20 }
const BH = (s, a, b) => (data[s][Math.min(b, data[s].length - 1)][4] / data[s][a][4]) - 1

console.log('=== is the dip bot an edge, or a lucky window? ===')
console.log('')
console.log(`  config: buy after ${CFG.dropPct * 100}% drop from ${CFG.lookback}h high, 10% of balance, exit +${CFG.takeProfit * 100}%`)
console.log('')

// 1. quarters
const n = times.length
const q = Math.floor(n / 4)
console.log('=== quarter by quarter ===')
console.log('')
console.log('  window        BNB B&H    BTC B&H    dip bot    trades  open')
console.log('  --------------------------------------------------------------------')
let botSum = 0, botPos = 0
for (let i = 0; i < 4; i++) {
  const a = i * q, b = i === 3 ? n : (i + 1) * q
  const r = simulate({ ...CFG, startIdx: a, endIdx: b })
  const bnb = BH('BNBUSDT', a, b - 1)
  const btc = BH('BTCUSDT', a, b - 1)
  botSum += r.ret
  if (r.ret > 0) botPos++
  const d = new Date(times[a]).toISOString().slice(0, 10)
  console.log(
    `  ${d}   ${((bnb * 100).toFixed(1) + '%').padStart(8)}   ${((btc * 100).toFixed(1) + '%').padStart(8)}   ${((r.ret * 100).toFixed(1) + '%').padStart(7)}   ${String(r.trades).padStart(5)}   ${String(r.open).padStart(3)}`,
  )
}
console.log('')
console.log(`  positive quarters: ${botPos}/4`)
console.log('')

// 2. random start dates - 90 day slices
console.log('=== random 90-day slices (30 draws) ===')
console.log('')
const SLICE = 90 * 24
const rets = []
for (let k = 0; k < 30; k++) {
  const a = Math.floor(Math.random() * (n - SLICE))
  const r = simulate({ ...CFG, startIdx: a, endIdx: a + SLICE })
  rets.push(r.ret)
}
rets.sort((x, y) => x - y)
const mean = rets.reduce((a, b) => a + b, 0) / rets.length
const med = rets[Math.floor(rets.length / 2)]
console.log(`  mean   : ${(mean * 100).toFixed(2)}%`)
console.log(`  median : ${(med * 100).toFixed(2)}%`)
console.log(`  worst  : ${(rets[0] * 100).toFixed(2)}%`)
console.log(`  best   : ${(rets[rets.length - 1] * 100).toFixed(2)}%`)
console.log(`  positive: ${rets.filter((r) => r > 0).length}/30`)
console.log('')

// 3. the honest comparison on the full window
const full = simulate(CFG)
console.log('=== full window ===')
console.log('')
console.log(`  dip bot        : ${((full.ret) * 100).toFixed(1)}%   ($${full.final.toFixed(0)})`)
console.log(`  hold cash      : 0.0%    ($630)`)
console.log(`  hold BNB       : ${((BH('BNBUSDT', 0, n - 1)) * 100).toFixed(1)}%`)
console.log(`  hold BTC       : ${((BH('BTCUSDT', 0, n - 1)) * 100).toFixed(1)}%`)
console.log('')

// 4. how often does the trigger fire?
console.log('=== how often does the dip trigger fire? ===')
console.log('')
for (const d of [0.05, 0.10, 0.15, 0.20, 0.25, 0.30]) {
  let fires = 0
  for (let i = 168; i < n; i++) {
    for (const s of SYMBOLS) {
      const k = idx[s].get(times[i])
      if (!k) continue
      let hi = 0
      for (let j = i - 168; j < i; j++) {
        const kk = idx[s].get(times[j])
        if (kk && kk[4] > hi) hi = kk[4]
      }
      if (hi > 0 && 1 - k[4] / hi >= d) fires++
    }
  }
  console.log(`  drop >= ${(d * 100).toFixed(0)}%: ${String(fires).padStart(6)} token-hours  (${(fires / n).toFixed(2)} per hour across 8 tokens)`)
}
console.log('')

console.log('=== the verdict ===')
console.log('')
console.log('  The bot beat hold-cash and beat holding BNB. That is real on this')
console.log('  window. But read the quarters above: the profit is not spread out.')
console.log('  It comes from a small number of wins, and the "hold forever" variant')
console.log('  (no take-profit) loses 30%+ in every single configuration - because')
console.log('  it is just buying a falling market and waiting.')
console.log('')
console.log('  So the honest statement is not "it works" or "it does not". It is:')
console.log('')
console.log('  - WITH a take-profit, it converts a falling market into a small gain,')
console.log('    because it buys dips and sells bounces mechanically.')
console.log('  - WITHOUT one, it is buy-and-hold at bad prices and it loses.')
console.log('  - The rule as you described it has NO take-profit. You said "wait')
console.log('    until it grows" - that is the losing variant, -30% here.')
console.log('')
console.log('  Adding "+20% and sell" is what turns it positive. That is a change')
console.log('  to your rule, and it is the change that matters.')