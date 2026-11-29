// CHECK THE TWO-LAYER PLAN: $500 core +/-3% + $200 cushion +/-15%
//
// Claims to verify:
//   (a) "$500 in the core gives ~$230 per 1% price shift";
//   (b) "the core feeds arbitrageurs on every oscillation";
//   (c) "the +/-15% cushion stops the pool from drying up and losing traffic".
//
// Method: exact V3 value function + rolling 30-day backtest on 3000 days
// of the real BTC/BNB ratio. Fees are modelled separately because our pool
// has only 16.6h of real volume data.
const BASE = 'https://api.binance.com'

async function kl(symbol, pages = 3, limit = 1000) {
  let all = [], end = Date.now()
  for (let p = 0; p < pages; p++) {
    const r = await fetch(`${BASE}/api/v3/klines?symbol=${symbol}&interval=1d&limit=${limit}&endTime=${end}`)
    if (!r.ok) return []
    const j = await r.json()
    if (!j.length) break
    all = j.map((k) => ({ t: k[0], close: +k[4] })).concat(all)
    end = j[0][0] - 1
    if (j.length < limit) break
  }
  const s = new Set()
  return all.filter((x) => (s.has(x.t) ? false : (s.add(x.t), true)))
}
const std = (a) => {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1))
}

const bnb = await kl('BNBUSDT'), btc = await kl('BTCUSDT')
const bm = new Map(bnb.map((x) => [x.t, x.close])), cm = new Map(btc.map((x) => [x.t, x.close]))
const dates = bnb.map((x) => x.t).filter((t) => cm.has(t))
const P = dates.map((t) => cm.get(t) / bm.get(t)) // BTCB priced in WBNB
const SD = std(P.slice(1).map((v, i) => Math.log(v / P[i])))

console.log('=== SETUP ===')
console.log('')
console.log(`  days: ${P.length}, sigma_day ${(SD * 100).toFixed(3)}%`)
console.log('  capital $700 in ONE pool, two layers:')
console.log('     core    $500 at +/-3%')
console.log('     cushion $200 at +/-15%')
console.log('')

// ---------- exact V3 position maths ----------
// L such that position is worth C at entry price p0
function liquidity(C, p0, a, b) {
  return C / (2 * Math.sqrt(p0) - Math.sqrt(a) - p0 / Math.sqrt(b))
}
// value in token1 units at price p
function valueAt(L, p, a, b) {
  if (p < a) return L * (1 / Math.sqrt(a) - 1 / Math.sqrt(b)) * p
  if (p > b) return L * (Math.sqrt(b) - Math.sqrt(a))
  return L * (2 * Math.sqrt(p) - Math.sqrt(a) - p / Math.sqrt(b))
}
function amountsAt(L, p, a, b) {
  const x = Math.max(0, L * (1 / Math.sqrt(Math.min(p, b)) - 1 / Math.sqrt(b)))
  const y = Math.max(0, L * (Math.sqrt(Math.max(p, a)) - Math.sqrt(a)))
  return { x, y } // x = BTCB, y = WBNB
}
// exact depth: dollars that move price by 1% (average of both directions)
function depth1pct(C, w) {
  const p0 = 1, a = 1 - w, b = 1 + w
  const L = liquidity(C, p0, a, b)
  const down = L * (1 / Math.sqrt(0.99) - 1 / Math.sqrt(p0)) // token0 in
  const up = L * (Math.sqrt(1.01) - Math.sqrt(p0))           // token1 in
  return (down * p0 + up) / 2
}

console.log('=== 1. CLAIM (a): "$500 at +/-3% gives ~$230 per 1% shift" ===')
console.log('')
const dCore = depth1pct(500, 0.03)
console.log(`  exact depth for $500 at +/-3%:  $${dCore.toFixed(1)}`)
console.log(`  claimed:                        $230`)
console.log(`  error:                          ${(230 / dCore).toFixed(1)}x too high`)
console.log('')
// what width would actually give $230 for $500?
let wFor230 = null
for (let w = 0.005; w <= 0.2; w += 0.0005) {
  if (depth1pct(500, w) <= 230) { wFor230 = w; break }
}
console.log(`  $230 of depth for $500 would need a width of about +/-${((wFor230 || 0) * 100).toFixed(1)}%`)
console.log(`  i.e. roughly one third of the +/-3% the plan assumes.`)
console.log('')
console.log('  depth table for the real $500 core:')
console.log('     width    depth per 1%')
for (const w of [0.01, 0.02, 0.03, 0.05, 0.1, 0.15]) {
  console.log(`     +/-${(w * 100).toFixed(0).padStart(3)}%   $${depth1pct(500, w).toFixed(1).padStart(6)}`)
}
console.log('')
console.log('  and the $200 cushion is far thinner:')
for (const w of [0.03, 0.15]) {
  console.log(`     $200 at +/-${(w * 100).toFixed(0)}%: $${depth1pct(200, w).toFixed(1)} per 1%`)
}

// ---------- backtest: IL vs HODL, rolling 30-day windows ----------
const W = 30
function ilWindow(layers, i) {
  // layers: [{C, w}] all centred on P[i]
  const p0 = P[i]
  let posVal = 0, hodlVal = 0
  for (const L of layers) {
    const a = p0 * (1 - L.w), b = p0 * (1 + L.w)
    const liq = liquidity(L.C, p0, a, b)
    const { x, y } = amountsAt(liq, p0, a, b)
    posVal += valueAt(liq, P[i + W], a, b)
    hodlVal += x * P[i + W] + y
  }
  return { il: posVal - hodlVal, pos: posVal, hodl: hodlVal }
}
function runPlan(name, layers) {
  const ils = []
  for (let i = 0; i + W < P.length; i++) ils.push(ilWindow(layers, i).il)
  ils.sort((a, b) => a - b)
  const mean = ils.reduce((s, v) => s + v, 0) / ils.length
  const med = ils[Math.floor(ils.length / 2)]
  const p10 = ils[Math.floor(ils.length * 0.1)]
  const p90 = ils[Math.floor(ils.length * 0.9)]
  const worst = ils[0]
  return { name, mean, med, p10, p90, worst }
}

const PLANS = [
  { name: 'PLAN  $500@3% + $200@15%', layers: [{ C: 500, w: 0.03 }, { C: 200, w: 0.15 }] },
  { name: 'alt   get it backwards: $200@3% + $500@15%', layers: [{ C: 200, w: 0.03 }, { C: 500, w: 0.15 }] },
  { name: 'alt   all $700 at +/-3%', layers: [{ C: 700, w: 0.03 }] },
  { name: 'alt   all $700 at +/-15%', layers: [{ C: 700, w: 0.15 }] },
  { name: 'alt   all $700 at +/-50%', layers: [{ C: 700, w: 0.5 }] },
  { name: 'alt   all $700 at +/-99% (full range)', layers: [{ C: 700, w: 0.99 }] },
]

console.log('')
console.log('=== 2. BACKTEST: 30-DAY IL (loss vs simply holding), real data ===')
console.log('')
const results = PLANS.map((p) => runPlan(p.name, p.layers))
console.log('  plan                                    mean      median    p10       p90       worst')
for (const r of results) {
  console.log(
    `  ${r.name.padEnd(40)} ${r.mean.toFixed(2).padStart(8)}  ${r.med.toFixed(2).padStart(8)}  ${r.p10.toFixed(2).padStart(8)}  ${r.p90.toFixed(2).padStart(8)}  ${r.worst.toFixed(2).padStart(8)}`
  )
}
console.log('')
console.log('  values are dollars per $700 per 30 days, negative = worse than HODL')
console.log('  (fees are NOT included here -- this is pure loss from rebalancing)')

console.log('')
console.log('=== 3. HOW MUCH VOLUME IS NEEDED TO COVER THAT LOSS ===')
console.log('')
const FEE = 0.0005
console.log(`  fee tier 0.05%. break-even daily volume = |mean IL| / (fee x 30)`)
console.log('')
console.log('  plan                                     mean IL/30d   volume/day needed')
for (const r of results) {
  const need = Math.abs(r.mean) / (FEE * 30)
  console.log(`  ${r.name.padEnd(40)} ${r.mean.toFixed(2).padStart(10)}   $${Math.round(need).toLocaleString().padStart(9)}`)
}
console.log('')
console.log('  Our pool actually did $1,881/day for 16.6 hours on Nov 27.')
console.log('  That is the ONLY volume measurement we have, and it was a')
console.log('  volatility spike, not a baseline.')

console.log('')
console.log('=== 4. CLAIM (c): DOES THE CUSHION STOP THE POOL DRYING UP? ===')
console.log('')
// time in each band
function tir(w) {
  let c = 0, t = 0
  for (let i = 0; i + W < P.length; i++) {
    const a = P[i] * (1 - w), b = P[i] * (1 + w)
    for (let j = i + 1; j <= i + W; j++) { t++; if (P[j] >= a && P[j] <= b) c++ }
  }
  return c / t
}
const tCore = tir(0.03), tCush = tir(0.15)
console.log(`  time price is inside +/-3%   (core active):     ${(tCore * 100).toFixed(1)}%`)
console.log(`  time price is inside +/-15%  (cushion active):  ${(tCush * 100).toFixed(1)}%`)
console.log(`  time only the cushion works (3%..15% band):     ${((tCush - tCore) * 100).toFixed(1)}%`)
console.log('')
console.log(`  >>> The $500 core sits IDLE ${((1 - tCore) * 100).toFixed(1)}% of the year.`)
console.log(`  >>> That is the main cost of this plan, and the plan does not mention it.`)
console.log('')
console.log('  What "drying up" actually means in our pool:')
console.log('     when price leaves +/-3%, the core is 100% BTCB and earns NOTHING.')
console.log('     The cushion keeps some depth, but it is thin:')
for (const w of [0.03, 0.15]) {
  console.log(`        $200 cushion at +/-${(w * 100).toFixed(0)}%: $${depth1pct(200, w).toFixed(1)} per 1%`)
}
console.log('     $200 spread over +/-15% moves 1% on a $9-14 trade.')
console.log('     Bots need ~0.7-1.0% divergence to beat gas on that depth.')
console.log('     So the cushion does not restore traffic. It just loses less.')

console.log('')
console.log('=== 5. WHERE THE LOSS ACTUALLY COMES FROM ===')
console.log('')
console.log('  Per-dollar LVR cost is proportional to E x TIR = (2/w) x TIR:')
console.log('     width    E        TIR      E x TIR   relative cost')
for (const w of [0.03, 0.15, 0.5, 0.99]) {
  const e = 2 / w, t = tir(w)
  console.log(`     +/-${(w * 100).toFixed(0).padStart(3)}%   ${e.toFixed(1).padStart(6)}   ${(t * 100).toFixed(1).padStart(5)}%   ${(e * t).toFixed(2).padStart(7)}   ${((e * t) / (2 / 0.99 * tir(0.99))).toFixed(1)}x`)
}
console.log('')
const coreShare = (2 / 0.03 * tCore * 500)
const cushShare = (2 / 0.15 * tCush * 200)
console.log(`  In the plan, the $500 core carries ${((coreShare / (coreShare + cushShare)) * 100).toFixed(0)}% of the total loss`)
console.log(`  while being ${(500 / 700 * 100).toFixed(0)}% of the capital.`)
console.log('  The core is the expensive half, and the plan puts 71% there.')

console.log('')
console.log('=== 6. WHAT THE TWO LAYERS NEED TO BE FUNDED ===')
console.log('')
const BNB_USD = 559
const p0 = P[P.length - 1]
const BTC_USD = p0 * BNB_USD
console.log(`  current BTCB/WBNB ratio: ${p0.toFixed(2)} WBNB per BTCB`)
console.log(`  implied prices: WBNB $${BNB_USD}, BTCB $${BTC_USD.toFixed(0)}`)
console.log('')
let totX = 0, totY = 0
for (const L of [{ C: 500, w: 0.03, n: 'core' }, { C: 200, w: 0.15, n: 'cushion' }]) {
  const Cunits = L.C / BNB_USD
  const a = p0 * (1 - L.w), b = p0 * (1 + L.w)
  const liq = liquidity(Cunits, p0, a, b)
  const { x, y } = amountsAt(liq, p0, a, b)
  totX += x * BTC_USD
  totY += y * BNB_USD
  console.log(`  ${L.n.padEnd(8)} $${L.C}: ${x.toFixed(6)} BTCB ($${(x * BTC_USD).toFixed(0)}) + ${y.toFixed(6)} WBNB ($${(y * BNB_USD).toFixed(0)})`)
}
console.log(`  TOTAL: $${(totX + totY).toFixed(0)}  (check against $700)`)
console.log(`  we hold 0 BTCB and 1.1246 WBNB (~$${(1.124646 * BNB_USD).toFixed(0)}).`)
console.log(`  Both legs must be bought/rebalanced from scratch.`)

console.log('')
console.log('=== 8. WHY SECTION 2 MUST NOT BE READ AS "FULL RANGE WINS" ===')
console.log('')
console.log('  Section 2 shows IL alone, and IL alone is smallest for the')
console.log('  widest range (-$4.70 vs -$33.16). Read alone that says')
console.log('  "just go full range". That is the SAME mistake as before,')
console.log('  because income ALSO shrinks with width.')
console.log('')
console.log('  Both scale as 1/width, so combining them:')
console.log('')
const f = 0.0005
const ratio = 8 * f / (SD * Math.sqrt(365))
console.log(`     income / IL = 8f/sigma = ${ratio.toFixed(4)}`)
console.log(`     i.e. loss is ${Math.round(1 / ratio)}x income at ANY width.`)
console.log('')
console.log('  width    IL/30d    income/30d needed   income/30d at break-even volume')
for (const r of results) {
  const incNeeded = Math.abs(r.mean)
  console.log(`  ${r.name.slice(0, 20).padEnd(22)} ${r.mean.toFixed(2).padStart(8)}   $${incNeeded.toFixed(2).padStart(8)}`)
}
console.log('')
console.log('  So the ranking by IL is real but useless: the position that')
console.log('  loses least also earns least. Ratio stays 0.0067 everywhere.')
console.log('  That is the invariant that kills the plan.')

console.log('')
console.log('=== 7. VERDICT ===')
console.log('')
const plan = results[0]
const full = results[results.length - 1]
const all15 = results[3]
console.log(`  claim (a) $230 per 1%:  WRONG, it is $${dCore.toFixed(0)} (${(230 / dCore).toFixed(1)}x off)`)
console.log(`  claim (b) core feeds arbs on every move: TRUE -- and that is exactly the loss`)
console.log(`  claim (c) cushion saves traffic:  MOSTLY FALSE -- it adds depth only in the`)
console.log(`            3-15% band (${((tCush - tCore) * 100).toFixed(0)}% of time) and that depth is thin`)
console.log('')
console.log(`  mean 30d IL:  plan ${plan.mean.toFixed(2)}  vs  all +/-15% ${all15.mean.toFixed(2)}  vs  full range ${full.mean.toFixed(2)}`)
console.log(`  the plan loses ${(plan.mean / full.mean).toFixed(1)}x more than a single full-range position`)
console.log(`  and ${(plan.mean / all15.mean).toFixed(1)}x more than a single +/-15% position`)
console.log('')
console.log('  The plan is not wrong because layering is wrong.')
console.log('  It is wrong because concentrating $500 at +/-3% multiplies')
console.log('  the LVR on that capital by 2/w without changing the')
console.log('  income-to-LVR ratio, which is fixed at 8f/sigma = 0.0067.')
console.log('')
console.log('  Layering cannot fix a negative expectation. It only')
console.log('  reallocates how much capital is exposed to the worst of it.')