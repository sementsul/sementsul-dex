// What the measured 15-minute scan implies, with the capture rate as a variable.
//
// Measured over 1998 blocks (900.6 s):
//   2 windows above gas, BOTH exactly 1 block (~480 ms)
//   best net return 0.0224% on a 1 WBNB round trip
//   both were USDT/WBNB buy@0.05% sell@0.01%

const WINDOWS = 2
const BLOCKS = 1998
const WALL_S = 900.6
const BEST_NET = 0.000224 // 2.24 bps
const TRADE_USD = 552     // 1 WBNB
const CAP = 630
const GAS = 0.0072

const blocksPerDay = 86400 / (WALL_S / BLOCKS)
const windowsPerDay = (WINDOWS / BLOCKS) * blocksPerDay
const profitPerWin = TRADE_USD * BEST_NET

console.log('=== what the 15-minute scan measured ===')
console.log('')
console.log(`  blocks observed      : ${BLOCKS}`)
console.log(`  wall time            : ${WALL_S} s`)
console.log(`  block time           : ${(WALL_S / BLOCKS).toFixed(3)} s`)
console.log(`  windows above gas    : ${WINDOWS}`)
console.log(`  window width         : 1 block = ~${(WALL_S / BLOCKS * 1000).toFixed(0)} ms`)
console.log(`  best net return      : ${(BEST_NET * 100).toFixed(4)}%`)
console.log('')
console.log(`  blocks per day       : ${blocksPerDay.toFixed(0)}`)
console.log(`  windows per day      : ${windowsPerDay.toFixed(0)}`)
console.log(`  profit per captured win: $${profitPerWin.toFixed(3)} (on 1 WBNB)`)
console.log('')

console.log('=== the capture rate is the whole question ===')
console.log('')
console.log('  A 1-block window means: see it at block N, land in block N+1 (0.45 s),')
console.log('  or it is gone. Everyone else watching the same pools sees it too.')
console.log('')
console.log('  capture   wins/day   gross/day   gas/day   NET/day    NET/month')
console.log('  ---------------------------------------------------------------------')
for (const c of [0.005, 0.01, 0.02, 0.05, 0.10, 0.25, 0.50, 1.0]) {
  const wins = windowsPerDay * c
  const gross = wins * profitPerWin
  // every failed attempt that reaches chain costs gas; the vault reverts on
  // no-profit, but a revert still burns gas unless submitted to a private RPC
  const attempts = windowsPerDay
  const gas = Math.max(0, attempts - wins) * GAS
  const net = gross - gas
  const mark = net >= 0 ? '' : '  <-- LOSS'
  console.log(
    `  ${(c * 100).toFixed(1).padStart(5)}%   ${wins.toFixed(0).padStart(6)}   $${gross.toFixed(2).padStart(7)}   $${gas.toFixed(2).padStart(6)}   $${net.toFixed(2).padStart(7)}   $${(net * 30).toFixed(0).padStart(6)}${mark}`,
  )
}
console.log('')
console.log(`  gas per failed attempt: $${GAS}`)
console.log(`  break-even capture rate: ${((GAS / (profitPerWin + GAS)) * 100).toFixed(1)}%`)
console.log('')
console.log('  Below that capture rate the gas on failed attempts exceeds the profit')
console.log('  on the ones you win.')
console.log('')

console.log('=== the size problem ===')
console.log('')
console.log('  Profit per win is proportional to capital:')
for (const cap of [630, 5000, 50000]) {
  const p = cap * BEST_NET
  console.log(`    on $${String(cap).padStart(5)}: $${p.toFixed(3)} per win   (capture 10% -> $${(windowsPerDay * 0.1 * p).toFixed(2)}/day)`)
}
console.log('')
console.log('  Gas is fixed, so larger capital improves the ratio - but $630 is not')
console.log('  where the problem is. The problem is that the window is 1 block wide.')
console.log('')

console.log('=== what would actually decide it ===')
console.log('')
console.log('  Not measurable from here without competing:')
console.log('    - how many of these windows a public-RPC bot can win against')
console.log('      co-located bots with private order flow')
console.log('    - whether 48 Club / bloXroute private relay accepts our tx')
console.log('      (that removes the gas-on-revert cost entirely)')
console.log('')
console.log('  Measurable, and already measured: the window is 1 block. The vault')
console.log('  is safe. The arithmetic is thin.')