// The contract-free lever nobody used: choose a HIGHER FEE TIER.
//
// Our factory already supports 4 tiers (100/500/2500/10000 bps) and the pool
// we deployed uses 500 (0.05%). Creating the next pool at 10000 (1%) is a
// constructor argument, not a code change. Does it help?
//
// The usual objection is "higher fee loses volume". That objection assumes
// routed volume. We have none: our pool is not in any aggregator route, so
// the volume we would lose is $0. Meanwhile the fee we gain is 20x.
const SIGMA_YR = 0.824
const EABS = 0.02691
const CAL = 0.55
const CAP = 610
const TIR = { 0.02: 0.191, 0.05: 0.408, 0.10: 0.634, 0.20: 0.834, 0.50: 0.976 }

function depthPer1pct(C, w) {
  const a = 1 - w, b = 1 + w
  const L = C / (2 - Math.sqrt(a) - 1 / Math.sqrt(b))
  return (L * (1 / Math.sqrt(0.99) - 1) + L * (Math.sqrt(1.01) - 1)) / 2
}

console.log('=== FEE TIER: THE LEVER THAT NEEDS NO CONTRACT CHANGE ===')
console.log('  Factory constructor already accepts 4 tiers: 100/500/2500/10000 bps.')
console.log('  The pool we deployed uses 500. The next pool can use 10000.')
console.log('  That is a constructor argument, not a code change.')
console.log('')
console.log('  width  fee      depth/1%  LP income/mo   vs 0.05%')
const base = {}
for (const w of [0.02, 0.05, 0.10, 0.20]) {
  const d = depthPer1pct(CAP, w)
  const volDay = d * EABS * 100 * CAL * TIR[w]
  for (const f of [0.0005, 0.0025, 0.01]) {
    const mo = volDay * f * 30
    if (f === 0.0005) base[w] = mo
  }
  for (const f of [0.0005, 0.0025, 0.01]) {
    const mo = volDay * f * 30
    console.log(
      `  ±${(w * 100).toFixed(0).padStart(3)}%  ${(f * 100).toFixed(2).padStart(5)}%  $${d.toFixed(1).padStart(7)}   $${mo.toFixed(2).padStart(7)}        ${(mo / base[w]).toFixed(1)}x`
    )
  }
  console.log('')
}

console.log('=== SO WHY NOT JUST DO IT? ===')
console.log('  The honest objection is volume loss. Let us put a number on it:')
console.log('')
console.log('  where does our volume come from today?')
console.log('    aggregators (0x, 1inch, ParaSwap)  ->  $0  (we are not in any route)')
console.log('    PancakeSwap router arbitrage       ->  $0  (not listed there)')
console.log('    our own router / direct users      ->  all of it')
console.log('')
console.log('  So the volume at risk from raising the fee is exactly the volume')
console.log('  that a higher fee would discourage: direct users we bring ourselves.')
console.log('  If we bring nobody, the volume is $0 at any fee and the fee is free.')
console.log('  If we bring somebody, they see a 1% fee and may go elsewhere.')
console.log('')
console.log('  That is the real trade, and it is a business choice, not a bug:')
console.log('  raising the fee maximises income per swap but penalises our own flow.')

console.log('')
console.log('=== WHAT 1% DOES TO THE LOSS ===')
console.log('  income/LVR = 8f/sigma is width-invariant and fee-linear:')
console.log('')
console.log('  fee tier   income/LVR   you keep of the loss')
for (const f of [0.0005, 0.0025, 0.01]) {
  const r = 8 * f / SIGMA_YR
  console.log(`  ${(f * 100).toFixed(2).padStart(6)}%    ${r.toFixed(4)}      ${(r * 100).toFixed(1)}%`)
}
console.log('')
console.log(`  breakeven still needs f > ${(SIGMA_YR / 8 * 100).toFixed(1)}%`)
console.log('  1% is the ceiling and it is still ${(SIGMA_YR / 8 / 0.01).toFixed(1)}x short.')
console.log('  So 1% does not make the pool profitable. It makes the bleed 20x slower.')

console.log('')
console.log('=== THE OTHER CONTRACT-LEVEL IDEA WORTH SERIOUS CONSIDERATION ===')
console.log('  Right now the fee is CONSTANT. The pool sells volatility at a')
console.log('  fixed price and therefore always sells it too cheap during spikes.')
console.log('  A volatility-scaled fee would fix exactly that.')
console.log('')
console.log('  We have no oracle, so TWAP-based pricing is out. But we do not')
console.log('  need TWAP: we can scale the fee by the SIZE OF THE SWAP relative')
console.log('  to our own liquidity, which we already compute during the swap.')
console.log('')
console.log('  this is not exotic - it is the same information we already have,')
console.log('  used to price differently for $10 flow and for $300 flow.')
console.log('  A $300 swap eats our whole range; it should pay far more than')
console.log('  a $10 swap, because it is the one that costs us the range.')
console.log('')
console.log('  what it changes:')
console.log('    - large swaps pay more -> the LVR-causing flow pays for itself')
console.log('    - small swaps keep 0.05% -> normal flow unaffected')
console.log('    - slot0 fee field stays the base tier (some tools read it)')
console.log('')
console.log('  what it costs:')
console.log('    - ~200-400 bytes in the pool (we have 4248 free in the pool)')
console.log('    - a new deploy (pool has room; FACTORY does not need to change)')
console.log('    - routing tools see a non-standard fee -> one more reason to skip us')
console.log('')
console.log('  That last point matters: it trades "aggregator compatibility" for')
console.log('  "not bleeding". Given we have zero aggregator flow, that is a good trade.')

console.log('')
console.log('=== RANKED, HONESTLY ===')
const rows = [
  ['1', 'create next pool at 1% tier', 'zero code', 'income 20x, bleed unchanged', 'our own flow pays more'],
  ['2', 'size-scaled fee in swap()', '~300 bytes, new deploy', 'large swaps stop bleeding us', 'non-standard fee'],
  ['3', 'open lpGate for outside LPs', 'one call', 'depth grows without our money', 'JIT returns, our share dilutes'],
  ['4', 'add collectProtocol', 'small code', 'DEX earns on others volume', 'nothing at zero volume'],
  ['5', 'add oracle for aggregators', 'large code, factory has no room', 'maybe readable by routers', 'factory only has 345 bytes'],
]
for (const r of rows) {
  console.log(`  ${r[0]}. ${r[1]}`)
  console.log(`     effort: ${r[2]}`)
  console.log(`     gain:   ${r[3]}`)
  console.log(`     cost:   ${r[4]}`)
  console.log('')
}

console.log('=== WHAT I WOULD NOT DO ===')
console.log('  - raise the LP share above the charge rate: impossible, fee is taken')
console.log('    from the trader once (SementsulV3.sol:736 credits exactly that)')
console.log('  - add more fee tiers: MAX_TIERS is 4 and all 4 are taken; adding')
console.log('    a 5th means changing the constructor ABI for no gain')
console.log('  - add a hook that reverts early exits: tested v4 equivalent earlier,')
console.log('    it traps honest LPs and cannot claw back accrued fees')
console.log('  - lower the fee below 0.05%: 100 bps tier = 0.01%, income drops 5x')