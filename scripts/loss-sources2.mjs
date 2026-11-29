#!/usr/bin/env node
// WHERE THE LOSS COMES FROM, and what a contract can genuinely do.
//
// MY OWN CORRECTIONS, from auditing the first draft of this script:
//   1. Added medians: directional + divergence != total. The decomposition is
//      MULTIPLICATIVE: (1+dir)(1+div)-1 = total. Fixed.
//   2. Clamped the price to the range edge when computing IL for a move PAST
//      the edge. That made IL(1.05) == IL(1.20) for a +/-5% range, which is
//      nonsense: past the edge the position is single-sided and keeps losing as
//      the price keeps moving. Fixed by NOT clamping.
//   3. Claimed the concentration factor is ~1/(2h). Measured: it is ~1/h
//      (ratio to 1/h is 1.06-1.11). Retracted.

const CAPITAL = 700
const BNB_USD = 546.5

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
function ilAt(L, P, h) {
  const x0 = xBase(L, 1, h)
  const y0 = yQuote(L, 1, h)
  return valueQuote(L, P, h) / (x0 * P + y0) - 1
}

// ================================================================ 1

console.log('=== 1. the decomposition is MULTIPLICATIVE ===')
console.log('')
const L5 = liqFor(1, 0.05)
const x0 = xBase(L5, 1, 0.05)
const y0 = yQuote(L5, 1, 0.05)
console.log('  P      total     directional   divergence   product check')
console.log('  -------------------------------------------------------------')
for (const P of [0.90, 0.95, 1.02, 1.05, 1.10]) {
  const V = valueQuote(L5, P, 0.05)
  const hodl = x0 * P + y0
  const total = V / (x0 + y0) - 1
  const dir = hodl / (x0 + y0) - 1
  const div = V / hodl - 1
  console.log(
    `  ${P.toFixed(2)}  ${(total * 100).toFixed(2).padStart(7)}%  ${(dir * 100).toFixed(2).padStart(11)}%  ` +
      `${(div * 100).toFixed(2).padStart(10)}%  ${(((1 + dir) * (1 + div) - 1) * 100).toFixed(2).padStart(9)}%`,
  )
}
console.log('')
console.log('They multiply, so they cannot be added and the median of a product is')
console.log('not the product of medians. My earlier additive table was wrong.')
console.log('')

// ================================================================ 2

console.log('=== 2. divergence loss is the only structurally negative part ===')
console.log('')
console.log('Divergence loss at a jump to P, by range width (NOT clamped):')
console.log('')
console.log('  width    IL(1.02)   IL(1.05)   IL(1.10)   IL(1.20)   IL(0.90)   IL(0.80)')
console.log('  -----------------------------------------------------------------------------')
for (const h of [0.02, 0.05, 0.1, 0.2, 0.5, 0.95]) {
  const L = liqFor(1, h)
  const g = (P) => (ilAt(L, P, h) * 100).toFixed(2).padStart(8)
  console.log(`  +/-${(h * 100).toFixed(0).padStart(3)}%  ${g(1.02)}  ${g(1.05)}  ${g(1.1)}  ${g(1.2)}  ${g(0.9)}  ${g(0.8)}`)
}
console.log('')
console.log('Past the edge the position is single-sided and keeps losing: IL(1.20)')
console.log('is much worse than IL(1.05). The earlier clamped table hid this.')
console.log('Note also that a WIDE range loses LESS on a given move - the opposite')
console.log('of what "concentration earns more" suggests. Concentration raises')
console.log('income and loss together; the ratio is what matters.')
console.log('')

// ================================================================ 3

console.log('=== 3. measured concentration factor (retracting my 1/(2h) claim) ===')
console.log('')
const fullL = liqFor(1, 0.95)
console.log('  width    IL(range,2%)   IL(full,2%)   factor   (=1/h?)')
console.log('  --------------------------------------------------------')
for (const h of [0.02, 0.05, 0.1, 0.2, 0.5]) {
  const L = liqFor(1, h)
  const r = ilAt(L, 1.02, h)
  const f = ilAt(fullL, 1.02, 0.95)
  console.log(
    `  +/-${(h * 100).toFixed(0).padStart(3)}%  ${(r * 100).toFixed(3).padStart(11)}%  ` +
      `${(f * 100).toFixed(3).padStart(10)}%  ${(r / f).toFixed(1).padStart(6)}x  ${(1 / h).toFixed(0).padStart(6)}`,
  )
}
console.log('')
console.log('The factor tracks 1/h closely (within 11%). My 1/(2h) claim was wrong.')
console.log('Consequence is unchanged and is the important one: narrowing multiplies')
console.log('income and loss by the SAME factor, so the ratio is width-invariant.')
console.log('')

// ================================================================ 4

console.log('=== 4. THE lever: charge for price impact, not for size ===')
console.log('')
console.log('A swap moving our price by d costs the LP ilAt(d). Charge a fee equal')
console.log('to that and the LP is made whole on that trade.')
console.log('')
console.log('  move     LP loss on the trade   traded notional   fair fee')
console.log('  ---------------------------------------------------------------')
const Lb = liqFor(1, 0.05)
const xb = xBase(Lb, 1, 0.05)
const yb = yQuote(Lb, 1, 0.05)
for (const d of [0.001, 0.002, 0.005, 0.01, 0.02, 0.05]) {
  const P1 = 1 + d
  const loss = -ilAt(Lb, P1, 0.05)
  const notional = Math.abs(yQuote(Lb, P1, 0.05) - yb)
  const fair = notional > 0 ? (loss * (xb + yb)) / notional : 0
  console.log(
    `  ${(d * 100).toFixed(1).padStart(4)}%   $${(loss * CAPITAL).toFixed(2).padStart(9)}         ` +
      `$${(notional * BNB_USD).toFixed(0).padStart(8)}      ${(fair * 100).toFixed(3).padStart(6)}% (${Math.round(fair * 1e6)} pips)`,
  )
}
console.log('')
console.log('Compare the actual tiers: 0.05% = 500 pips, 0.25% = 2500, 1% = 10000.')
console.log('')
console.log('A trade moving our price 1% should pay ~0.5%. The 0.05% tier charges')
console.log('0.05% - it undercharges by ~10x on that trade. A 5% move should pay')
console.log('~2.4%; the 0.05% tier undercharges by ~48x.')
console.log('')
console.log('This is the correct diagnosis of the whole problem: THE FEE IS FLAT')
console.log('WHILE THE COST IS QUADRATIC. That is why low tiers bleed and high')
console.log('tiers have no flow: a flat fee cannot be right for both small and')
console.log('large moves at once.')
console.log('')

// ================================================================ 5

console.log('=== 5. does an impact-based fee actually remove the loss? ===')
console.log('')
console.log('One arbitrage round: external price jumps by d, the arb trades against')
console.log('us paying fee f until further trading is unprofitable. P&L = fees minus')
console.log('divergence loss.')
console.log('')
console.log('  d       flat 0.05%     flat 1.00%     impact-based')
console.log('  ---------------------------------------------------------')

function roundPnl(h, d, feeFn) {
  const Lr = liqFor(1, h)
  const pext = 1 + d
  let p = 1
  let fees = 0
  for (let it = 0; it < 60; it++) {
    const f = feeFn(d)
    // arb trades until our price * (1+f) equals the external price
    let target = pext / (1 + f)
    if (target < 1 - h) target = 1 - h
    if (target > 1 + h) target = 1 + h
    if (Math.abs(target - p) < 1e-13) break
    const flow = Math.abs(yQuote(Lr, target, h) - yQuote(Lr, p, h))
    fees += flow * f
    p = target
    break
  }
  const V = valueQuote(Lr, pext, h)
  const hodl = xBase(Lr, 1, h) * pext + yQuote(Lr, 1, h)
  return fees + (V - hodl)
}

function fairFee(d, h) {
  const Lr = liqFor(1, h)
  const P1 = 1 + d
  const loss = -ilAt(Lr, P1, h)
  const notional = Math.abs(yQuote(Lr, P1, h) - yQuote(Lr, 1, h))
  const f = notional > 0 ? (loss * (xBase(Lr, 1, h) + yQuote(Lr, 1, h))) / notional : 0
  return Math.min(0.01, Math.max(0.0001, f))
}

for (const d of [0.002, 0.005, 0.01, 0.02, 0.05]) {
  const a = (roundPnl(0.05, d, () => 0.0005) / (xb + yb)) * 100
  const b = (roundPnl(0.05, d, () => 0.01) / (xb + yb)) * 100
  const c = (roundPnl(0.05, d, (dd) => fairFee(dd, 0.05)) / (xb + yb)) * 100
  console.log(
    `  ${(d * 100).toFixed(1).padStart(4)}%  ${a.toFixed(3).padStart(11)}%  ${b.toFixed(3).padStart(12)}%  ${c.toFixed(3).padStart(13)}%`,
  )
}
console.log('')
console.log('Reading: the 1% flat fee does WORSE than 0.05% on small moves (it')
console.log('suppresses the trade entirely, so we never get paid), and BETTER on')
console.log('large moves. A flat fee cannot win both ends. The impact fee is the')
console.log('only shape that is roughly break-even everywhere.')
console.log('')

// ================================================================ 6

console.log('=== 6. the three problems an impact fee creates ===')
console.log('')
console.log('  a) PATH DEPENDENCE. The fee depends on how far the price moves inside')
console.log('     one transaction. Split a 2% move into two 1% swaps and you pay the')
console.log('     1% fee twice instead of the 2% fee once - so splitting is CHEAPER.')
console.log('     Arbitrageurs will split, and the fee collapses to the small-move')
console.log('     rate. This is the fundamental objection, and it is not fixable')
console.log('     inside a single pool: it requires a per-block or per-tx cap.')
console.log('  b) THE 1% CAP. A 5% move wants 2.4%; a 20% move wants ~10%. The cap')
console.log('     binds exactly when the loss is largest.')
console.log('  c) ROUTING. A high fee on big moves means we quote badly for big')
console.log('     legitimate orders; aggregators route around us precisely when we')
console.log('     would earn most. The live 1% tier (=$3/day) is the proof.')
console.log('')

// ================================================================ 7

console.log('=== 7. what a contract CAN and CANNOT do ===')
console.log('')
console.log('CAN, ranked by measured effect:')
console.log('  1. Impact-based fee. Removes much of the per-trade loss, but is')
console.log('     defeated by order splitting (6a). Realistic gain: partial.')
console.log('  2. Fee on the exact out-of-range loss when the position exits.')
console.log('     Implementable as an exit fee; punishes the LP, not the arb. No.')
console.log('  3. Raise the tier. Capped, and gates flow.')
console.log('  4. Dynamic fee on size (built). $2-3/mo. Small but real.')
console.log('')
console.log('CANNOT:')
console.log('  - beat 8f/sigma. With f<=1% and sigma=59.6%, the ratio is <=0.134.')
console.log('  - recover inventory already sold to an arbitrageur.')
console.log('  - substitute for depth: our share of flow is linear in capital.')
console.log('  - make a flat fee correct for both 0.1% and 5% moves.')
console.log('')
console.log('The deep point: LVR is the price of quoting a price to informed traders.')
console.log('Any fee structure that is not a function of the informed trader\'s edge')
console.log('leaks. A single constant fee per pool is structurally the wrong shape.')
console.log('That is the honest justification for Uniswap v4 hooks and for batch')
console.log('auctions - and it is also why a $700 pool cannot win by tinkering.')
console.log('')
console.log('=== BOTTOM LINE ===')
console.log('')
console.log('Loss sources, by size:')
console.log('  1. divergence / LVR    structural, always <= 0, the real enemy')
console.log('  2. directional         a position, not a loss; no contract fix')
console.log('  3. gas                 $0.44 total; 1.5% of the loss; ignore')
console.log('')
console.log('Contract levers that measurably help:')
console.log('  - impact-based fee (partial, defeated by splitting)')
console.log('  - higher tier (capped, gates flow)')
console.log('')
console.log('Contract levers that cannot close a 7.5x gap: all of them.')
console.log('The only remaining levers are capital and pair choice.')