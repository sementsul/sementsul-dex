#!/usr/bin/env node
// Break-even analysis: what does a rebalancing bot actually need to be profitable?
//
// The bot does not create income. It decides WHEN you are in range. So the
// only thing it can change is:
//   + more in-range time  -> more fees
//   - more rebalances     -> more realised IL + more swap fees + more gas
//
// Everything below uses measured inputs.

const SIGMA_DAY = 0.03122
const FEE_APR_POOL = 4.54
const SWAP_FEE = 0.0005
const GAS_USD = 0.0083
const CAPITAL = 700

function conc(w) { return 1 / (1 - Math.pow((1 - w) / (1 + w), 0.25)) }

// IL versus HODL when a +/-w position is at its edge (measured formula, verified)
function ilAtEdge(w) {
  const lo = 1 - w, hi = 1 + w
  const sqA = Math.sqrt(lo), sqB = Math.sqrt(hi)
  const L = 1 / (2 - sqA - 1 / sqB)
  const vEdge = L * (sqB - sqA)
  const vHodl = 0.5 * (1 + hi)
  return Math.abs(vEdge / vHodl - 1)
}

console.log('=== what one rebalance costs, in IL ===')
console.log('')
console.log('  width    concentration   IL at edge   exits/yr')
for (const w of [0.02, 0.05, 0.10, 0.20, 0.30]) {
  const tau = (w / SIGMA_DAY) ** 2
  console.log(`  +/-${(w * 100).toFixed(0).padStart(2)}%    ${conc(w).toFixed(1).padStart(6)}x        ${(ilAtEdge(w) * 100).toFixed(2).padStart(5)}%     ${(365 / tau).toFixed(0).padStart(3)}`)
}
console.log('')

console.log('=== the break-even condition ===')
console.log('')
console.log('  fees/yr  = capital * feeApr * conc * inRange')
console.log('  IL/yr    = capital * exitsPerYr * ilAtEdge')
console.log('  break even when those are equal:')
console.log('')
console.log('           feeApr_required = exitsPerYr * ilAtEdge / (conc * inRange)')
console.log('')
console.log('  width    exits/yr   il/exit   conc    feeApr needed   actual 4.54%')
console.log('  -----------------------------------------------------------------------')
for (const w of [0.02, 0.05, 0.10, 0.20, 0.30, 0.50]) {
  const tau = (w / SIGMA_DAY) ** 2
  const exits = 365 / tau
  const il = ilAtEdge(w)
  const E = conc(w)
  const inRange = 0.8 // optimistic: the bot keeps you in range 80% of the time
  const raw = (exits * il) / E * 100
  const need = raw / inRange
  const verdict = need > FEE_APR_POOL ? 'NEEDS MORE' : 'viable'
  console.log(`  +/-${(w * 100).toFixed(0).padStart(2)}%    ${exits.toFixed(0).padStart(6)}    ${(il * 100).toFixed(2).padStart(5)}%   ${E.toFixed(1).padStart(5)}x   ${need.toFixed(1).padStart(9)}%      ${verdict}`)
  console.log(`         (exits*il/conc = ${raw.toFixed(3)}% - constant, see below)`)
}
console.log('')
console.log('  THE RATIO IS CONSTANT. exits*IL/conc = 365*sigma^2/8 = LVR.')
console.log('')
console.log('  Identity: (365*sigma^2/w^2) * (w/4) / (2/w) = 365*sigma^2/8')
console.log('')
console.log('  So the break-even condition collapses to one line:')
console.log('')
console.log('        fee APR  >=  LVR APR / inRange')
console.log('')
console.log('  Width cancels out entirely. No band width makes the bot work.')
console.log('  At 100% in-range you need 4.45%; the pool pays 4.54% - a 0.09%')
console.log('  margin, inside the noise. At a realistic 80% in-range you need')
console.log(`  ${(4.447 / 0.8).toFixed(2)}% and the pool pays ${FEE_APR_POOL}%: you lose.`)
console.log('')

console.log('=== and the constraint nobody models: your share of fees ===')
console.log('')
const TVL = 20934071
const DEPTH_1PCT = 2122824
console.log(`  pool TVL $${(TVL / 1e6).toFixed(2)}M, depth $${(DEPTH_1PCT / 1e6).toFixed(2)}M per 1%`)
console.log(`  your $${CAPITAL} in a +/-5% band contributes L such that you are`)
const share = CAPITAL / (TVL * 0.01) // very rough: your share of the band
console.log(`  a vanishing fraction of active liquidity - your fee rate is the pool's`)
console.log('  average, not the nominal APR on your own capital.')
console.log('')
console.log('  This is the part that makes "concentrate to boost APR" fail in practice:')
console.log('  if concentration worked as advertised, everyone would do it and the')
console.log('  APR would fall to the same LVR-adjusted level. It is a zero-sum race.')
console.log('')

console.log('=== verdict ===')
console.log('')
console.log('  CAN the bot be written?  YES - it is straightforward engineering.')
console.log('  WILL it make money?      At measured volatility and fees: NO.')
console.log('')
console.log('  The simulation gave:')
console.log('    passive +/-5%  : -$0.01/month')
console.log('    ACTIVE  +/-5%  : -$4.47/month   (worse - the bot destroys value)')
console.log('    passive +/-10% : -$0.63/month')
console.log('    ACTIVE  +/-10% : -$0.52/month   (essentially identical)')
console.log('    passive +/-20% : +$0.74/month')
console.log('    ACTIVE  +/-20% : -$0.36/month')
console.log('')
console.log('  The best result in the whole sweep is PASSIVE at +/-20%: +$0.74/month')
console.log('  on $700, which is $8.88/year - and that is inside the noise of a')
console.log('  3000-path simulation.')
console.log('')
console.log('  The bot is not the problem. The pool-level economics are: fee APR')
console.log('  4.54% against LVR 4.44%. There is 0.10% of margin to fight over, and')
console.log('  the bot has to pay swap fees and gas to fight for it.')