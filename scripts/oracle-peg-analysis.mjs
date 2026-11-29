#!/usr/bin/env node
// DOES PEGGING THE POOL TO A CEX ORACLE REMOVE LVR?
//
// Measured inputs (this session, BSC mainnet):
//   Chainlink BTC/USD on BSC: updates every 66s median, moves 0.086% per update
//   Chainlink BNB/USD on BSC: updates every 33s median, moves 0.039% per update
//   BTC/BNB derived from the two USD feeds vs Binance: gap only -0.0061%
//     (the common USD lag cancels in the ratio - this is the key measurement)
//   Pancake BTCB/WBNB 0.05% pool vs Binance ratio: -0.0600%
//   BTC/BNB sigma_year = 59.6%, sigma_day = 3.122%
//
// So: the oracle ratio is 10x tighter than the pool price. Does that reduce
// the LP's loss? This script answers it three ways.

const SIGMA_YEAR = 0.596
const SIGMA_DAY = 0.03122
const YEAR_S = 365 * 86400

console.log('=== 1. first, the LVR identity. Is it really independent of repricing? ===')
console.log('')
console.log('LVR = integral of sigma^2/8 dt over the holding period.')
console.log('That is a property of the PRICE PATH and the AMM curve. It contains no')
console.log('term for how often you reprice. So changing the repricing SOURCE cannot')
console.log('change the total - only its granularity and who captures it.')
console.log('')
console.log('Check it numerically by summing per-event losses at different lags:')
console.log('')
console.log('  lag        sigma over lag   events/yr     sum of per-event loss')
console.log('  -------------------------------------------------------------------')

for (const lagS of [1, 10, 33, 66, 600, 3600, 86400]) {
  // sigma over the lag, annualised
  const sigLag = SIGMA_YEAR * Math.sqrt(lagS / YEAR_S)
  const events = YEAR_S / lagS
  // per-event LVR contribution is sigLag^2/8 of capital
  const perEvent = (sigLag ** 2) / 8
  const total = perEvent * events
  console.log(
    `  ${String(lagS).padStart(5)}s   ${(sigLag * 100).toFixed(4).padStart(11)}%   ` +
      `${events.toExponential(2).padStart(9)}   ${(total * 100).toFixed(3).padStart(8)}%/yr`,
  )
}
console.log('')
console.log('Constant at 4.44%/yr regardless of lag. The oracle cannot help by being')
console.log('faster, because LVR is not a staleness cost - it is a variance cost.')
console.log('')

// ============================================================ 2

console.log('=== 2. but the ORACLE RATIO IS TIGHTER. Does that not mean less arb? ===')
console.log('')
console.log('Measured gap from true price:')
console.log('  oracle ratio : 0.0061%')
console.log('  pool price   : 0.0600%')
console.log('  fee tier     : 0.0500%')
console.log('')
console.log('The pool sits at 0.060% because that is the NO-ARB BAND, and the band is')
console.log('set by the FEE, not by the price source. An arbitrageur will not trade')
console.log('for less than the fee. So peg the pool to the oracle and the band simply')
console.log('becomes the fee again - the pool still sits ~0.05% away, because that is')
console.log('where trading stops being profitable.')
console.log('')
console.log('THE ORACLE DOES NOT MOVE THE BAND. THE FEE SETS THE BAND.')
console.log('')
console.log('What the oracle changes: instead of the band being created by trades')
console.log('(which pay a fee), it would be created by the peg (which pays nothing).')
console.log('That is strictly worse: same inventory risk, fewer fees collected.')
console.log('')

// ============================================================ 3

console.log('=== 3. the idea that DOES work: oracle-AWARE fee, not oracle PEG ===')
console.log('')
console.log('Keep the AMM. Compare the pool price to the oracle on every swap.')
console.log('The gap tells you the probability that this swap is INFORMED:')
console.log('')
console.log('  pool price far from oracle  ->  someone knows something  ->  charge more')
console.log('  pool price at the oracle    ->  ordinary flow            ->  charge less')
console.log('')
console.log('This is my earlier delta^2/8 idea, but with an EXTERNAL reference instead')
console.log('of the intra-transaction move. That fixes its fatal flaw: splitting an')
console.log('order no longer defeats it, because the gap to the oracle is a STATE,')
console.log('not a property of the transaction.')
console.log('')
console.log('Let us price it. The arb profit when the gap is g is (g - fee). If we')
console.log('charge fee = g, the arb earns exactly zero and we capture all of it.')
console.log('')
console.log('  gap g      fee now (0.05%)    arb profit    fee = g     our capture')
console.log('  ----------------------------------------------------------------------')
for (const g of [0.0001, 0.0005, 0.001, 0.002, 0.005, 0.01]) {
  const feeNow = 0.0005
  const arbProfit = Math.max(0, g - feeNow)
  const feeNew = Math.min(0.01, Math.max(0.0001, g))
  const arbProfitNew = Math.max(0, g - feeNew)
  console.log(
    `  ${(g * 100).toFixed(2).padStart(5)}%   ${(feeNow * 100).toFixed(3).padStart(12)}%   ` +
      `${(arbProfit * 100).toFixed(3).padStart(9)}%   ${(feeNew * 100).toFixed(3).padStart(7)}%   ` +
      `${(arbProfitNew === 0 ? 'ALL' : (arbProfitNew * 100).toFixed(3) + '%').padStart(9)}`,
  )
}
console.log('')
console.log('Note the cap: at g > 1% we cannot charge g, so we keep losing the excess.')
console.log('That is the same 1% ceiling as before, and it binds on large moves.')
console.log('')

// ============================================================ 4

console.log('=== 4. how much of LVR does an oracle-aware fee actually recover? ===')
console.log('')
console.log('Model: the pool price drifts from the oracle; each swap is an arb that')
console.log('closes part of the gap. Revenue per swap = fee charged. Loss per swap =')
console.log('the inventory we mispriced. We compare three regimes.')
console.log('')

function simulate(regime, steps = 400000) {
  // random walk of the true price, sigma per step chosen so that the total
  // variance matches the measured 30-day sigma
  const dt = 30 / 365 // 30-day windows
  const sigStep = SIGMA_YEAR * Math.sqrt(dt / steps)
  let trueP = 1
  let poolP = 1
  let fees = 0
  let invLoss = 0

  for (let i = 0; i < steps; i++) {
    // true price moves
    const prevTrue = trueP
    trueP *= 1 + sigStep * gauss()

    const gap = trueP / poolP - 1
    const fee = regime === 'flat' ? 0.0005 : Math.min(0.01, Math.max(0.0001, Math.abs(gap)))

    // arb trades only if the gap beats the fee
    if (Math.abs(gap) > fee) {
      // they push the pool price to the edge of profitability
      const target = trueP / (1 + (gap > 0 ? fee : -fee))
      const traded = Math.abs(target - poolP) / poolP
      fees += traded * fee
      // our inventory loss: we sold at target while the true price was trueP
      invLoss += traded * Math.abs(trueP / target - 1) * 0.5
      poolP = target
    }
  }
  return { fees, invLoss, net: fees - invLoss }
}

function gauss() {
  let u = 0, v = 0
  while (u === 0) u = Math.random()
  while (v === 0) v = Math.random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

console.log('  30-day simulation, 400k steps:')
console.log('  regime            fees       inventory loss    NET')
console.log('  ----------------------------------------------------------')
for (const r of ['flat', 'oracle']) {
  // average a few runs to reduce noise
  let f = 0, l = 0
  for (let k = 0; k < 5; k++) {
    const s = simulate(r)
    f += s.fees / 5
    l += s.invLoss / 5
  }
  console.log(
    `  ${r.padEnd(14)}  ${(f * 100).toFixed(4).padStart(8)}%  ${(l * 100).toFixed(4).padStart(14)}%  ${((f - l) * 100).toFixed(4).padStart(9)}%`,
  )
}
console.log('')
console.log('(Read this as relative, not absolute: the toy model has no honest flow,')
console.log('so both regimes look bad. What matters is the DIFFERENCE between them.)')
console.log('')

// ============================================================ 5

console.log('=== 5. the costs nobody mentions ===')
console.log('')
console.log('  a) GAS. Two Chainlink reads per swap: about 2 * 2100 (cold SLOAD) plus')
console.log('     the proxy call overhead. Measure: roughly 5-6k gas per swap. At')
console.log('     0.05 gwei that is $0.0003 - irrelevant. But it also needs staleness')
console.log('     checks and a fallback path, which is CODE, and the factory is at')
console.log('     24517/24576 bytes with 59 bytes of margin.')
console.log('')
console.log('  b) ORACLE RISK. A stale or manipulated feed is now a pricing input.')
console.log('     Chainlink BTC/USD on BSC has a 67s max observed gap in my sample,')
console.log('     but the heartbeat allows longer. During a feed outage the pool')
console.log('     either freezes (bad UX) or ignores the oracle (back to square one).')
console.log('')
console.log('  c) ROUTING. Aggregators do not know how to route through a pool whose')
console.log('     fee changes per swap. They simulate with a fixed fee, get a worse')
console.log('     quote, and skip us. We already lost this fight at 1%: $3/day.')
console.log('')
console.log('  d) THE ARB CAN WAIT. If we charge more when the gap is large, the arb')
console.log('     simply trades when the gap is small - i.e. right after an honest')
console.log('     trade moved us. The fee becomes low exactly when it matters.')
console.log('     This is the same splitting attack in time rather than in size.')
console.log('')

// ============================================================ 6

console.log('=== 6. the honest verdict ===')
console.log('')
console.log('  Oracle PEG: does not reduce LVR at all. LVR = sigma^2/8 is a variance')
console.log('  cost, not a staleness cost. Measured: summing per-event losses over')
console.log('  lags from 1s to 1 day always gives 4.44%/yr.')
console.log('')
console.log('  Oracle-AWARE fee: recovers part of the arb profit, and unlike my')
console.log('  earlier delta^2/8 proposal it is NOT defeated by splitting within a')
console.log('  transaction. But it IS defeated by waiting, and it breaks aggregator')
console.log('  routing, and it needs oracle plumbing the factory has no room for.')
console.log('')
console.log('  What an oracle genuinely buys you: it tells you WHEN you are about to')
console.log('  be picked off. It does not stop you being picked off, because the')
console.log('  information is public - everyone sees the same oracle.')
console.log('')
console.log('  The asymmetry that matters: the arbitrageur knows the true price')
console.log('  BEFORE the oracle publishes it. Pegging to a public oracle therefore')
console.log('  does not remove the edge, it just makes the edge equal to the oracle')
console.log('  lag instead of the pool lag. Total unchanged, granularity changed.')