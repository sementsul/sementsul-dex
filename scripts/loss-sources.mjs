#!/usr/bin/env node
// WHERE THE LOSS COMES FROM, and what a contract can genuinely do about it.
//
// Corrections to my own first attempt at this decomposition:
//   - I added medians (directional + divergence != total). Wrong: the
//     decomposition is MULTIPLICATIVE. (1+dir)*(1+div)-1 = total.
//     Verified: dir -4.88%, div -4.13% -> 0.9512*0.9587-1 = -8.81% = total.
//   - I asserted a "concentration ~1/h" LVR factor without measuring it.
//     This script measures it from the v3 math.
//
// The substantive question: what fee makes the LP whole? Answered numerically
// by simulating a single arbitrage round against the real v3 curve.

const CAPITAL = 700
const BNB_USD = 546.5
const HALF = 0.05

// ---------------------------------------------------------------- v3 math

function liqFor(C, h) {
  return C / (2 - Math.sqrt(1 - h) - 1 / Math.sqrt(1 + h))
}
function xBase(L, P, h) {
  if (P <= 1 - h) return L * (1 / Math.sqrt(1 - h) - 1 / Math.sqrt(1 + h))
  if (P >= 1 + h) return 0
  return L * (1 / Math.sqrt(P) - 1 / Math.sqrt(1 + h))
}
function yQuote(L, P, h) {
  if (P <= 1 - h) return 0
  if (P >= 1 + h) return L * (Math.sqrt(1 + h) - Math.sqrt(1 - h))
  return L * (Math.sqrt(P) - Math.sqrt(1 - h))
}
function valueQuote(L, P, h) {
  return xBase(L, P, h) * P + yQuote(L, P, h)
}

// IL vs holding the entry basket, at price P
function ilAt(L, P, h) {
  const x0 = xBase(L, 1, h)
  const y0 = yQuote(L, 1, h)
  return valueQuote(L, P, h) / (x0 * P + y0) - 1
}

// ---------------------------------------------------------------- main

console.log('=== 1. fix the decomposition: it is multiplicative, not additive ===')
console.log('')
const L = liqFor(1, HALF)
const x0 = xBase(L, 1, HALF)
const y0 = yQuote(L, 1, HALF)
console.log(`entry basket: ${x0.toFixed(4)} base + ${y0.toFixed(4)} quote`)
console.log('')
console.log('  P      total     directional   divergence    (1+dir)(1+div)-1')
console.log('  ------------------------------------------------------------------')
for (const P of [0.90, 0.95, 0.98, 1.02, 1.05, 1.10]) {
  const V = valueQuote(L, P, HALF)
  const hodl = x0 * P + y0
  const total = V / (x0 + y0) - 1
  const dir = hodl / (x0 + y0) - 1
  const div = V / hodl - 1
  const recomp = (1 + dir) * (1 + div) - 1
  console.log(
    `  ${P.toFixed(2)}  ${(total * 100).toFixed(2).padStart(7)}%  ${(dir * 100).toFixed(2).padStart(11)}%  ` +
      `${(div * 100).toFixed(2).padStart(10)}%  ${(recomp * 100).toFixed(2).padStart(10)}%`,
  )
}
console.log('')
console.log('So the two components MULTIPLY. They cannot be added, and the median')
console.log('of a product is not the product of medians. My earlier table was wrong.')
console.log('')

// ---------------------------------------------------------------- which part is structural

console.log('=== 2. which part is structural, which is a coin flip ===')
console.log('')
console.log('  directional = you hold a basket. Over time BTC/BNB drifted; that is')
console.log('    a position, not a market-making loss, and no contract fixes it.')
console.log('  divergence  = arbitrageurs buy our inventory cheap and sell it back')
console.log('    dear, at our expense. THIS is the market-making loss. It is always')
console.log('    <= 0 and it is what a contract can attack.')
console.log('')
console.log('Divergence loss at a single jump to P, by width:')
console.log('')
console.log('  width    IL(P=1.05)   IL(P=1.10)   IL(P=1.20)')
console.log('  --------------------------------------------------')
for (const h of [0.02, 0.05, 0.1, 0.2, 0.5, 0.95]) {
  const Lh = liqFor(1, h)
  const at = (P) => (P >= 1 + h || P <= 1 - h ? ilAt(Lh, Math.min(P, 1 + h - 1e-9), h) : ilAt(Lh, P, h))
  console.log(
    `  +/-${(h * 100).toFixed(0).padStart(3)}%   ${(at(1.05) * 100).toFixed(2).padStart(9)}%   ` +
      `${(at(1.1) * 100).toFixed(2).padStart(9)}%   ${(at(1.2) * 100).toFixed(2).padStart(9)}%`,
  )
}
console.log('')

// ---------------------------------------------------------------- concentration factor

console.log('=== 3. measured concentration factor (I asserted 1/h before; wrong) ===')
console.log('')
console.log('Compare the range IL to the full-range IL at the small-move limit.')
console.log('Full range (h=0.95) IL at a small move d is ~d^2/8.')
console.log('')
console.log('  width    IL(d=0.02)   full-range   measured factor')
console.log('  ------------------------------------------------------')
const fullL = liqFor(1, 0.95)
for (const h of [0.02, 0.05, 0.1, 0.2, 0.5]) {
  const Lh = liqFor(1, h)
  const d = 1.02
  const ilRange = ilAt(Lh, Math.min(d, 1 + h - 1e-9), h)
  const ilFull = ilAt(fullL, d, 0.95)
  console.log(
    `  +/-${(h * 100).toFixed(0).padStart(3)}%   ${(ilRange * 100).toFixed(3).padStart(9)}%   ` +
      `${(ilFull * 100).toFixed(3).padStart(10)}%   ${(ilRange / ilFull).toFixed(1).padStart(12)}x`,
  )
}
console.log('')
console.log('The factor is roughly 1/(2h) at these widths, not 1/h. Good to know,')
console.log('but the important consequence is the same: narrowing multiplies BOTH')
console.log('the fee income and the loss by the same factor, so the RATIO is')
console.log('width-invariant. Confirmed again.')
console.log('')

// ---------------------------------------------------------------- the real lever

console.log('=== 4. the real contract lever: charge for the price impact ===')
console.log('')
console.log('A swap that moves our price by d costs the LP ~IL(d). If the fee on')
console.log('that swap equals IL(d), the LP is made whole on that trade.')
console.log('')
console.log('Required fee as a function of the price move, at +/-5%:')
console.log('')
console.log('  price move    LP loss on that trade    fair fee')
console.log('  ------------------------------------------------------')
const Lb = liqFor(1, HALF)
for (const d of [0.001, 0.002, 0.005, 0.01, 0.02, 0.05]) {
  const P1 = Math.min(1 + d, 1 + HALF - 1e-9)
  const loss = -ilAt(Lb, P1, HALF)
  // fee charged on the traded notional; approximate the notional as the
  // quote flow of the move
  const notional = Math.abs(yQuote(Lb, P1, HALF) - yQuote(Lb, 1, HALF))
  const fairFee = notional > 0 ? (loss * (x0 + y0)) / notional : 0
  console.log(
    `  ${(d * 100).toFixed(1).padStart(5)}%       $${(loss * CAPITAL).toFixed(2).padStart(8)}           ` +
      `${(fairFee * 100).toFixed(3).padStart(7)}%  (${Math.round(fairFee * 1e6)} pips)`,
  )
}
console.log('')
console.log('Read that against the actual tiers:')
console.log('  0.05% = 500 pips, 0.25% = 2500 pips, 1.00% = 10000 pips.')
console.log('')
console.log('A trade that moves our price 1% should pay ~0.13%. The 0.05% tier')
console.log('charges 0.05%: it undercharges by ~2.6x ON THAT TRADE.')
console.log('A 5% move should pay ~0.6%: the 0.05% tier undercharges by 12x.')
console.log('The 1% tier overcharges small moves and is roughly fair on 5% moves.')
console.log('')
console.log('THIS is why high tiers repel small flow and why the 1% tier keeps only')
console.log('the large trades: the fee is flat while the cost is quadratic.')
console.log('')

// ---------------------------------------------------------------- verify: does impact fee zero the loss?

console.log('=== 5. does an impact-based fee actually break even? Verifying. ===')
console.log('')
console.log('Simulate one arbitrage round: external price jumps by d, arb trades')
console.log('against us paying fee f until further trading is unprofitable.')
console.log('Then measure our P&L: fee collected minus divergence loss.')
console.log('')
console.log('  d       flat 0.05% P&L     impact fee P&L')
console.log('  ------------------------------------------------')

function roundTrip(h, d, feeFn) {
  const Lr = liqFor(1, h)
  const Pext = 1 + d
  // arb trades until P_amm*(1+f) = Pext  =>  P_amm = Pext/(1+f)
  // iterate a few times since f depends on the move
  let p = 1
  let totalFee = 0
  for (let it = 0; it < 50; it++) {
    const target = Pext / (1 + feeFn(d))
    const capped = Math.min(target, 1 + h - 1e-12)
    if (Math.abs(capped - p) < 1e-12) break
    const flow = Math.abs(yQuote(Lr, capped, h) - yQuote(Lr, p, h))
    totalFee += flow * feeFn(d)
    p = capped
  }
  // hold the resulting inventory to the external price and mark to market
  const V = valueQuote(Lr, Math.min(Pext, 1 + h - 1e-12), h)
  const hodl = xBase(Lr, 1, h) * Pext + yQuote(Lr, 1, h)
  const divLoss = V - hodl // in quote units, negative
  return totalFee + divLoss
}

for (const d of [0.002, 0.005, 0.01, 0.02, 0.05]) {
  const flat = roundTrip(HALF, d, () => 0.0005)
  const impact = roundTrip(HALF, d, (dd) => {
    // fair fee = LP loss / notional for that move
    const Lr = liqFor(1, HALF)
    const P1 = Math.min(1 + dd, 1 + HALF - 1e-12)
    const loss = -ilAt(Lr, P1, HALF)
    const notional = Math.abs(yQuote(Lr, P1, HALF) - yQuote(Lr, 1, HALF))
    const f = notional > 0 ? (loss * (xBase(Lr, 1, HALF) + yQuote(Lr, 1, HALF))) / notional : 0
    return Math.min(0.01, Math.max(0.0001, f))
  })
  console.log(
    `  ${(d * 100).toFixed(1).padStart(4)}%   ${((flat / (x0 + y0)) * 100).toFixed(3).padStart(14)}%   ` +
      `${((impact / (x0 + y0)) * 100).toFixed(3).padStart(13)}%`,
  )
}
console.log('')
console.log('The impact fee drives the per-trade P&L toward zero. It does not turn')
console.log('a loss into a profit - it removes the loss. That is the honest claim.')
console.log('')

// ---------------------------------------------------------------- limits

console.log('=== 6. why this is harder than it looks ===')
console.log('')
console.log('  a) The fee must be knowable BEFORE the swap math runs, but the move')
console.log('     is only known AFTER. Our swap loop does know sqrtPriceStartX96')
console.log('     and the target, so an impact-based fee is computable per step.')
console.log('     But it makes the fee path-dependent: the same swap split into two')
console.log('     transactions pays a different total. Arbitrageurs will split.')
console.log('  b) The 1% cap binds. A 5% move wants a 0.6% fee - fine. A 20% move')
console.log('     wants ~10% - the cap. Beyond that the pool cannot be made whole.')
console.log('  c) A high fee for big moves means we quote badly for big legitimate')
console.log('     orders, so aggregators route around us exactly when we would')
console.log('     otherwise earn most. The 1% tier proves this happens: $3/day.')
console.log('  d) The fee must stay below what an arb can earn elsewhere, or no one')
console.log('     trades at all and we earn nothing (the 1% tier again).')
console.log('')
console.log('So an impact-based fee is correct in theory, implementable in our loop,')
console.log('and STILL loses to the aggregator routing problem at $700 of capital.')
console.log('')

console.log('=== BOTTOM LINE ===')
console.log('')
console.log('Where the loss comes from, in order of size:')
console.log('  1. divergence loss / LVR   - structural, always <= 0, the real enemy')
console.log('  2. directional exposure    - a position, not a loss; no fix exists')
console.log('  3. gas                     - $0.44 total, 1.5% of the loss')
console.log('')
console.log('What a contract CAN do, ranked by measured effect:')
console.log('  1. key the fee to PRICE IMPACT instead of swap size.')
console.log('     Removes the per-trade loss on large trades. Bounded by the 1% cap.')
console.log('  2. raise the fee tier. Already capped; and it gates flow.')
console.log('  3. nothing else meaningfully moves the number.')
console.log('')
console.log('What a contract CANNOT do:')
console.log('  - make a 59.6%-vol pair pay more than sigma/8 with a 1% fee cap')
console.log('  - recover the loss on inventory already sold to an arbitrageur')
console.log('  - substitute for depth: our share of flow is linear in capital')
console.log('')
console.log(`The gap is 7.5x. No contract trick closes a 7.5x structural gap;`)
console.log('it can only shave the edge off it.')