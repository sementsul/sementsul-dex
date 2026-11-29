#!/usr/bin/env node
/**
 * The "buy the dip, one shot per token" bot - tested on real history.
 *
 * The rule as stated:
 *   - watch several popular tokens
 *   - when one drops hard, buy 10% of balance
 *   - never buy that token again
 *   - wait for it to recover; meanwhile other tokens drop and get bought
 *
 * This is a real strategy and it has a name (mean reversion / dip buying). The
 * question is not whether the rule is implementable - it is - but whether it
 * makes money after the spread, and what happens to the capital while it waits.
 *
 * Downloads real 1h klines from Binance and replays them. No assumptions about
 * volatility shape: every number below comes from the actual candles.
 */
import fs from 'fs'

const SYMBOLS = ['BNBUSDT', 'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'ADAUSDT', 'LINKUSDT']
const CACHE = 'klines-cache.json'
const DAYS = Number(process.env.DAYS || 730) // 2 years
const INTERVAL = '1h'

const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {}

async function klines(sym) {
  if (cache[sym] && cache[sym].length > 0) return cache[sym]
  const out = []
  const end = Date.now()
  const start = end - DAYS * 86400_000
  let cursor = start
  while (cursor < end) {
    const url = `https://api.binance.com/api/v3/klines?symbol=${sym}&interval=${INTERVAL}&startTime=${cursor}&limit=1000`
    const r = await fetch(url)
    if (!r.ok) throw new Error(`${sym} ${r.status}`)
    const rows = await r.json()
    if (!rows.length) break
    for (const k of rows) out.push([k[0], +k[1], +k[2], +k[3], +k[4]])
    cursor = rows[rows.length - 1][6] + 1
    await new Promise((res) => setTimeout(res, 120))
  }
  cache[sym] = out
  return out
}

console.log('=== "buy the dip, one shot per token" - real data ===')
console.log('')
console.log(`  downloading ${SYMBOLS.length} symbols, ${DAYS} days, ${INTERVAL} candles`)
console.log('')

const data = {}
for (const s of SYMBOLS) {
  data[s] = await klines(s)
  console.log(`  ${s.padEnd(9)} ${String(data[s].length).padStart(6)} candles`)
}
fs.writeFileSync(CACHE, JSON.stringify(cache))
console.log('')

// build a common hourly timeline
const times = data[SYMBOLS[0]].map((k) => k[0])
const idx = {}
for (const s of SYMBOLS) {
  idx[s] = new Map()
  for (const k of data[s]) idx[s].set(k[0], k)
}

/**
 * Simulate the rule.
 *
 * @param dropPct   what counts as "drops hard" - buy when price is this far
 *                  below its trailing high
 * @param lookback  hours used for the trailing high
 * @param allocPct  fraction of CURRENT balance to spend per buy
 * @param takeProfit exit at this gain, or null to hold forever
 * @param stopLoss   exit at this loss, or null
 */
function simulate({ dropPct, lookback, allocPct, takeProfit, stopLoss, cash = 630, feeBps = 25 }) {
  let balance = cash
  const held = {} // symbol -> { qty, cost, boughtAt }
  const bought = new Set()
  let trades = 0
  let wins = 0, losses = 0
  let peakValue = cash
  let maxDD = 0
  const equityCurve = []

  for (let i = 0; i < times.length; i++) {
    const t = times[i]

    // mark to market
    let eq = balance
    for (const [s, h] of Object.entries(held)) {
      const k = idx[s].get(t)
      if (k) eq += h.qty * k[4]
    }
    peakValue = Math.max(peakValue, eq)
    maxDD = Math.max(maxDD, (peakValue - eq) / peakValue)
    if (i % 168 === 0) equityCurve.push([t, eq])

    // exits
    for (const [s, h] of Object.entries(held)) {
      const k = idx[s].get(t)
      if (!k) continue
      const px = k[4]
      const chg = px / h.cost - 1
      const hitTP = takeProfit !== null && chg >= takeProfit
      const hitSL = stopLoss !== null && chg <= -stopLoss
      if (hitTP || hitSL) {
        const gross = h.qty * px
        const net = gross * (1 - feeBps / 10000)
        balance += net
        const pnl = net / (h.qty * h.cost) - 1
        if (pnl > 0) wins++; else losses++
        trades++
        delete held[s]
      }
    }

    // entries: how far below the trailing high is each symbol?
    for (const s of SYMBOLS) {
      if (bought.has(s) || held[s]) continue
      const k = idx[s].get(t)
      if (!k) continue
      // trailing high over lookback hours, using close prices
      let hi = 0
      for (let j = Math.max(0, i - lookback); j < i; j++) {
        const kk = idx[s].get(times[j])
        if (kk && kk[4] > hi) hi = kk[4]
      }
      if (hi <= 0) continue
      const dd = 1 - k[4] / hi
      if (dd < dropPct) continue
      const spend = balance * allocPct
      if (spend < 5) continue // below practical size after fees
      balance -= spend
      const qty = (spend * (1 - feeBps / 10000)) / k[4]
      held[s] = { qty, cost: k[4], boughtAt: t }
      bought.add(s)
    }
  }

  // final mark
  let final = balance
  for (const [s, h] of Object.entries(held)) {
    const last = data[s][data[s].length - 1]
    final += h.qty * last[4]
  }
  const open = Object.keys(held).length
  return {
    final, ret: final / cash - 1, trades, wins, losses, open, maxDD,
    stillHolding: Object.keys(held),
    cashLeft: balance,
  }
}

// baseline: just hold BNB
const bnbFirst = data.BNBUSDT[0][1]
const bnbLast = data.BNBUSDT[data.BNBUSDT.length - 1][4]
console.log('=== baselines over the same window ===')
console.log('')
console.log(`  buy and hold BNB : ${(((bnbLast / bnbFirst) - 1) * 100).toFixed(1)}%`)
const btcFirst = data.BTCUSDT[0][1], btcLast = data.BTCUSDT[data.BTCUSDT.length - 1][4]
console.log(`  buy and hold BTC : ${(((btcLast / btcFirst) - 1) * 100).toFixed(1)}%`)
console.log(`  hold cash (USDT): 0.0%`)
console.log('')

console.log('=== the rule, across thresholds ===')
console.log('')
console.log('  drop   lookback  TP      trades  win   lose  open  maxDD    final    return')
console.log('  ------------------------------------------------------------------------------------')
const results = []
for (const dropPct of [0.05, 0.10, 0.15, 0.20, 0.25, 0.30]) {
  for (const takeProfit of [0.05, 0.10, 0.20, null]) {
    const r = simulate({ dropPct, lookback: 168, allocPct: 0.10, takeProfit, stopLoss: null })
    results.push({ dropPct, takeProfit, ...r })
    const tp = takeProfit === null ? 'hold' : `${(takeProfit * 100).toFixed(0)}%`
    console.log(
      `  ${(dropPct * 100).toFixed(0).padStart(3)}%   ${String(168).padStart(4)}h   ${tp.padStart(5)}   ${String(r.trades).padStart(5)}  ${String(r.wins).padStart(3)}   ${String(r.losses).padStart(3)}  ${String(r.open).padStart(3)}  ${(r.maxDD * 100).toFixed(1).padStart(5)}%  $${r.final.toFixed(0).padStart(6)}  ${((r.ret >= 0 ? '+' : '') + (r.ret * 100).toFixed(1)).padStart(7)}%`,
    )
  }
}
console.log('')

results.sort((a, b) => b.ret - a.ret)
console.log('=== best configurations ===')
console.log('')
for (const r of results.slice(0, 6)) {
  const tp = r.takeProfit === null ? 'hold forever' : `+${(r.takeProfit * 100).toFixed(0)}%`
  console.log(`  drop ${(r.dropPct * 100).toFixed(0)}%, ${tp}: ${((r.ret >= 0 ? '+' : '') + (r.ret * 100).toFixed(1))}%  ($${r.final.toFixed(0)}), maxDD ${(r.maxDD * 100).toFixed(1)}%, still holding ${r.open}`)
}
console.log('')

const best = results[0]
console.log('=== what the best config actually does ===')
console.log('')
console.log(`  start $630, alloc 10% per buy = $63 per entry`)
console.log(`  it can buy at most ${SYMBOLS.length} times (one per token)`)
console.log(`  max capital deployed = ${SYMBOLS.length} x $63 = $${SYMBOLS.length * 63}`)
console.log(`  but balance shrinks: 10% of the REMAINING balance, so it never`)
console.log(`  runs out - it just buys smaller and smaller`)
console.log('')
console.log(`  best config: ${((best.ret) * 100).toFixed(1)}% over the window`)
console.log(`  still holding at the end: ${best.open} of ${SYMBOLS.length} tokens`)
console.log(`  cash left: $${best.cashLeft.toFixed(2)}`)
console.log('')
console.log(`  vs buy-and-hold BNB: ${(((bnbLast / bnbFirst) - 1) * 100).toFixed(1)}%`)
console.log(`  vs hold cash: 0.0%`)
console.log('')

console.log('=== the structural problem with the rule ===')
console.log('')
console.log('  1. "Never buy that token again" means each symbol is a ONE-SHOT.')
console.log('     You cannot average down. If it keeps falling, the position just')
console.log('     sits there and you have no way to improve it.')
console.log('')
console.log('  2. "10% of balance" is 10% of a SHRINKING balance.')
console.log(`     ${SYMBOLS.length} tokens x 10% never exhausts the balance, but the later`)
console.log('     positions are tiny: buy 1 is $63, buy 8 is $30.')
console.log('')
console.log('  3. The dip trigger is a trailing-high drawdown. In a bull market it')
console.log('     never fires; in a crash it fires on ALL tokens at once, so you buy')
console.log('     the most at exactly the worst moment. It is a contrarian rule with')
console.log('     no timing protection.')
console.log('')
console.log('  4. No exit rule means you hold until it recovers - or forever. The')
console.log('     "wait until it grows" half of the rule is not a strategy, it is')
console.log('     hope. The table above shows what hope costs.')