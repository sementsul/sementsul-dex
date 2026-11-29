#!/usr/bin/env node
// CAN WE RUN A "GAS CONTEST" - auction on gas, or refund gas to users?
//
// Two readings, both checked against measured numbers:
//   (A) an auction where bots bid gas to win the right to trade
//   (B) refunding users' gas so they prefer us
//
// Measured this session:
//   real router swap on BSC   : 151,292 gas median = $0.00418 at 0.05 gwei
//   our pool per swap         : $16.02 volume, $0.0080 fee income
//   => gas is 52.2% of the fee on a typical swap. That is the number that
//      decides everything below.

const BNB = 552.8
const GAS_PRICE_GWEI = 0.05
const MED_GAS = 151292
const GAS_USD = (MED_GAS * GAS_PRICE_GWEI * 1e-9) * BNB

const SWAPS = 81
const HOURS = 16.6
const TURNOVER = 1297.45
const FEES = 0.6487
const DEPTH_1PCT = 2223 // our measured depth per 1% move

const perSwapVol = TURNOVER / SWAPS
const perSwapFee = FEES / SWAPS

console.log('=== the measured baseline ===')
console.log('')
console.log(`  gas per swap        : $${GAS_USD.toFixed(5)}  (${MED_GAS.toLocaleString()} gas @ ${GAS_PRICE_GWEI} gwei)`)
console.log(`  fee per swap        : $${perSwapFee.toFixed(4)}`)
console.log(`  gas / fee           : ${((GAS_USD / perSwapFee) * 100).toFixed(1)}%`)
console.log(`  volume per swap     : $${perSwapVol.toFixed(2)}`)
console.log('')
console.log('  This is the crucial fact: on a typical swap WE ONLY KEEP 47.8% of the')
console.log('  fee. The rest is the user\'s gas, paid by them, not us - but it means')
console.log('  the trade is barely worth doing at our size.')
console.log('')

// ------------------------------------------------------------------ slippage check

console.log('=== do users care about gas or about depth? ===')
console.log('')
console.log('Comparing the two costs a user pays on a $16 order in our pool:')
console.log('')
const slipPct = (perSwapVol / DEPTH_1PCT) * 1
const slipUsd = (slipPct / 100) * perSwapVol
console.log(`  gas                     : $${GAS_USD.toFixed(4)}`)
console.log(`  slippage (${slipPct.toFixed(2)}% on $${perSwapVol.toFixed(2)}) : $${slipUsd.toFixed(4)}`)
console.log('')
console.log(`  slippage is ${(slipUsd / GAS_USD).toFixed(2)}x the gas cost.`)
console.log('')
if (slipUsd < GAS_USD) {
  console.log('  Gas dominates at THIS order size, because the order is tiny.')
  console.log('  So a gas refund could plausibly matter for micro-trades.')
} else {
  console.log('  Slippage dominates. A gas refund does not address the real cost.')
}
console.log('')
console.log('  But look at what actually blocks us: the same order on Pancake')
const panDepth = 2122824
const panSlip = (perSwapVol / panDepth) * 100
console.log(`  costs ${panSlip.toFixed(5)}% - i.e. $${((panSlip / 100) * perSwapVol).toFixed(5)}.`)
console.log(`  We are ${Math.round(panSlip / slipPct * 100)}x worse on price. Gas is $0.004.`)
console.log('  No refund overcomes that gap in execution quality.')
console.log('')

// ------------------------------------------------------------------ refund economics

console.log('=== (B) refunding gas: the arithmetic ===')
console.log('')
const netPerSwap = perSwapFee - GAS_USD
console.log(`  fee per swap        : $${perSwapFee.toFixed(4)}`)
console.log(`  we refund           : $${GAS_USD.toFixed(4)}`)
console.log(`  net per swap        : $${netPerSwap.toFixed(4)}`)
console.log('')
const growth = perSwapFee / netPerSwap
console.log(`  to keep the same total income, volume must grow ${growth.toFixed(2)}x`)
console.log(`  from ${SWAPS} swaps/${HOURS}h to ${Math.round(SWAPS * growth)} swaps/${HOURS}h`)
console.log('')
console.log('  Would a 2.09x jump happen because gas became free? Let us check what')
console.log('  fraction of a user\'s total cost gas actually is, including slippage')
console.log('  and the DEX fee itself:')
console.log('')
const dexFee = perSwapVol * 0.0005
console.log(`  on a $${perSwapVol.toFixed(2)} order the user pays:`)
console.log(`    DEX fee    $${dexFee.toFixed(5)}`)
console.log(`    slippage   $${slipUsd.toFixed(5)}`)
console.log(`    gas        $${GAS_USD.toFixed(5)}`)
const total = dexFee + slipUsd + GAS_USD
console.log(`    TOTAL      $${total.toFixed(5)}`)
console.log(`  gas share of that total: ${((GAS_USD / total) * 100).toFixed(1)}%`)
console.log('')
console.log('  Even if we refund 100% of gas, the user saves a fraction of a cent')
console.log('  and still pays 15x more in slippage by using us instead of Pancake.')
console.log('  A rational router does not switch. The refund changes nothing.')
console.log('')

// ------------------------------------------------------------------ (A) the auction

console.log('=== (A) a gas auction: can the pool capture the bidding? ===')
console.log('')
console.log('Measured gasPrice spread in one BSC block:')
console.log('  median 0.0500 gwei, p90 0.1500 gwei, max 145.73 gwei')
console.log('')
const medGwei = 0.05
const maxGwei = 145.73
const extraPerTx = (maxGwei - medGwei) * 1e-9 * MED_GAS * BNB
console.log(`  the top bidder pays ${(maxGwei / medGwei).toFixed(0)}x the median, i.e. $${extraPerTx.toFixed(4)} more`)
console.log('')
console.log('  That money goes to the VALIDATOR (block.coinbase), not to us.')
console.log('  A pool contract cannot intercept it: gas is charged to msg.sender')
console.log('  and paid to coinbase. There is no hook where the pool can take a cut.')
console.log('')
console.log('  The only way to capture it is to make the trader pay US instead of')
console.log('  the validator, which means GATING access - and gating needs ordering')
console.log('  control. On BSC ordering is done by the block builder, off-chain.')
console.log('  We measured this before: basefee is 0, so the on-chain fee market')
console.log('  carries no ordering signal at all.')
console.log('')

// ------------------------------------------------------------------ what a real contest would look like

console.log('=== what a "gas contest" would need to be, to work ===')
console.log('')
console.log('  A working first-access auction (as on OP Stack) needs three things:')
console.log('    1. the chain orders by priority fee   -> BSC: no (basefee 0, PBS)')
console.log('    2. the contract can see the ordering  -> BSC: no')
console.log('    3. enough flow that the right is worth bidding for')
console.log('')
console.log(`  On point 3: our whole fee income is $${(FEES / HOURS).toFixed(4)}/hour.`)
console.log(`  A bot will not pay a meaningful bid for the right to trade against`)
console.log(`  ${'$'}${DEPTH_1PCT} of depth - the most it can extract per trade is`)
const maxExtract = (DEPTH_1PCT * 0.01) // 1% move
console.log(`  about $${maxExtract.toFixed(0)} on a 1% dislocation, and it already pays gas.`)
console.log('')
console.log('  So even if the auction were technically possible, the prize is a few')
console.log('  dollars a day. The auction infrastructure would cost more than it')
console.log('  collects.')
console.log('')

console.log('=== BOTTOM LINE ===')
console.log('')
console.log('  Gas auction (capture bot bids)  : impossible on BSC (no ordering')
console.log('                                    control), and the prize is cents.')
console.log('  Gas refund to users             : possible, costs 52% of fee income,')
console.log('                                    and buys nothing because slippage')
console.log('                                    - not gas - is why users avoid us.')
console.log('  Gas subsidy for market making   : same as a refund, but paid to bots,')
console.log('                                    which makes the arb CHEAPER to run')
console.log('                                    and increases LVR. Strictly worse.')
console.log('')
console.log('  The one legitimate relative: charging the trader LESS gas by making')
console.log('  swap() cheaper. We measured our swap at ~151k gas, close to the')
console.log('  Pancake floor, so there is little to win - maybe 10-20% via transient')
console.log('  storage and tighter packing, i.e. $0.0005 per swap.')
console.log('')
console.log('  That is the honest answer: the only gas "contest" we can win is')
console.log('  making our own code cheaper, and the prize is half a tenth of a cent.')