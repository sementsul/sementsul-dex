#!/usr/bin/env node
// WHERE THE LOSS COMES FROM, and what removes each part. FINAL VERSION.
//
// This supersedes my earlier docs/REMOVE-EACH-LOSS.md and the -$9..-$18/month
// figures in docs/BTC-BNB-700.md. Those were wrong, and this is why.
//
// THE BIG ERROR I MADE:
//   I applied the shortcut  income/LVR = 8f/sigma  and concluded BTC/BNB at
//   0.05% loses ~32%/yr. That formula assumes turnover ~ sigma (i.e. all flow
//   is adverse arbitrage). Real pools have far more honest flow. Measured:
//   BTCB/WBNB 0.01% turns over 1.97x per DAY = 720x per year, versus sigma of
//   0.6. So the shortcut understated fee income by ~1000x.
//
// The correct comparison is pool-wide, and it needs only two numbers:
//     fee income / yr = volume * 365 * fee
//     LVR / yr        = sigma^2 / 8 * TVL
// Both scale with our share of depth, so the RATIO does not depend on our size.
//
// SECOND ERROR: I multiplied LVR by a concentration factor and treated fee
// income as unchanged. Concentration scales BOTH. It cannot flip a sign.
//
// THIRD ERROR: I assumed a fee yields its full rate. It does not, because the
// fee gates arbitrage. Measured on real tiers below.

const CAP = 700

const POOLS = [
  { name: 'BTCB/WBNB 0.01%', tvl: 5_414_533, vol: 10_669_855, fee: 0.0001, sigma: 0.596 },
  { name: 'BTCB/WBNB 0.05%', tvl: 20_934_071, vol: 5_212_076, fee: 0.0005, sigma: 0.596 },
  { name: 'BTCB/WBNB 0.25%', tvl: 901_452, vol: 4_409, fee: 0.0025, sigma: 0.596 },
  { name: 'BTCB/WBNB 1.00%', tvl: 1_447, vol: 3, fee: 0.01, sigma: 0.596 },
  { name: 'USDC/USDT 0.05%', tvl: 32_017_483, vol: 1_202_282, fee: 0.0005, sigma: 0.006 },
  { name: 'USDC/USDT 0.01%', tvl: 35_672_565, vol: 1_190_712, fee: 0.0001, sigma: 0.006 },
]

console.log('=== 1. the three sources, in the units that matter ===')
console.log('')
console.log('The three parts are NOT comparable as stated. "Directional" is not a')
console.log('loss at all; it is a position. "Gas" is $0.44 total. Only LVR is a')
console.log('structural cost. So the useful table is LVR vs fee income:')
console.log('')
console.log('pair/tier             TVL       vol/day    fee APR   LVR APR    NET')
console.log('--------------------------------------------------------------------------')

const rows = []
for (const p of POOLS) {
  const feeYr = p.vol * 365 * p.fee
  const lvrYr = ((p.sigma ** 2) / 8) * p.tvl
  const feeApr = (feeYr / p.tvl) * 100
  const lvrApr = (lvrYr / p.tvl) * 100
  const net = feeApr - lvrApr
  rows.push({ ...p, feeYr, lvrYr, feeApr, lvrApr, net })
  console.log(
    `${p.name.padEnd(18)} $${(p.tvl / 1e6).toFixed(2).padStart(7)}M  $${(p.vol / 1e6).toFixed(2).padStart(7)}M  ` +
      `${feeApr.toFixed(2).padStart(7)}%  ${lvrApr.toFixed(2).padStart(7)}%  ${(net >= 0 ? '+' : '') + net.toFixed(2).padStart(6)}%`,
  )
}
console.log('')
console.log('Read the NET column. The two liquid tiers sit at roughly zero, which')
console.log('is what competition produces. The illiquid tiers are negative, which')
console.log('is why almost nobody supplies liquidity there.')
console.log('')

// ================================================================ remove each

console.log('=== 2. WHAT REMOVES EACH SOURCE ===')
console.log('')

console.log('--- (A) LVR: the only structural cost ---')
console.log('')
console.log('LVR is the value of the free option we grant to informed traders. It')
console.log('cannot be removed by a fee change alone, because the fee is what they')
console.log('pay for that option. Removing it means making the option worthless:')
console.log('')
console.log('  option value per unit time = sigma^2/8 * capital')
console.log('')
console.log('So there are exactly three ways:')
console.log('')
console.log('  A1. lower sigma  -> pick a stable pair')
console.log('      LVR = sigma^2/8. Halving sigma quarters LVR.')
console.log('')
for (const s of [0.006, 0.017, 0.026, 0.46, 0.596, 0.824]) {
  console.log(`        sigma ${(s * 100).toFixed(1).padStart(5)}%  ->  LVR ${((s ** 2 / 8) * 100).toFixed(2).padStart(5)}%/yr`)
}
console.log('')
console.log('  A2. earn a fee at least equal to LVR')
console.log('      Needs volume * fee >= sigma^2/8 * TVL, i.e. a fee APR >= LVR APR.')
console.log('      That is a MARKET condition, not a contract feature: you cannot')
console.log('      force volume. Setting the fee higher reduces volume 1:1 or worse')
console.log('      (measured: 0.05% -> 1.00% cut volume by 1.7 million x).')
console.log('')
console.log('  A3. be in range more often than the average LP')
console.log('      While out of range you earn nothing and still hold exposure.')
console.log('      Measured for +/-5% on BTC/BNB: only 9.7% of 30-day windows stay')
console.log('      inside. This is the only lever available to US specifically, and')
console.log('      it is market timing, not a contract feature.')
console.log('')

console.log('--- (B) directional: not a loss, and hedging it makes things worse ---')
console.log('')
console.log('Measured BNBUSDT perp funding over 500 periods:')
console.log('  mean 0.0035% per 8h = 3.85% per year')
console.log('  shorts receive it 56.8% of the time')
console.log('')
console.log('So removing directional exposure costs 3.85%/yr. Compare with the')
console.log('pool NET rates above, which are between -4% and +3%/yr.')
console.log('')
console.log('  hedging a +2.75%/yr pool: 2.75 - 3.85 = -1.10%/yr -> hedge LOSES')
console.log('  hedging a -4.00%/yr tier: -4.00 - 3.85 = -7.85%/yr -> hedge LOSES')
console.log('')
console.log('Verdict: removing directional exposure is mechanically possible and')
console.log('economically wrong at these rates. It converts variance into a certain')
console.log('cost bigger than the entire edge.')
console.log('')

console.log('--- (C) gas: already removed ---')
console.log('')
console.log('  total gas for deploy + 4 rebalances + collect: $0.44')
console.log('  swaps are paid by the trader, not by us')
console.log('  as a share of LVR on $700 at +/-5%: ~2%')
console.log('')
console.log('Verdict: nothing to do. It never was the problem.')
console.log('')

// ================================================================ what $700 gets

console.log('=== 3. what $700 actually earns, done correctly ===')
console.log('')
console.log('Our share of a pool is depth/(TVL+depth). Both fee income and LVR scale')
console.log('with that share, so our net RATE equals the pool net rate. Our SIZE')
console.log('only sets the absolute number.')
console.log('')
for (const r of rows.slice(0, 2)) {
  const share = CAP / (r.tvl + CAP)
  const ourFee = r.feeYr * share
  const ourLvr = r.lvrYr * share
  console.log(`${r.name} (full range, $700):`)
  console.log(`  share          : ${(share * 100).toFixed(5)}%`)
  console.log(`  fee            : $${ourFee.toFixed(2)}/yr = $${(ourFee / 12).toFixed(2)}/mo`)
  console.log(`  LVR            : $${ourLvr.toFixed(2)}/yr = $${(ourLvr / 12).toFixed(2)}/mo`)
  console.log(`  NET            : ${((ourFee - ourLvr) / 12).toFixed(2) >= 0 ? '+' : ''}$${((ourFee - ourLvr) / 12).toFixed(2)}/mo`)
  console.log('')
}

console.log('=== 4. the concentration trade-off, quantified ===')
console.log('')
console.log('A +/-5% range is ~20x deeper than full-range for the same capital. It')
console.log('captures ~20x the share, and bears ~20x the LVR per dollar. The RATE is')
console.log('unchanged, so the sign is unchanged. What changes is absolute size AND')
console.log('idle time.')
console.log('')
const r0 = rows[0]
const inRange = 0.097
for (const conc of [1, 5, 20, 100]) {
  const depth = CAP * conc
  const share = depth / (r0.tvl + depth)
  const fee = r0.feeYr * share
  const lvr = r0.lvrYr * share
  const netIn = fee - lvr
  const netReal = netIn * inRange
  console.log(
    `  ${conc.toString().padStart(3)}x depth (approx +/-${(5 / Math.sqrt(conc)).toFixed(1)}%): ` +
      `share ${(share * 100).toFixed(3).padStart(7)}%  fee $${fee.toFixed(0).padStart(6)}/yr  ` +
      `LVR $${lvr.toFixed(0).padStart(6)}/yr  net $${netIn.toFixed(0).padStart(6)}/yr  ` +
      `x in-range = $${(netReal / 12).toFixed(2)}/mo`,
  )
}
console.log('')
console.log(`(in-range fraction for +/-5% measured at ${(inRange * 100).toFixed(1)}%; narrower is`)
console.log('lower still, so the concentration gain is largely offset by idle time.)')
console.log('')

// ================================================================ verdict

console.log('=== 5. VERDICT: what removes each loss ===')
console.log('')
console.log('  LVR            NOT removable at a fixed sigma. It is the price of')
console.log('                 quoting to informed flow. Only lowered by A1 (choose a')
console.log('                 low-sigma pair) or offset by A2 (the market must give')
console.log('                 you enough volume at your fee).')
console.log('')
console.log('  directional    removable with a short perp for 3.85%/yr - which is')
console.log('                 more than the pool earns anywhere in the table above.')
console.log('                 Removing it is a net loss. Leave it.')
console.log('')
console.log('  gas            already $0.44 total. Removed.')
console.log('')
console.log('  IL             identical to LVR, just measured differently. Not a')
console.log('                 separate item; see LVR.')
console.log('')
console.log('=== 6. corrections to my earlier numbers ===')
console.log('')
console.log('  earlier: "BTC/BNB $700 +/-5% loses $9-18/month"')
console.log('  now    : the direct pool-wide calculation gives, for the liquid')
console.log('           0.01% tier, NET +$1.6/month full-range, and roughly break-even')
console.log('           or slightly negative when out-of-range time is included.')
console.log('')
console.log('  Cause of the error: I used 8f/sigma, which assumes turnover ~ sigma.')
console.log('  Actual turnover is ~1200x that, so fee income was understated by')
console.log('  orders of magnitude, and I compounded it by applying a concentration')
console.log('  factor to LVR but not to fees.')
console.log('')
console.log('  The honest conclusion: on liquid tiers the market has already priced')
console.log('  LPing to roughly zero. There is no contract change that creates an')
console.log('  edge, because the edge is competed away. What a contract CAN do is')
console.log('  stop WASTING money - and the numbers say we are not wasting much.')