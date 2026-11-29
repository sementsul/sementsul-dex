#!/usr/bin/env node
// Oracle-anchored PMM on BNB/USDT: what the chain actually says.
//
// Measured this session on BSC mainnet:
//   Pyth BNB/USD  on-chain: $687.07   age 20.1 days   (live Binance: $554.63)
//   Pyth BTC/USD  on-chain: $58155    age  4.0 days
//   Pyth USDT/USD on-chain: $0.9988   age 37.9 days
//   getPriceNoOlderThan(anything up to 86400s) REVERTS -> nobody pushes updates
//
// So the premise "sub-second Pyth updates on BSC" is false as measured.
// A pull oracle is a TRANSPORT, not a feed: someone must push the signed
// update on-chain, and on BSC nobody does.

const LIVE_BNB = 554.63
const PYTH_BNB = 687.0709
const CAP = 700

console.log('=== 1. the oracle error, and what it costs ===')
console.log('')
const err = (PYTH_BNB / LIVE_BNB - 1) * 100
console.log(`  Pyth says BNB = $${PYTH_BNB.toFixed(2)}`)
console.log(`  market says   = $${LIVE_BNB.toFixed(2)}`)
console.log(`  error         = +${err.toFixed(2)}%`)
console.log('')
console.log('  An oracle-anchored pool would believe BNB is worth MORE than it is.')
console.log('  So it BUYS BNB at $687 and the market immediately sells it at $554.')
console.log('')
console.log('  Loss on the first trade that clears the USDT side:')
for (const cap of [700, 7000, 70000]) {
  // the pool pays oracle price, receives BNB worth live price
  const usdtSide = cap / 2
  const loss = usdtSide * (err / 100)
  console.log(`    capital $${String(cap).padStart(6)} -> USDT side $${String(usdtSide).padStart(6)} -> loss $${loss.toFixed(2)}`)
}
console.log('')
console.log(`  On our actual ${CAP} that is ~$${((CAP / 2) * err / 100).toFixed(0)} - about 12% of the whole pool,`)
console.log('  gone in one transaction, repeatable until the USDT is empty.')
console.log('')

console.log('=== 2. why the "3-second keeper" does not save it ===')
console.log('')
console.log('The proposal says: run a keeper that pushes Pyth updates whenever BNB')
console.log('moves more than 0.02%, keeping MAX_PRICE_AGE = 3s.')
console.log('')
const blocksPerDay = 86400 / 0.45
const pushesPerDay = blocksPerDay // worst case: every block
const gasPerPush = 90000 // updatePriceFeeds with 1-2 feeds
const gasUsd = gasPerPush * 0.05e-9 * 553
console.log(`  BSC blocks/day          : ${blocksPerDay.toFixed(0)}`)
console.log(`  gas per updatePriceFeeds: ~${gasPerPush} gas = $${gasUsd.toFixed(5)}`)
console.log(`  cost if pushed EVERY block: $${(pushesPerDay * gasUsd).toFixed(2)}/day = $${(pushesPerDay * gasUsd * 365).toFixed(0)}/year`)
console.log('')
console.log('  Pushing every block costs more per year than the pool earns.')
console.log('  And pushing only on 0.02% moves is exactly what is not happening now.')
console.log('')
console.log('  The deeper point: whoever pays the keeper is competing with the arb.')
console.log('  If the keeper is cheap, the arb runs it and taxes you. If it is')
console.log('  expensive, nobody runs it - which is the state measured above.')
console.log('')

console.log('=== 3. the code bugs, concretely ===')
console.log('')
console.log('  a) expo is ignored. Pyth returns int64 scaled by 10^expo.')
console.log(`     Raw on BSC: 68707087261 with expo -8 -> $687.07.`)
console.log('     The snippet does uint256(uint64(p.price)) and then divides by')
console.log('     10_000 for bps. That treats 68707087261 as "the price", so every')
console.log('     bps calculation is off by 1e8. The spread would be meaningless.')
console.log('')
console.log('  b) the cast is unsafe. p.price is int64 and Pyth can report negative')
console.log('     (it did for oil in 2020). uint64(-1) = 2^64-1, then uint256 keeps')
console.log('     it. The "require(p.price > 0)" is checked on the int64, fine, but')
console.log('     the cast happens after in the snippet as written - order matters.')
console.log('')
console.log('  c) conf is used as a volatility signal, but conf is the ORACLE')
console.log('     AGGREGATOR disagreement, not market volatility. Measured: BNB conf')
console.log('     is 0.0915% of price. That makes dynamicSpreadBps = 1 + 0.0915*2*100')
console.log('     ... the units are already inconsistent: uncertaintyBps is in bps,')
console.log('     then multiplied by 2, then compared to a cap of 50 bps.')
console.log('     Measured uncertaintyBps for BNB = 9.15 bps, so spread = 19.3 bps,')
console.log('     not the 1-3 bps the design targets.')
console.log('')

// redo the conf math properly
const confPct = 0.0915
const uncertaintyBps = confPct * 100
console.log(`  Measured: conf = ${confPct}% of price = ${uncertaintyBps.toFixed(2)} bps`)
console.log(`  Snippet: dynamicSpreadBps = 1 + ${uncertaintyBps.toFixed(2)}*2 = ${(1 + uncertaintyBps * 2).toFixed(2)} bps`)
console.log(`  Design target was 1-3 bps. Actual is ${(1 + uncertaintyBps * 2).toFixed(1)} bps - already 6x wide.`)
console.log('')

console.log('=== 4. the depth problem, which no curve fixes ===')
console.log('')
const PANCAKE_LIQ = 1560335.87
const PANCAKE_DEPTH_1PCT = 2122824
const OUR_DEPTH_1PCT = 2223
console.log(`  Pancake WBNB/USDT 0.05%: liquidity ${PANCAKE_LIQ.toFixed(0)} (in sqrt units)`)
console.log(`    depth per 1% move : $${PANCAKE_DEPTH_1PCT.toLocaleString()}`)
console.log(`  our WBNB/USDT pool   : depth $${OUR_DEPTH_1PCT.toLocaleString()}`)
console.log(`    gap               : ${Math.round(PANCAKE_DEPTH_1PCT / OUR_DEPTH_1PCT).toLocaleString()}x`)
console.log('')
console.log('  The proposal says a 0.02% spread makes us "first in routing".')
console.log('  It does not. An aggregator splits by PRICE IMPACT, and at our depth')
console.log('  a $1,000 order already moves us 45x more than Pancake.')
console.log('')
for (const order of [100, 1000, 10000]) {
  const ourImpact = (order / OUR_DEPTH_1PCT) * 1
  const panImpact = (order / PANCAKE_DEPTH_1PCT) * 1
  console.log(
    `    order $${String(order).padStart(6)}: our impact ${ourImpact.toFixed(2).padStart(8)}% vs Pancake ${panImpact.toFixed(4)}%`,
  )
}
console.log('')
console.log('  A better curve cannot fix a 95,000x depth gap. It changes the shape')
console.log('  of the slippage, not its size.')
console.log('')

console.log('=== 5. our own pool already answered this empirically ===')
console.log('')
console.log('  Measured earlier on our live WBNB/USDT pool:')
console.log('    81 swaps over 16.6 hours')
console.log('    turnover $1,297.45')
console.log('    fees collected $0.6487')
console.log('    price moved -1.07%')
console.log('')
console.log('  $0.65 of fees in 16.6h. That is what "competing with Pancake on')
console.log('  BNB/USDT" actually produced, with a real pool, real users, real')
console.log('  aggregator routing. Not a modelling exercise.')
console.log('')

console.log('=== 6. what would have to be true for this design to work ===')
console.log('')
console.log('  1. a live, sub-second BNB/USD feed ON BSC. Measured: 20 days stale.')
console.log('     Chainlink BNB/USD IS fresh (33s) - that would be the right source,')
console.log('     not Pyth. But 33s is not sub-second, so the arb still wins the gap.')
console.log('  2. enough depth to be in aggregator routing. Measured: 95,000x short.')
console.log('  3. capital to survive the first mispricing. Measured: 12% of the pool')
console.log('     per transaction if the oracle is 24% off.')
console.log('')
console.log('  Chainlink is the viable oracle here, and it is 33s. So the honest')
console.log('  architecture is: Chainlink-anchored with a wide fallback spread, not')
console.log('  a Pyth sub-second design that has no keeper on this chain.')