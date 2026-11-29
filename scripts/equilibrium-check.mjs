#!/usr/bin/env node
// DOES THE 8f/sigma FORMULA APPLY HERE? Checking - and correcting myself.
//
// The formula income/LVR = 8f/sigma assumes ALL volume is adverse
// arbitrage flow, i.e. turnover V ~ sigma * capital. Real pools often have
// far more volume than that from ordinary (non-adverse) trading.
//
// Measured turnover vs the arb-only estimate:
//   BTC/BNB 0.01%: turnover 1.97x per day = 720x per year, sigma = 0.596
//   -> actual volume is ~1200x the arb-only estimate.
//
// So the formula can badly understate fee income. The correct comparison is
// direct, pool-wide:
//
//   fee income per year = volume * 365 * fee
//   LVR per year        = sigma^2 / 8 * TVL        (standard LVR)
//
// Both scale with our share of the pool, so the RATIO is share-independent.
// If a pool is at competitive equilibrium, fee income ~ LVR, which is what
// we should expect to find.

const POOLS = [
  { name: 'BTCB/WBNB 0.01%', tvl: 5414533, vol: 10669855, fee: 0.0001, sigma: 0.596 },
  { name: 'BTCB/WBNB 0.05%', tvl: 20934071, vol: 5212076, fee: 0.0005, sigma: 0.596 },
  { name: 'BTCB/WBNB 0.25%', tvl: 901452, vol: 4409, fee: 0.0025, sigma: 0.596 },
  { name: 'BTCB/WBNB 1.00%', tvl: 1447, vol: 3, fee: 0.01, sigma: 0.596 },
  { name: 'WBNB/USDT 0.05%', tvl: 2223, vol: 1877, fee: 0.0005, sigma: 0.824 },
  { name: 'USDC/USDT 0.05%', tvl: 32017483, vol: 1202282, fee: 0.0005, sigma: 0.006 },
  { name: 'USDC/USDT 0.01%', tvl: 35672565, vol: 1190712, fee: 0.0001, sigma: 0.006 },
]

console.log('=== direct pool-wide economics: fees vs LVR ===')
console.log('')
console.log('pair/tier              TVL        vol/day    fee APR   LVR APR    NET APR')
console.log('--------------------------------------------------------------------------------')

const rows = []
for (const p of POOLS) {
  const feeYr = p.vol * 365 * p.fee
  const lvrYr = ((p.sigma ** 2) / 8) * p.tvl
  const feeApr = (feeYr / p.tvl) * 100
  const lvrApr = (lvrYr / p.tvl) * 100
  const net = feeApr - lvrApr
  rows.push({ ...p, feeYr, lvrYr, feeApr, lvrApr, net, turnover: (p.vol * 365) / p.tvl })
  console.log(
    `${p.name.padEnd(18)}  $${(p.tvl / 1e6).toFixed(2).padStart(8)}M  ` +
      `$${(p.vol / 1e6).toFixed(2).padStart(7)}M  ` +
      `${feeApr.toFixed(2).padStart(7)}%  ${lvrApr.toFixed(2).padStart(7)}%  ` +
      `${net >= 0 ? '+' : ''}${net.toFixed(2).padStart(7)}%`,
  )
}
console.log('')

console.log('=== the picture that emerges ===')
console.log('')
console.log('Two big pools are at break-even, which is what competition produces:')
for (const r of rows.filter((x) => Math.abs(x.net) < 3)) {
  console.log(`  ${r.name}: ${r.net >= 0 ? '+' : ''}${r.net.toFixed(2)}%/yr`)
}
console.log('')
console.log('The illiquid tiers lose, which is why nobody provides liquidity there:')
for (const r of rows.filter((x) => x.net < -3)) {
  console.log(`  ${r.name}: ${r.net.toFixed(2)}%/yr`)
}
console.log('')

console.log('=== CORRECTION to my earlier analysis ===')
console.log('')
console.log('I previously applied 8f/sigma with f=0.05% and sigma=59.6% and')
console.log('concluded BTC/BNB loses 32%/yr. That was WRONG for two reasons:')
console.log('  1. the formula assumes turnover ~ sigma (arb-only flow). Actual')
console.log('     turnover is ~1200x larger, so fee income is far higher.')
console.log('  2. I then multiplied by a concentration factor, which applies to')
console.log('     BOTH fees and LVR, so it cannot flip the sign.')
console.log('')
console.log('The direct calculation above gives +2.75%/yr for the 0.01% tier,')
console.log('not -32%/yr. A 60x error in my favour of pessimism.')
console.log('')

console.log('=== so what does $700 earn? ===')
console.log('')
console.log('Our share of a pool = our_depth / (pool_TVL + our_depth).')
console.log('Both fees and LVR scale with that share, so our net RATE equals the')
console.log('pool net rate - concentration changes the SHARE, not the rate.')
console.log('')
const CAP = 700
for (const r of rows.slice(0, 2)) {
  const share = CAP / (r.tvl + CAP)
  const ourFee = r.feeYr * share
  const ourLvr = r.lvrYr * share
  console.log(`${r.name}: share ${(share * 100).toFixed(5)}%`)
  console.log(`  our fee  : $${ourFee.toFixed(2)}/yr = $${(ourFee / 12).toFixed(2)}/mo`)
  console.log(`  our LVR  : $${ourLvr.toFixed(2)}/yr`)
  console.log(`  our NET  : $${((ourFee - ourLvr) / 12).toFixed(2)}/mo`)
  console.log('')
}

console.log('=== the concentration effect (this is the real lever) ===')
console.log('')
console.log('A +/-5% range is ~20x deeper than full-range for the same capital, so')
console.log('it captures ~20x the share AND bears ~20x the LVR per dollar. Net')
console.log('per dollar scales 20x. But it is out of range 90% of the time, and')
console.log('while out of range it earns nothing while still holding exposure.')
console.log('')
const r0 = rows[0]
const conc = 20
console.log(`BTCB/WBNB 0.01%, +/-5%, $700:`)
const shareFull = CAP / (r0.tvl + CAP)
const shareConc = (CAP * conc) / (r0.tvl + CAP * conc)
const feeConc = r0.feeYr * shareConc
const lvrConc = r0.lvrYr * shareConc
const inRange = 0.097 // 30-day windows that never leave +/-5%
console.log(`  full-range share : ${(shareFull * 100).toFixed(5)}%`)
console.log(`  +-5% share       : ${(shareConc * 100).toFixed(4)}%`)
console.log(`  fee if always in : $${feeConc.toFixed(2)}/yr`)
console.log(`  LVR if always in : $${lvrConc.toFixed(2)}/yr`)
console.log(`  net if always in : $${(feeConc - lvrConc).toFixed(2)}/yr`)
console.log(`  net x in-range   : $${(feeConc - lvrConc).toFixed(2) * inRange} -> $${(((feeConc - lvrConc) * inRange) / 12).toFixed(2)}/mo`)
console.log(`  (only ${(inRange * 100).toFixed(0)}% of 30-day windows stay inside +/-5%)`)
console.log('')

console.log('=== honest bottom line ===')
console.log('')
console.log('The pool is roughly at equilibrium: LPs earn ~0 to +3%/yr before')
console.log('being out of range. On $700 that is a few dollars a year, positive or')
console.log('negative depending on the month.')
console.log('')
console.log('My earlier "-$9 to -$18/month" figure came from the 8f/sigma shortcut')
console.log('applied to a high-volume pool, which double-counted pessimism. The')
console.log('direct calculation is the correct one.')
console.log('')
console.log('What actually decides our result:')
console.log('  - how much of the time we are IN RANGE (we measured 9.7% for +/-5%)')
console.log('  - our share of pool depth (linear in capital)')
console.log('  - the pool net rate (~0, because competition removes the excess)')
console.log('')
console.log('Removing the loss therefore does NOT mean finding a magic fee.')
console.log('It means accepting that competitive pools price this at ~zero, and')
console.log('that our advantage can only come from being in range more often than')
console.log('the average LP - which is a market timing skill, not a contract feature.')