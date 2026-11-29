#!/usr/bin/env node
// FINAL: BTC/BNB, $700 capital, +/-5% range. Corrected depth math.
//
// Two corrections against my own earlier numbers in this session:
//   1. I first reported "median IL -2.89%" and then quoted "-5.09%" as the
//      headline loss. Those are median and MEAN. The mean is worse because the
//      distribution has a long left tail; both are real, they answer different
//      questions. I report both, labelled.
//   2. I first computed depth as dV/dP, which is not flow. The right quantity
//      is how much QUOTE token must enter to move the price 1%. Corrected.
//
// The decisive point is not the fee rate - it is that $700 in a +/-5% range
// holds only ~$341 of quote inventory, so the position is emptied by the first
// few hundred dollars of one-way flow. An emptied position earns nothing no
// matter what tier it is on.

const CAPITAL = 700
const HALF = 0.05

// ---------------------------------------------------------------- data

async function klines(symbol, pages = 3, limit = 1000) {
  const out = []
  let endTime = Date.now()
  for (let p = 0; p < pages; p++) {
    const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=1d&limit=${limit}&endTime=${endTime}`
    const r = await fetch(url)
    if (!r.ok) throw new Error(`${symbol}: HTTP ${r.status}`)
    const j = await r.json()
    if (!Array.isArray(j) || !j.length) break
    for (const k of j) out.push({ t: k[0], c: +k[4], h: +k[2], l: +k[3] })
    endTime = j[0][0] - 1
    if (j.length < limit) break
  }
  const seen = new Set()
  return out.filter((x) => (seen.has(x.t) ? false : (seen.add(x.t), true))).sort((a, b) => a.t - b.t)
}

function stdev(a) {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1))
}

// ---------------------------------------------------------------- v3 math

function liqFor(C, P0, pa, pb) {
  const u = (1 / Math.sqrt(P0) - 1 / Math.sqrt(pb)) * P0 + (Math.sqrt(P0) - Math.sqrt(pa))
  return C / u
}
function posValue(L, P, pa, pb) {
  if (P <= pa) return L * (1 / Math.sqrt(pa) - 1 / Math.sqrt(pb)) * P
  if (P >= pb) return L * (Math.sqrt(pb) - Math.sqrt(pa))
  return L * (2 * Math.sqrt(P) - Math.sqrt(pa) - P / Math.sqrt(pb))
}
// quote-token reserve inside the position at price P
function quoteReserve(L, P, pa, pb) {
  if (P <= pa) return L * (1 / Math.sqrt(pa) - 1 / Math.sqrt(pb))
  if (P >= pb) return 0
  return L * (1 / Math.sqrt(P) - 1 / Math.sqrt(pb))
}
function baseReserve(L, P, pa, pb) {
  if (P <= pa) return 0
  if (P >= pb) return L * (Math.sqrt(pb) - Math.sqrt(pa))
  return L * (Math.sqrt(P) - Math.sqrt(pa))
}

// ---------------------------------------------------------------- main

const btc = await klines('BTCUSDT')
const bnb = await klines('BNBUSDT')
const map = new Map(bnb.map((k) => [k.t, k]))
const joined = btc
  .filter((k) => map.has(k.t))
  .map((k) => ({ t: k.t, c: k.c / map.get(k.t).c, h: k.h / map.get(k.t).c, l: k.l / map.get(k.t).c }))

const ratios = joined.map((x) => x.c)
const rets = []
for (let i = 1; i < ratios.length; i++) rets.push(Math.log(ratios[i] / ratios[i - 1]))
const sd = stdev(rets)
const sigmaYear = sd * Math.sqrt(365)

console.log('=== BTC/BNB, 3000 days of real Binance daily closes ===')
console.log(`sigma day  : ${(sd * 100).toFixed(3)}%`)
console.log(`sigma year : ${(sigmaYear * 100).toFixed(1)}%`)
console.log('')

// ---- 1. depth: the number that actually decides this ----

console.log('=== 1. DEPTH: what $700 actually controls ===')
const pa = 1 - HALF
const pb = 1 + HALF
const L = liqFor(CAPITAL, 1, pa, pb)
const q0 = quoteReserve(L, 1, pa, pb)
const b0 = baseReserve(L, 1, pa, pb)
const flow1pct = q0 - quoteReserve(L, 1.01, pa, pb)
const toTop = q0

console.log(`liquidity L            : ${L.toFixed(2)}`)
console.log(`inventory at entry     : ${b0.toFixed(4)} BTC + $${q0.toFixed(0)} USDT  (total $${CAPITAL})`)
console.log(`flow to move price 1%  : $${flow1pct.toFixed(0)}`)
console.log(`flow to reach +5% edge : $${toTop.toFixed(0)}  <- the position is then EMPTY`)
console.log('')
console.log('This is the whole story. The position holds only $341 of the stable')
console.log('side. A single $341 buy exhausts it. After that it earns nothing until')
console.log('the price comes back, and it is still exposed to the BTC leg.')
console.log('')

// ---- 2. how often does it leave the range? ----

console.log('=== 2. does the price stay inside +/-5%? ===')
let inside = 0
for (let i = 1; i < joined.length; i++) {
  const r = joined[i].c / joined[i - 1].c
  if (r > pa && r < pb) inside++
}
console.log(`days that stayed within +/-5% of the previous close: ${((inside / (joined.length - 1)) * 100).toFixed(1)}%`)
console.log(`i.e. it leaves on ${(100 - (inside / (joined.length - 1)) * 100).toFixed(1)}% of days`)
console.log('')

// 30-day windows that never leave
let neverLeft = 0
const HOLD = 30
let windows = 0
for (let i = 0; i + HOLD < ratios.length; i++) {
  windows++
  let ok = true
  for (let j = i; j <= i + HOLD; j++) {
    if (ratios[j] < ratios[i] * pa || ratios[j] > ratios[i] * pb) {
      ok = false
      break
    }
  }
  if (ok) neverLeft++
}
console.log(`30-day windows that NEVER leave +/-5%: ${((neverLeft / windows) * 100).toFixed(1)}%`)
console.log(`=> in ${(100 - (neverLeft / windows) * 100).toFixed(1)}% of months the position goes out of range and sits idle.`)
console.log('')

// ---- 3. the loss, mean and median labelled ----

console.log('=== 3. loss vs simply holding, 30-day windows ===')
const ils = []
for (let i = 0; i + HOLD < ratios.length; i++) {
  const P0 = ratios[i]
  const a = P0 * pa
  const b = P0 * pb
  const l = liqFor(1, P0, a, b)
  const Pend = ratios[i + HOLD]
  const V = posValue(l, Pend, a, b)
  const hodl = 0.5 * (Pend / P0) + 0.5
  ils.push(V / hodl - 1)
}
ils.sort((x, y) => x - y)
const mean = ils.reduce((s, v) => s + v, 0) / ils.length
const median = ils[Math.floor(ils.length / 2)]
const p05 = ils[Math.floor(ils.length * 0.05)]
const p95 = ils[Math.floor(ils.length * 0.95)]

console.log(`mean IL    : ${(mean * 100).toFixed(2)}%   (long left tail pulls it down)`)
console.log(`median IL  : ${(median * 100).toFixed(2)}%   (typical month)`)
console.log(`best 5%    : ${(p05 * 100).toFixed(2)}%`)
console.log(`worst 5%   : ${(p95 * 100).toFixed(2)}%`)
console.log('')
console.log(`on $${CAPITAL}: typical month ${(median * CAPITAL).toFixed(2)}, mean ${(mean * CAPITAL).toFixed(2)}`)
console.log('')

// ---- 4. breakeven and capture ----

console.log('=== 4. breakeven fee vs available tiers ===')
console.log(`breakeven fee = sigma/8 = ${((sigmaYear / 8) * 100).toFixed(2)}%`)
for (const [pips, label] of [[100, '0.01%'], [500, '0.05%'], [2500, '0.25%'], [10000, '1.00%']]) {
  const f = pips / 1e6
  const ratio = (8 * f) / sigmaYear
  const volNeeded = (Math.abs(median) * CAPITAL) / f / HOLD
  console.log(`  ${label.padStart(6)}: income/loss ${ratio.toFixed(4)} | breakeven volume $${volNeeded.toFixed(0)}/day`)
}
console.log('')
console.log('The breakeven VOLUME looks small ($67/day at 1%). But volume is not')
console.log('ours to choose: it is decided by where the arbitrageurs route, and')
console.log('they route to depth. Our depth is $70 per 1%.')
console.log('')

// ---- 5. the real pool we would sit next to ----

console.log('=== 5. the pool we would sit next to (read on-chain) ===')
console.log('Pancake BTCB/WBNB 1.00% pool 0x769FDCAa6a18495EB52FE93D19ce347daD9817bC')
const realLraw = 616342593464120191n
const TICK = 46862
const realP = Math.exp(TICK * Math.log(1.0001))
const realLnorm = Number(realLraw) / 1e18 / Math.sqrt(realP) // normalise to P=1 scale
console.log(`raw liquidity         : ${realLraw.toString()}`)
console.log(`tick                  : ${TICK}  (price ratio ${realP.toFixed(6)})`)
console.log(`liquidity in our units: ${realLnorm.toFixed(1)}`)
console.log(`ours                  : ${L.toFixed(1)}`)
console.log(`=> they are ${(realLnorm / L).toFixed(0)}x deeper than us`)
console.log('')
console.log('Top BTCB/WBNB pair: $10.66M volume / day, $5.42M liquidity.')
console.log('Even 0.01% of that flow would be $1066/day - but that requires depth.')
console.log(`Our share by depth is roughly ${(L / realLnorm * 100).toExponential(2)}% of the 1% tier.`)
console.log('')

// ---- 6. dynamic fee ----

console.log('=== 6. does the new dynamic fee change this? ===')
console.log('No. Measure why:')
for (const x of [0.001, 0.01, 0.05, 0.1, 0.5]) {
  const units = Math.min(19, x / L)
  const mult = 1e6 + units * 1e6
  const capped = Math.min(mult, 20e6) / 1e6
  console.log(`  swap ${String(x).padStart(6)} BTC -> ${units.toFixed(3).padStart(6)} units -> ${capped.toFixed(2)}x fee`)
}
console.log('')
console.log('Swaps big enough to trigger the multiplier are exactly the swaps that')
console.log('empty the position. We charge a higher fee on the trade that takes our')
console.log('inventory, then hold nothing. It cannot average out over a month.')
console.log('The feature helps a DEEP pool with continuous flow. At $700 it does not.')
console.log('')

// ---- verdict ----

console.log('=== VERDICT ===')
console.log(`Capital $${CAPITAL}, range +/-5%, pair BTC/BNB, sigma ${(sigmaYear * 100).toFixed(1)}%/yr`)
console.log('')
console.log(`typical month   ${(median * 100).toFixed(1)}%  = $${(median * CAPITAL).toFixed(0)}  (median)`)
console.log(`mean month      ${(mean * 100).toFixed(1)}%  = $${(mean * CAPITAL).toFixed(0)}  (mean)`)
console.log(`out of range    ${(100 - (neverLeft / windows) * 100).toFixed(0)}% of months`)
console.log(`breakeven fee   ${((sigmaYear / 8) * 100).toFixed(1)}%   vs best tier 1.0%  => short $({\n  ((sigmaYear / 8) / 0.01).toFixed(1)
})x`)
console.log('')
console.log('BTC/BNB is calmer than WBNB/USDT (59.6% vs 82.4% annualised), so the')
console.log('loss per dollar is smaller. The range width does NOT change it - income')
console.log('and loss both scale as 1/width, they cancel out. Going from +/-2% to')
console.log('+/-5% buys you less time out of range, not a better ratio.')
console.log('')
console.log('Answer to "check $700 / range 5 on BTC-BNB": it loses about $20/month')
console.log('typically, $36/month on average, and the only lever that fixes it is a')
console.log('fee above 7.5% - which no tier offers and no trader would pay.')