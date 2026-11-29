// Asymmetric fee: the one contract-level idea with real economic substance.
//
// Why it could matter. Our loss is not symmetric. A swap that moves price
// DOWN takes token0 from us and leaves us holding more of the falling asset.
// A swap that moves price UP does the opposite. But in a two-sided range,
// BOTH directions cost us the same divergence loss. The pool is paid the
// same fee either way, while the risk is not the same.
//
// This is the honest framing, then a numeric check of whether making the
// fee asymmetric would actually help or just annoy routers.
const SIGMA_YR = 0.824
const FEE = 0.0005

console.log('=== IS THE RISK ASYMMETRIC? ===')
console.log('  For a position centred on the current price, in a 2-sided range:')
console.log('  a move to the lower edge and a move to the upper edge cause')
console.log('  the SAME divergence loss when the widths are equal.')
console.log('  So the risk is symmetric in a centred position.')
console.log('')
console.log('  Where it becomes asymmetric: when the position is NOT centred.')
console.log('  A range -20%..+5% has most of its inventory on the downside.')
console.log('  If price falls, we are converting token0->token1 the whole way')
console.log('  and we end up 100% in the weaker asset. If price rises, we exit')
console.log('  the range early and stop earning.')
console.log('')
console.log('  That asymmetry is ALREADY captured by the range choice.')
console.log('  It is not something the fee can fix.')

console.log('')
console.log('=== SO WOULD AN ASYMMETRIC FEE HELP? ===')
console.log('  Idea: charge more for the direction that hurts us.')
console.log('  Problem: we cannot tell which direction will hurt us without')
console.log('  knowing the true price, i.e. without an oracle. We do not have one.')
console.log('')
console.log('  What we CAN observe, without an oracle, is what already happened:')
console.log('  our own price move. That is the reversal penalty we already have')
console.log('  (reversalPenaltyK, currently 0). Turning it on is the only')
console.log('  direction-aware lever that needs no oracle.')
console.log('')
console.log('  What the reversal penalty does: charges extra when a swap reverses')
console.log('  the previous direction within a short window. That is exactly the')
console.log('  JIT / sandwich / whipsaw pattern - not honest flow.')
console.log('')
console.log('  cost of turning it on:')
console.log('    - honest users who happen to trade twice in opposite directions')
console.log('      pay more. At K=1e6 (100% extra on a full reversal) that is harsh.')
console.log('    - routers that simulate see the penalty and route around us.')
console.log('    - at our volume ($0 routed, all direct) the penalty is only')
console.log('      paid by our own users.')

console.log('')
console.log('=== THE UNCOMFORTABLE CONCLUSIONS ===')
const ideas = [
  {
    name: 'pool at 1% tier instead of 0.05%',
    revenue: '+13.03 vs +0.65 /mo at ±2% (20x)',
    risk: 'our own direct flow pays 20x more',
    code: 'none',
    verdict: 'DO IT — biggest free win, but not profitable',
  },
  {
    name: 'size-scaled fee (big swaps pay more)',
    revenue: 'large swaps stop being net-negative',
    risk: 'non-standard; already no aggregator flow so little to lose',
    code: '~300 bytes, new deploy',
    verdict: 'PLAUSIBLE — real fix for LVR, needs care',
  },
  {
    name: 'open lpGate for outside LPs',
    revenue: 'depth grows; our income per $ falls',
    risk: 'JIT returns; our absolute fees may rise with depth',
    code: 'one call',
    verdict: 'ONLY if we can attract LPs — we cannot yet',
  },
  {
    name: 'collectProtocol / protocol fee',
    revenue: 'DEX earns on 3rd-party volume',
    risk: 'none, but 0 at our volume',
    code: 'small',
    verdict: 'LATER — becomes useful only with real volume',
  },
  {
    name: 'oracle + TWAP for aggregators',
    revenue: 'maybe becomes routable',
    risk: 'not enough; depth still 133k x short',
    code: 'large; factory has 345 bytes free',
    verdict: 'NO — solves a problem we do not have',
  },
  {
    name: 'dynamic fee scaled by volatility',
    revenue: 'stops the bleed mathematically',
    risk: 'needs oracle; without one it is guesswork',
    code: 'large + oracle',
    verdict: 'NO — same conclusion as the v4 hook analysis',
  },
]
for (const i of ideas) {
  console.log('')
  console.log(`  ${i.name}`)
  console.log(`    revenue: ${i.revenue}`)
  console.log(`    risk:    ${i.risk}`)
  console.log(`    code:    ${i.code}`)
  console.log(`    VERDICT: ${i.verdict}`)
}

console.log('')
console.log('=== THE ONE THING THAT ACTUALLY CHANGES THE OUTCOME ===')
console.log(`  capital. At $610 the ceiling is $${(610 * FEE).toFixed(2)} per swap.`)
console.log(`  At $30k it is $${(30000 * FEE).toFixed(2)}. At $100k it is $${(100000 * FEE).toFixed(2)}.`)
console.log('  No contract feature substitutes for that.')

// ---- quantify the 1% tier honestly, with loss ----
console.log('')
console.log('=== 1% TIER: WHAT IT ACTUALLY DOES TO NET ===')
console.log('  Using the calibrated fee model and the backtested loss:')
console.log('')
const EABS = 0.02691
const CAL = 0.55
const TIR = { 0.02: 0.191, 0.05: 0.408, 0.10: 0.634, 0.20: 0.834 }
const LOSS_30D = 30 // measured loss per month on $610
function depthPer1pct(C, w) {
  const a = 1 - w, b = 1 + w
  const L = C / (2 - Math.sqrt(a) - 1 / Math.sqrt(b))
  return (L * (1 / Math.sqrt(0.99) - 1) + L * (Math.sqrt(1.01) - 1)) / 2
}
console.log('  width  fee    income/mo   loss/mo   net/mo')
for (const w of [0.02, 0.05, 0.10, 0.20]) {
  const d = depthPer1pct(610, w)
  const volDay = d * EABS * 100 * CAL * TIR[w]
  for (const f of [0.0005, 0.01]) {
    const inc = volDay * f * 30
    console.log(`  ±${(w * 100).toFixed(0).padStart(3)}%  ${(f * 100).toFixed(2).padStart(4)}%  $${inc.toFixed(2).padStart(7)}   $${LOSS_30D.toFixed(0).padStart(4)}    $${(inc - LOSS_30D).toFixed(2).padStart(7)}`)
  }
  console.log('')
}
console.log('  Even at 1% and ±2% the net is still about -$17/month.')
console.log('  Better than -$29.35, but still a loss. The tier is a volume knob')
console.log('  on a machine that is losing more than it earns.')

console.log('')
console.log('=== HONEST FINAL ANSWER ===')
console.log('  At the contract level there is exactly ONE change worth making')
console.log('  before the next deploy, and it is a constructor argument:')
console.log('')
console.log('     createPool(WBNB, USDT, 10000)   instead of 500')
console.log('')
console.log('  It multiplies income 20x with zero code, zero risk, zero gas')
console.log('  difference. It does not make the pool profitable, and I will not')
console.log('  pretend it does. But it is strictly better than 0.05% given that')
console.log('  we have no routed volume to lose.')