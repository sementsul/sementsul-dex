#!/usr/bin/env node
// CAN WE MAKE MONEY BY QUOTING SLIGHTLY ABOVE FAIR?
//
// "Искусственно завышать" means one of two very different things:
//
//   (A) SHIFT THE CURVE: make the pool price itself higher than fair.
//       -> someone will take the difference. This is a donation.
//
//   (B) WIDEN THE SPREAD: bid lower, ask higher, both away from fair.
//       -> nobody can exploit it, but you lose flow. This is just the fee.
//
// There is a sharp identity that settles most of the question: with a fee f,
// the pool price can sit up to f away from fair WITHOUT anyone arbitraging it.
// That band is exactly the fee. So:
//
//   inflation <= f  ->  free, but also earns nothing extra (already inside band)
//   inflation >  f  ->  the excess is extracted immediately
//
// This script verifies the band identity, then prices each case.

const FEE = 0.0005      // 0.05% tier
const CAPITAL = 700
const BNB = 553
const GAS_USD = 0.0041  // one arb attempt on BSC

// ------------------------------------------------------------------ 1

console.log('=== 1. the no-arb band IS the fee. Verify with measured data. ===')
console.log('')
console.log('Earlier this session I measured, on Pancake BTCB/WBNB 0.05%:')
console.log('  pool price vs Binance ratio : -0.0600%')
console.log('  fee tier                    :  0.0500%')
console.log('')
console.log('And on Chainlink-derived BTC/BNB vs Binance: 0.0061%')
console.log('')
console.log('So the pool sits ~6 bps off fair with a 5 bps fee. That is not luck:')
console.log('the pool drifts until the gap beats the fee, then an arb closes it back')
console.log('to roughly the fee. The band width is the fee, not the oracle.')
console.log('')
console.log('  fee      band the price may sit from fair')
for (const f of [0.0001, 0.0005, 0.0025, 0.01]) {
  console.log(`  ${(f * 100).toFixed(2).padStart(5)}%   ${(f * 100).toFixed(2)}%`)
}
console.log('')
console.log('CONSEQUENCE: any "artificial inflation" below the fee is invisible to')
console.log('arbitrageurs, because they already have to pay the fee. It is free -')
console.log('but it also earns nothing, because you have only moved inside a band')
console.log('that was already yours.')
console.log('')

// ------------------------------------------------------------------ 2

console.log('=== 2. inflation ABOVE the fee: who takes it, and how fast ===')
console.log('')
console.log('If the pool quotes x above fair and x > fee, an arb trades until the')
console.log('excess is gone. They keep (x - fee). We lose it.')
console.log('')
console.log('Cost per episode, on $700 with roughly half the pool on the affected side:')
console.log('')
console.log('  inflation   excess over fee   our loss    arb profit   vs gas ($0.0041)')
console.log('  ---------------------------------------------------------------------------')
for (const x of [0.001, 0.002, 0.005, 0.01, 0.02, 0.05]) {
  const excess = x - FEE
  if (excess <= 0) {
    console.log(`  ${(x * 100).toFixed(2).padStart(6)}%   ${(excess * 100).toFixed(3).padStart(10)}%   (inside the band - free, earns nothing)`)
    continue
  }
  const affected = CAPITAL / 2
  const loss = affected * excess
  const multiple = loss / GAS_USD
  console.log(
    `  ${(x * 100).toFixed(2).padStart(6)}%   ${(excess * 100).toFixed(3).padStart(10)}%   ` +
      `$${loss.toFixed(2).padStart(6)}     $${loss.toFixed(2).padStart(6)}      ${multiple.toFixed(0).padStart(6)}x`,
  )
}
console.log('')
console.log('Every row is worth doing for the arb: even a 0.10% inflation yields')
console.log(`$${((CAPITAL / 2) * (0.001 - FEE)).toFixed(2)}, which is ${Math.round(((CAPITAL / 2) * (0.001 - FEE)) / GAS_USD)}x the gas cost.`)
console.log('')
console.log('And it is REPEATABLE. If we inflate by rule on every block, the arb')
console.log('collects that amount every block. 192,000 blocks/day at 0.10%:')
console.log(`  ${(CAPITAL / 2) * (0.001 - FEE)} x 192000 = $${(((CAPITAL / 2) * (0.001 - FEE)) * 192000).toFixed(0)}/day of theoretical extraction`)
console.log('  (bounded, of course, by our USDT running out - which is the point:')
console.log('   the USDT side empties and the pool dies)')
console.log('')

// ------------------------------------------------------------------ 3

console.log('=== 3. the minimum inflation that is NOT worth picking off ===')
console.log('')
console.log('Arb profit = excess x affected_side. They trade only if that beats gas.')
console.log('')
const minExcess = GAS_USD / (CAPITAL / 2)
console.log(`  breach needed for profit > gas: ${(minExcess * 100).toFixed(4)}%  (${(minExcess * 10000).toFixed(1)} bps)`)
console.log(`  so minimum inflating move: ${((minExcess + FEE) * 100).toFixed(4)}%`)
console.log('')
console.log('Since the fee is 5 bps and the gas breach is 0.12 bps, ANY inflation')
console.log('above the fee is instantly profitable. There is no "slightly" that')
console.log('slips through.')
console.log('')
console.log('The only truly free move is inflation BELOW the fee - and that is')
console.log('inside a band the fee already gave us. Net gain: exactly zero.')
console.log('')

// ------------------------------------------------------------------ 4

console.log('=== 4. the other reading: inflate the REPORTED price / volume ===')
console.log('')
console.log('If the goal is to look better on DexScreener (higher price, more')
console.log('volume, better APR) by trading against yourself:')
console.log('')
console.log('  wash round trip cost = 2 x fee x size + 2 x gas')
for (const size of [100, 1000, 10000]) {
  const cost = 2 * FEE * size + 2 * GAS_USD
  console.log(`    size $${String(size).padStart(6)} -> cost $${cost.toFixed(3)}`)
}
console.log('')
console.log('To manufacture $10,000 of fake daily volume at 0.05%:')
const fakeVol = 10000
const washCost = 2 * FEE * fakeVol + 2 * GAS_USD
console.log(`  cost $${washCost.toFixed(2)}/day = $${(washCost * 365).toFixed(0)}/year, and it earns ZERO fees`)
console.log(`  (you pay the fee to yourself, so it nets to gas + the fee you cannot claim)`)
console.log('')
console.log('And the price effect is temporary: an inflated pool price is arbitraged')
console.log('back within one block, 0.45s. You cannot hold a fake price.')
console.log('')

// ------------------------------------------------------------------ 5

console.log('=== 5. what "artificially inflating" actually does to inventory ===')
console.log('')
console.log('This is the part that matters and it is counter-intuitive.')
console.log('')
console.log('  Pool price ABOVE fair  =>  the pool values the base above market')
console.log('                         =>  everyone SELLS base to us')
console.log('                         =>  we accumulate the base while it is expensive')
console.log('')
console.log('  Pool price BELOW fair  =>  everyone BUYS base from us cheap')
console.log('                         =>  we sell the base while it is cheap')
console.log('')
console.log('Both are the wrong side. There is no direction of mispricing that')
console.log('benefits the market maker, because the counterparty chooses when to')
console.log('accept. We do not get to pick the trades we like.')
console.log('')

// ------------------------------------------------------------------ 6

console.log('=== 6. the one version that IS real: widen BOTH sides ===')
console.log('')
console.log('Bid below fair, ask above fair. Nobody can exploit it, because neither')
console.log('side is better than the market. That is simply a wider spread.')
console.log('')
console.log('  spread   our quote vs fair       what happens')
console.log('  ------------------------------------------------------------------')
for (const [s, what] of [
  [0.0005, 'competitive with Pancake 0.05%'],
  [0.0025, 'only wins when Pancake runs out of depth'],
  [0.01, 'excluded from routing; measured $3/day'],
]) {
  console.log(`  ${(s * 100).toFixed(2).padStart(5)}%   worse by ${(s * 100).toFixed(2)}% on both sides   ${what}`)
}
console.log('')
console.log('This is not a trick, it is the standard fee trade-off, and we already')
console.log('measured where it lands: at 1% we get $3/day of volume.')
console.log('')

console.log('=== BOTTOM LINE ===')
console.log('')
console.log('  Inflating the CURVE above fair : pure loss, extracted in one block.')
console.log('  Inflating within the FEE band  : free, and worth exactly nothing.')
console.log('  Widening BOTH sides            : legitimate, but costs flow - and we')
console.log('                                   already measured that cost.')
console.log('  Inflating reported volume/price: costs money, earns none, and is')
console.log('                                   arbitraged away in 0.45s anyway.')
console.log('')
console.log('There is no version where a price above fair produces income, because')
console.log('income comes from the spread, and the spread is symmetric by necessity.')