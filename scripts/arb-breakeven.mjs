// Breakeven arithmetic for the arb vault, using the measured scanner output.
const GROSS_BPS = 4.09   // best gross spread observed over 932 blocks
const FEES_BPS = 6       // 0.01% + 0.05% tiers
const GAS_USD = 0.0072
const CAP = 630

const netBps = GROSS_BPS - FEES_BPS
const netUsd = (netBps / 10000) * CAP

console.log('=== measured best route ===')
console.log('')
console.log(`  gross spread across tiers : ${GROSS_BPS.toFixed(2)} bps`)
console.log(`  both fee tiers to pay     : ${FEES_BPS.toFixed(2)} bps`)
console.log(`  net                       : ${netBps.toFixed(2)} bps`)
console.log(`  on $${CAP} that is          : $${netUsd.toFixed(4)} per attempt`)
console.log(`  gas                       : $${GAS_USD.toFixed(4)}`)
console.log(`  net after gas             : $${(netUsd - GAS_USD).toFixed(4)}`)
console.log('')
console.log('  Every attempt loses money regardless of speed: the gross spread is')
console.log(`  ${Math.abs(netBps).toFixed(2)} bps too small to cover the fees.`)
console.log('')

console.log('=== gross spread needed to break even ===')
console.log('')
for (const cap of [630, 5000, 50000, 500000]) {
  const gasBps = (GAS_USD / cap) * 10000
  console.log(`  on $${String(cap).padStart(6)}: need > ${(FEES_BPS + gasBps).toFixed(2)} bps gross (fees ${FEES_BPS} + gas ${gasBps.toFixed(2)})`)
}
console.log('')
console.log('  The fee component (6 bps) does not shrink with size. Only gas does,')
console.log('  and gas is already negligible at $630.')
console.log('')

console.log('=== the structural point ===')
console.log('')
console.log('  A cross-tier round trip pays BOTH tiers. For it to be profitable the')
console.log('  two pools must disagree by MORE than their combined fee, i.e. more')
console.log('  than 6 bps on the 0.01/0.05 pair.')
console.log('')
console.log('  But that is exactly the condition every other arb bot is also')
console.log('  watching. They close the gap the moment it exceeds their cost. The')
console.log('  equilibrium is: gap sits just UNDER the combined fee. That is why the')
console.log('  measured gross was 4.09 bps against a 6 bps cost - the market is')
console.log('  arbitraged to precisely the point where the trade stops being viable.')
console.log('')
console.log('  This is not a speed problem. A faster bot sees the same 4 bps.')
console.log('')

console.log('=== what the vault CAN do ===')
console.log('')
console.log('  It is safe and it works. What it cannot do is manufacture a spread')
console.log('  that does not exist. Concretely it protects the principal absolutely:')
console.log('  a losing call reverts, so the worst case per attempt is the gas,')
console.log(`  which is $${GAS_USD.toFixed(4)}. On $630 that is 0.11 bps per attempt.`)
console.log('')
console.log('  So the risk is not loss of capital. It is paying gas forever for a')
console.log('  trade whose expected value is negative at these fee tiers.')