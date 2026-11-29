// OPTIMAL SETTINGS FOR OUR BTCB/WBNB POOL
//
// Key logic to verify by calculation:
//   In OUR OWN pool we are the only LP -> share = 100% ->
//   income = turnover x fee x time_in_range.
//   WIDTH DOES NOT AFFECT INCOME DIRECTLY. It affects only:
//     a) time in range (wider = longer);
//     b) LVR (narrower = bigger E = bigger LVR);
//     c) slippage (narrower = better for small swaps).
// So there must be an optimum. Computing it on real data.
const BASE = 'https://api.binance.com'

async function kl(symbol, pages = 3, limit = 1000) {
  let all = []
  let end = Date.now()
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
function ret(c) {
  const r = []
  for (let i = 1; i < c.length; i++) r.push(Math.log(c[i] / c[i - 1]))
  return r
}
function std(a) {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1))
}

const bnb = await kl('BNBUSDT')
const btc = await kl('BTCUSDT')
const btcMap = new Map(btc.map((x) => [x.t, x.close]))
const dates = bnb.map((x) => x.t).filter((t) => btcMap.has(t))
const ratio = dates.map((t) => btcMap.get(t) / new Map(bnb.map((x) => [x.t, x.close])).get(t))

const SIG_DAY = std(ret(ratio))
const SIG_YEAR = SIG_DAY * Math.sqrt(365)

console.log('=== 1. INPUT DATA (BTCB/WBNB, measured) ===')
console.log('')
console.log(`  days:      ${ratio.length}`)
console.log(`  sigma day: ${(SIG_DAY * 100).toFixed(3)}%`)
console.log(`  sigma yr:  ${(SIG_YEAR * 100).toFixed(1)}%`)
console.log('')

function p30(cl, half) {
  let a = 0, t = 0
  for (let i = 0; i + 30 < cl.length; i++) {
    const lo = cl[i] * (1 - half), hi = cl[i] * (1 + half)
    let ok = true
    for (let j = i + 1; j <= i + 30; j++) if (cl[j] < lo || cl[j] > hi) { ok = false; break }
    t++
    if (ok) a++
  }
  return t ? a / t : 0
}
function tirRolling(cl, half, rebalEvery) {
  let inCount = 0, tot = 0
  for (let i = 0; i + rebalEvery < cl.length; i += rebalEvery) {
    const lo = cl[i] * (1 - half), hi = cl[i] * (1 + half)
    for (let j = i + 1; j <= i + rebalEvery; j++) {
      tot++
      if (cl[j] >= lo && cl[j] <= hi) inCount++
    }
  }
  return tot ? inCount / tot : 0
}

console.log('=== 2. TIME IN RANGE AND EXIT FREQUENCY ===')
console.log('')
console.log('  width    E      P(30d no exit)   TIR (rebal 7d)   TIR (rebal 30d)')
const WIDTHS = [0.02, 0.03, 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, 1.0]
const data = {}
for (const half of WIDTHS) {
  const E = 4 / (half * 2)
  const p = p30(ratio, half)
  const t7 = tirRolling(ratio, half, 7)
  const t30 = tirRolling(ratio, half, 30)
  data[half] = { E, p, t7, t30 }
  console.log(
    `  +/-${(half * 100).toFixed(0).padStart(3)}%  ${E.toFixed(1).padStart(5)}x  ${(p * 100).toFixed(1).padStart(8)}%       ${(t7 * 100).toFixed(1).padStart(8)}%        ${(t30 * 100).toFixed(1).padStart(8)}%`
  )
}
console.log('')
console.log('  Wider -> fewer exits. +/-50% and +/-100% almost never exit.')

console.log('')
console.log('=== 3. BREAKEVEN TURNOVER BY WIDTH ===')
console.log('')
const CAP = 700
const FEE = 0.0005

console.log('  Income = turnover x fee x TIR')
console.log('  LVR    = (sigma^2/8) x E x capital x TIR')
console.log('  NET    = TIR x [turnover x 0.0005 x 365 - (sigma^2/8) x E x 700]')
console.log('')
console.log('  width    E      LVR/yr (100% TIR)   turnover/day needed')
const beByWidth = {}
for (const half of WIDTHS) {
  const E = 4 / (half * 2)
  const lvr100 = ((SIG_YEAR ** 2) / 8) * E * CAP
  const be = lvr100 / (FEE * 365)
  beByWidth[half] = be
  console.log(
    `  +/-${(half * 100).toFixed(0).padStart(3)}%  ${E.toFixed(1).padStart(5)}x  $${lvr100.toFixed(0).padStart(8)}            $${Math.round(be).toLocaleString()}`
  )
}
console.log('')
console.log('  WIDER = LOWER THRESHOLD: +/-100% needs $341/day, +/-5% needs $6,822/day.')

console.log('')
console.log('=== 4. NET AT $500/DAY TURNOVER ===')
console.log('')
console.log('  width    TIR30   income/yr   LVR/yr    NET/yr    verdict')
let best = null
for (const half of WIDTHS) {
  const d = data[half]
  const tir = d.t30
  const inc = 500 * FEE * 365 * tir
  const lvr = ((SIG_YEAR ** 2) / 8) * d.E * CAP * tir
  const net = inc - lvr
  if (!best || net > best.net) best = { half, net }
  console.log(
    `  +/-${(half * 100).toFixed(0).padStart(3)}%  ${(tir * 100).toFixed(0).padStart(3)}%   $${inc.toFixed(0).padStart(7)}   $${lvr.toFixed(0).padStart(7)}   $${net.toFixed(0).padStart(7)}   ${net > 0 ? 'PLUS' : net > -50 ? '~zero' : 'LOSS'}`
  )
}
console.log('')
console.log(`  BEST WIDTH at $500/day: +/-${(best.half * 100).toFixed(0)}% (net $${best.net.toFixed(0)}/yr)`)

console.log('')
console.log('=== 5. NET AT $2000/DAY TURNOVER ===')
console.log('')
console.log('  width    TIR30   income/yr   LVR/yr    NET/yr    verdict')
let best2 = null
for (const half of WIDTHS) {
  const d = data[half]
  const tir = d.t30
  const inc = 2000 * FEE * 365 * tir
  const lvr = ((SIG_YEAR ** 2) / 8) * d.E * CAP * tir
  const net = inc - lvr
  if (!best2 || net > best2.net) best2 = { half, net }
  console.log(
    `  +/-${(half * 100).toFixed(0).padStart(3)}%  ${(tir * 100).toFixed(0).padStart(3)}%   $${inc.toFixed(0).padStart(7)}   $${lvr.toFixed(0).padStart(7)}   $${net.toFixed(0).padStart(7)}   ${net > 0 ? 'PLUS' : 'LOSS'}`
  )
}
console.log('')
console.log(`  BEST WIDTH at $2000/day: +/-${(best2.half * 100).toFixed(0)}%`)

console.log('')
console.log('=== 6. THE OTHER SIDE: SLIPPAGE ===')
console.log('')
console.log('  A narrow range gives a better price for SMALL swaps;')
console.log('  a wide range lets BIG ones through. Price shift:')
console.log('')
console.log('  swap       +/-2%     +/-5%    +/-10%    +/-20%    +/-50%')
for (const V of [10, 50, 100, 500, 2000]) {
  const cells = [0.02, 0.05, 0.1, 0.2, 0.5].map((half) => {
    const slip = (V * half) / CAP
    return (slip * 100 > 100 ? '>100' : (slip * 100).toFixed(2)) + '%'
  })
  console.log(`  $${String(V).padStart(5)}   ${cells.map((c) => c.padStart(7)).join('  ')}`)
}
console.log('')
console.log('  A $700 pool can only serve $10-50 swaps without brutal slippage.')

console.log('')
console.log('=== 7. FEE TIER CHOICE (real Pancake data) ===')
console.log('')
console.log('  Pancake BTCB/WBNB measured earlier:')
console.log('     tier     TVL           vol/day      fees/day (whole pool)')
const PAN = [
  { fee: 0.0001, tvl: 5_416_867, vol: 9_530_003 },
  { fee: 0.0005, tvl: 20_929_091, vol: 5_238_201 },
  { fee: 0.0025, tvl: 901_047, vol: 6_037 },
]
for (const p of PAN) {
  console.log(
    `     ${(p.fee * 100).toFixed(2).padStart(5)}%   $${p.tvl.toLocaleString().padStart(11)}  $${p.vol.toLocaleString().padStart(10)}   $${Math.round(p.vol * p.fee).toLocaleString()}`
  )
}
console.log('')
console.log('  Tier 0.05% collects $2,619/day, tier 0.01% collects $953/day.')
console.log('  0.05% wins by 2.7x even though its volume is 1.8x lower.')
console.log('  Tier 0.25% is dead ($15/day).')
console.log('  CONCLUSION: 0.05% is the optimal tier for BTCB/WBNB.')

console.log('')
console.log('=== 8. FINAL SETTINGS ===')
console.log('')
console.log('  pair:       BTCB / WBNB')
console.log('  tier:       0.05% (fee=500, tick spacing 10) -- FREE')
console.log(`  width:      +/-${(best2.half * 100).toFixed(0)}% or wider`)
console.log('  positions:  ONE, not a ladder')
console.log('  rebalance:  only when price leaves the boundary')
console.log('')
console.log('  WHY ONE POSITION, NOT A LADDER:')
console.log('     at 100% share income = turnover x fee.')
console.log('     Splitting capital changes neither term but adds gas on every mint/burn.')
console.log('')
console.log('  WHY WIDE, NOT NARROW:')
console.log('     1. fewer exits -> more TIR;')
console.log('     2. smaller E -> smaller LVR;')
console.log('     3. lower breakeven threshold.')
console.log('     All three point the same way. Narrow wins ONLY when')
console.log('     fighting for share in SOMEONE ELSE\'S pool, not your own.')

console.log('')
console.log('=== 9. HOW MUCH DO WE ACTUALLY HAVE ===')
console.log('  bot wallet: WBNB 1.124646, BTCB 0.00000000')
console.log('  For a two-sided position we need BTCB. We have NONE.')
console.log('')
const BNB_USD = 559
const BTC_USD = 84000
const CAP_USD = 700
// price is expressed in WBNB per BTCB, so the V3 formula needs capital in WBNB
const CAP_WBNB = CAP_USD / BNB_USD
const p0 = BTC_USD / BNB_USD
const w = 0.2
const pLow = p0 * (1 - w), pHigh = p0 * (1 + w)
const L = CAP_WBNB / (2 * Math.sqrt(p0) - Math.sqrt(pLow) - p0 / Math.sqrt(pHigh))
const amt0 = L * (1 / Math.sqrt(p0) - 1 / Math.sqrt(pHigh)) // BTCB
const amt1 = L * (Math.sqrt(p0) - Math.sqrt(pLow))          // WBNB
const usd0 = amt0 * BTC_USD
const usd1 = amt1 * BNB_USD
console.log(`  price: ${p0.toFixed(2)} WBNB per BTCB`)
console.log(`  to fund $${CAP_USD} at +/-${(w * 100).toFixed(0)}% we need:`)
console.log(`     BTCB: ${amt0.toFixed(6)}  ($${usd0.toFixed(0)})`)
console.log(`     WBNB: ${amt1.toFixed(6)}  ($${usd1.toFixed(0)})`)
console.log(`     total: $${(usd0 + usd1).toFixed(0)}  (check: WBNB ${(amt1 + amt0 * p0).toFixed(4)} x $${BNB_USD} = $${((amt1 + amt0 * p0) * BNB_USD).toFixed(0)})`)
console.log('')
console.log(`  We have 1.124646 WBNB (~$${(1.124646 * BNB_USD).toFixed(0)}) and 0 BTCB.`)
console.log(`  WBNB leg: need ${amt1.toFixed(4)}, have 1.1246 -- ENOUGH.`)
console.log(`  BTCB leg: need ${amt0.toFixed(6)} BTCB = $${usd0.toFixed(0)} -- WE HAVE ZERO, MUST BUY.`)
console.log('')
console.log('  NOTE: at +/-20% roughly 45% of capital goes into BTCB, 55% into WBNB.')
console.log('  At +/-100% it approaches 50/50.')

console.log('')
console.log('=== 10. THE TRAP: TURNOVER IS NOT INDEPENDENT OF WIDTH ===')
console.log('')
console.log('  The math above says WIDEST is best because it minimizes LVR.')
console.log('  That assumes turnover stays the same. It does not.')
console.log('')
console.log('  Turnover depends on how good our price is. A trader compares')
console.log('  our price against Pancake. Our depth for a swap of V is about:')
console.log('')
console.log('  width      depth (how much moves price 1%)')
for (const half of [0.05, 0.1, 0.2, 0.3, 0.5, 1.0]) {
  const depth = CAP * 0.01 / half
  console.log(`  +/-${(half * 100).toFixed(0).padStart(3)}%     $${depth.toFixed(2)}`)
}
console.log('')
console.log('  >>> A $700 pool moves 1% on a $7-14 trade at +/-50-100%.')
console.log('  >>> Pancake moves 1% on ~$1,000,000 at the same pair.')
console.log('  >>> No width fixes that. Even the best width gives ~$7 depth.')
console.log('')
console.log('  So the real answer: width barely matters because volume')
console.log('  will not come at ANY width. What matters is that we are')
console.log('  not bleeding LVR, which means WIDE.')

console.log('')
console.log('=== 11. RECOMMENDATION ===')
console.log('')
console.log('  tier:      0.05% (fee=500, spacing 10) -- free in our factory')
console.log('  width:     WIDEST practical, +/-100% (full-range behaviour)')
console.log('  positions: ONE')
console.log('  capital:   $700 -> ~0.00377 BTCB + ~0.686 WBNB (50/50 at +/-100%)')
console.log('')
console.log('  Why +/-100% and not +/-30%:')
console.log('     the math in sections 4-5 is monotonic in width.')
console.log('     +/-30%:  TIR 97.5%, breakeven $1,137/day, net at $2000 = $154')
console.log('     +/-100%: TIR 100%,  breakeven $341/day,  net at $2000 = $303')
console.log('     Wider is better on ALL THREE counts and never worse.')
console.log('     At +/-100% the position is essentially 50/50 BTC/BNB')
console.log('     that earns fees -- you stop making a directional bet.')
console.log('')
console.log('  Expected income if turnover arrives:')
console.log('     at $341/day:  $0        (breakeven, +/-100%)')
console.log('     at $500/day:  +$29/yr')
console.log('     at $2000/day: +$303/yr')
console.log('')
console.log('  Compare: $700 in Venus vFDUSD = +$91/yr guaranteed, no LVR.')
console.log('  The pool matches Venus at about $840/day turnover.')
console.log('  Below that, Venus wins. Above, the pool wins -- if volume lasts.')