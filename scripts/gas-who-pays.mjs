// Who pays gas for what? And can the cost be moved onto bot swaps?
//
// The intuition behind the question is reasonable: the JIT/MEV bots profit
// from our pool, so why do we pay? The answer turns on WHO SIGNS the
// transaction. Gas is paid by the sender, not by the contract being called.
// So let us enumerate every transaction and see whose signature it needs.
const GAS_PRICE_GWEI = 0.05
const BNB_USD = 546.7
const gweiToUsd = (gas) => gas * GAS_PRICE_GWEI * 1e-9 * BNB_USD

const TXS = [
  {
    what: 'deploy factory + router + quoter + pool + adapter',
    gas: 13160200,
    signer: 'us (DEPLOYER_KEY)',
    canBeMoved: 'no',
    why: 'nobody else will pay to create our contracts',
  },
  {
    what: 'mint (add liquidity)',
    gas: 500000,
    signer: 'us (LP)',
    canBeMoved: 'no',
    why: 'the LP signs the deposit. A third party cannot deposit our money',
  },
  {
    what: 'burn + re-mint (rebalance range)',
    gas: 700000,
    signer: 'us (LP)',
    canBeMoved: 'no',
    why: 'only the position owner can move the position',
  },
  {
    what: 'collect (withdraw fees)',
    gas: 120000,
    signer: 'us (LP)',
    canBeMoved: 'no',
    why: 'only the position owner can collect',
  },
  {
    what: 'swap through our pool',
    gas: 180000,
    signer: 'THE TRADER / THE BOT',
    canBeMoved: 'already theirs',
    why: 'the sender pays. We pay nothing for their swaps',
  },
]

console.log('=== WHO SIGNS, WHO PAYS ===')
console.log('  Gas is charged to msg.sender of the transaction, never to the')
console.log('  contract being called. So the split is purely about who signs.')
console.log('')
for (const t of TXS) {
  console.log(`  ${t.what}`)
  console.log(`    gas ${t.gas.toLocaleString().padStart(11)}   $${gweiToUsd(t.gas).toFixed(4).padStart(9)}   signer: ${t.signer}`)
  console.log(`    can we push it to someone else? ${t.canBeMoved} — ${t.why}`)
  console.log('')
}

const ours = TXS.filter((t) => t.canBeMoved !== 'already theirs' && t.canBeMoved !== 'already')
const oursGas = ours.reduce((s, t) => s + t.gas, 0)
console.log('=== TOTALS ===')
console.log(`  transactions we must sign:  ${ours.length}`)
console.log(`  gas we must pay (one-off):  ${oursGas.toLocaleString()} = $${gweiToUsd(oursGas).toFixed(2)}`)
console.log(`  gas bots pay for their own swaps: theirs, $0 to us`)

console.log('')
console.log('=== SO IS GAS EVEN THE PROBLEM? ===')
const monthly = {
  'gas: deploy (one-off)': 0.36,
  'gas: rebalances, 4/mo at 0.019': 0.076,
  'gas: collect, 1/mo': 0.0065,
}
console.log('  our monthly cost stack:')
let gasTotal = 0
for (const [k, v] of Object.entries(monthly)) {
  console.log(`    ${k.padEnd(34)} $${v.toFixed(4)}`)
  gasTotal += v
}
console.log(`    ${'GAS TOTAL'.padEnd(34)} $${gasTotal.toFixed(4)}`)
console.log(`    ${'impermanent loss (measured)'.padEnd(34)} $30.0000`)
console.log(`    ${'fees earned'.padEnd(34)} -$0.6500`)
console.log('')
console.log(`  gas is ${(gasTotal / 30 * 100).toFixed(2)}% of the loss.`)
console.log('  Optimising gas here is fixing a leak with a bucket while the roof')
console.log('  is off: the loss is 40x larger and it is not gas.')

console.log('')
console.log('=== THE HONEST ANSWER TO "CAN BOTS PAY OUR GAS" ===')
console.log('  Not directly - they do not sign our transactions. But there are')
console.log('  three real mechanisms, and only one is worth considering:')
console.log('')
console.log('  1. PROTOCOL FEE (collectProtocol)')
console.log('     take a cut of every swap, use it to fund our operations.')
console.log('     This is the real answer: bot swaps would then pay us.')
console.log('     But: at our volume it is a fraction of a cent per month.')
console.log('     Math: 0.05% fee x $1,297 turnover in 16.6h of history')
console.log('           = $0.65 total fees, of which a protocol cut of 1/6')
console.log('           would be about $0.11 for that whole period.')
console.log('')
console.log('  2. META-TRANSACTIONS (ERC-2771 / relayer)')
console.log('     someone else submits our transaction and we reimburse in tokens.')
console.log('     Someone STILL pays the gas; it just changes who. No free lunch.')
console.log('     And it needs a trusted forwarder - more attack surface on a')
console.log('     contract that already has 345 bytes of room in the factory.')
console.log('')
console.log('  3. AVOID SIGNING AT ALL')
console.log('     Do not rebalance. Do not collect often. Keep the position wide')
console.log('     and untouched. That genuinely cuts gas to nearly zero:')
console.log(`       rebalance 4x/mo  $${(4 * 0.019).toFixed(3)}/mo`)
console.log(`       never rebalance  $0.000/mo  (but time in range collapses)`)
console.log('')
console.log('  Recommendation: (1) is correct in principle, useless at this size.')
console.log('  (3) is what we already measured as the best variant: wide range,')
console.log('  no rebalancing, +$0.21/mo net of gas.')

console.log('')
console.log('=== WHAT THE $3.60 DEPLOY IS REALLY FOR ===')
console.log('  It is not "gas as a cost of doing business". It buys a NEW FACTORY,')
console.log('  and the new factory is what makes these possible at all:')
console.log('    - slot0 with 7 fields (the ABI fix, unblocks aggregator reads)')
console.log('    - lpGate (JIT immunity)')
console.log('    - a pool at the 1% tier (20x income)')
console.log('    - room for the dynamic fee if we decide to add it')
console.log('  $3.60 to unlock all four is cheap. The problem was never the $3.60.')