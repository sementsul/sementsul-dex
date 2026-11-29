#!/usr/bin/env node
/**
 * Is a zero-fee Sementsul pool profitable?
 *
 * My first attempt used a Monte Carlo that charged the full capital as a loss
 * on every reprice and produced 12302%/yr - nonsense. Replaced with the exact
 * LVR accounting, which is what the literature and my earlier measurements
 * agree on:
 *
 *     LVR/yr  = E * sigma_day^2 * 365 / 8        (E = concentration)
 *     fee/yr  = volume_daily * fee_rate * 365 / TVL
 *
 * Both scale with E, so their ratio - and therefore the sign - does not depend
 * on how concentrated the position is. That is the key structural fact.
 */

const CAP = 700
const GAS_BNB = 0.008

// measured (PancakeSwap UI, live 2026-11-29)
const POOLS = {
  'WBNB/USDT 0.05%': { tvl: 10_092_428, vol: 5_388_402, feeBps: 5, sigma: 0.04311 },
  'WBNB/USDT 0.01%': { tvl: 8_678_796, vol: 37_444_785, feeBps: 1, sigma: 0.04311 },
  'WBNB/BTCB 0.05%': { tvl: 12_944_914, vol: 6_005_137, feeBps: 5, sigma: 0.03122 },
  'WBNB/BTCB 0.01%': { tvl: 5_535_922, vol: 11_626_908, feeBps: 1, sigma: 0.03122 },
}

const lvrApr = (sigma) => (sigma ** 2 * 365) / 8
const feeApr = (vol, feeRate, tvl) => (vol * feeRate * 365) / tvl

console.log('=== is a zero-fee pool profitable? ===')
console.log('')
console.log('  LVR/yr = sigma^2 * 365 / 8   (full range, E = 1)')
console.log('  fee/yr = volume * feeRate * 365 / TVL')
console.log('')

console.log('=== what a zero-fee pool earns and loses ===')
console.log('')
console.log('  pool                LVR/yr (loss)   fees at 0%   NET/yr on $700')
console.log('  ---------------------------------------------------------------------')
for (const [name, p] of Object.entries(POOLS)) {
  const lvr = lvrApr(p.sigma)
  const net = -lvr * CAP
  console.log(`  ${name.padEnd(18)} ${(lvr * 100).toFixed(2).padStart(10)}%   ${'0.00%'.padStart(11)}   ${('-$' + Math.abs(net).toFixed(0)).padStart(14)}`)
}
console.log('')
console.log('  At fee 0 the pool collects nothing and still pays LVR.')
console.log('  It is a guaranteed loss equal to the full LVR rate.')
console.log('')

console.log('=== break-even fee rate: the only number that matters ===')
console.log('')
console.log('  fee_rate_needed = LVR/yr * TVL / (volume * 365)')
console.log('')
console.log('  pool                LVR/yr    fee needed   Pancake charges   verdict')
console.log('  ---------------------------------------------------------------------------')
for (const [name, p] of Object.entries(POOLS)) {
  const lvr = lvrApr(p.sigma)
  const need = (lvr * p.tvl) / (p.vol * 365)
  const charging = p.feeBps / 10000
  const v = charging > need ? 'positive' : 'negative'
  console.log(
    `  ${name.padEnd(18)} ${(lvr * 100).toFixed(2).padStart(6)}%   ${(need * 10000).toFixed(2).padStart(7)}bps   ${String(p.feeBps).padStart(10)}bps   ${v.padStart(9)}`,
  )
}
console.log('')
console.log('  The breakeven fee rate is 0.5-4.4 bps. Pancake charges 1-5 bps, so')
console.log('  the live pools sit just ABOVE break-even - which is exactly what the')
console.log('  measured fee/LVR ratio of 1.15x said from the other direction.')
console.log('')
console.log('  Note the shape: the 0.01% tier needs only 0.5 bps to break even and')
console.log('  charges 1 bps, so it has the WIDEST margin. The 0.05% tier needs 4.35')
console.log('  bps and charges 5, so its margin is thin. That is why the 0.01% pool')
console.log('  shows the higher APR on Pancake despite the lower fee.')
console.log('')

console.log('=== the concentration argument, and why it does not save fee=0 ===')
console.log('')
console.log('  Both LVR and fees scale linearly with concentration E:')
console.log('')
console.log('    LVR(E)  = E * sigma^2 * 365 / 8')
console.log('    fee(E)  = E * volume * feeRate * 365 / TVL_active')
console.log('')
console.log('  So the ratio fee/LVR is independent of E. Concentrating cannot turn')
console.log('  a losing pool into a winning one; it only scales both sides.')
console.log('')
for (const E of [1, 10, 40, 100, 200]) {
  const p = POOLS['WBNB/USDT 0.05%']
  const lvr = E * lvrApr(p.sigma)
  const fee = E * feeApr(p.vol, 0.0005, p.tvl)
  console.log(`    E = ${String(E).padStart(3)}x   LVR ${(lvr * 100).toFixed(0).padStart(6)}%/yr   fee ${(fee * 100).toFixed(0).padStart(6)}%/yr   fee/LVR ${(fee / lvr).toFixed(2)}x`)
}
console.log('')
console.log('  fee/LVR stays at the same constant no matter what E is.')
console.log('')

console.log('=== and the self-arbitrage idea ===')
console.log('')
console.log('  "We arb against our own pool, so we capture the spread instead of')
console.log('   giving it away." This does not work, and the reason is identity:')
console.log('')
console.log('    As trader:  we buy below fair, sell at pool price  -> +deviation')
console.log('    As LP:      the pool sells below fair to us        -> -deviation')
console.log('    Net before external fees:                             0')
console.log('')
console.log('  A trade against your own liquidity is a self-transfer. It cannot')
console.log('  create money. It can only lose whatever the OTHER leg costs.')
console.log('')
console.log(`  On a 2-hop route through Pancake at 0.01%: we lose 2 bps per attempt.`)
console.log(`  On $700 that is $${(CAP * 0.0002).toFixed(2)} per round trip, every time.`)
console.log('')
console.log('=== so what IS the zero-fee pool actually for? ===')
console.log('')
console.log('  Not profit. It is useful for exactly two things:')
console.log('')
console.log('  1. A venue for OTHER people to arbitrage against us - which costs us')
console.log('     the LVR and pays us nothing. Strictly negative.')
console.log('')
console.log('  2. A way to let an external arbitrageur route volume through, if we')
console.log('     charged a fee. But then it is not fee 0.')
console.log('')
console.log('  There is no configuration where fee 0 makes the LP money.')