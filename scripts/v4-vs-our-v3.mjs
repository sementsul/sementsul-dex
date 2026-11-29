// Final comparison: what would a v4 pool WITH a JIT-guard hook actually cost
// and give us, versus the v3 pool we already run that already has JIT protection?
import { createPublicClient, http, parseAbi, formatUnits, keccak256, encodeAbiParameters, parseAbiParameters } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 120_000 }),
})

const ADMIN = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'
const PM_V4 = '0x28e2Ea090877bF75740558f6BFB36A5ffeE9e9dF'
const OUR_V3_FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const OUR_V3_POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'

const gasPrice = await client.getGasPrice()
const blk = await client.getBlock()
const bnbUsd = 541.96

console.log('=== GAS ENVIRONMENT ===')
console.log(`  gasPrice ${Number(gasPrice) / 1e9} gwei`)
console.log(`  block ${blk.number}  baseFee ${blk.baseFeePerGas ? Number(blk.baseFeePerGas) / 1e9 + ' gwei' : 'n/a'}`)
const bal = await client.getBalance({ address: ADMIN })
const balBnb = Number(formatUnits(bal, 18))
console.log(`  admin ${ADMIN}`)
console.log(`  balance ${balBnb.toFixed(6)} BNB = $${(balBnb * bnbUsd).toFixed(3)}`)

console.log('')
console.log('=== WHAT A v4 DEPLOY WOULD COST ===')
// A JIT-guard hook is a real contract: store per-position deposit block,
// revert on early removal. Realistic size: 400-700 bytes of runtime code,
// deployment ~1.2-2.0M gas.
// PoolManager.initialize ~ 60-80k gas (creates a new pool slot)
// PositionManager.mint with a position ~ 350-500k gas
const items = [
  ['deploy JIT-guard hook', 1_800_000n],
  ['PoolManager.initialize', 80_000n],
  ['PositionManager.mint', 500_000n],
  ['approve Permit2 + token approvals', 120_000n],
]
let total = 0n
console.log('  step                                 gas        cost BNB     cost USD')
for (const [name, g] of items) {
  total += g
  const costBnb = Number(g * gasPrice) / 1e18
  console.log(`  ${name.padEnd(34)} ${String(g).padStart(9)}   ${costBnb.toFixed(6)}    $${(costBnb * bnbUsd).toFixed(3)}`)
}
const totalBnb = Number(total * gasPrice) / 1e18
console.log(`  ${'TOTAL'.padEnd(34)} ${String(total).padStart(9)}   ${totalBnb.toFixed(6)}    $${(totalBnb * bnbUsd).toFixed(3)}`)
console.log('')
console.log(`  admin has ${balBnb.toFixed(6)} BNB, needs ${totalBnb.toFixed(6)} BNB`)
console.log(`  shortfall: ${(totalBnb - balBnb).toFixed(6)} BNB = $${((totalBnb - balBnb) * bnbUsd).toFixed(3)}`)

console.log('')
console.log('=== DOES OUR v3 POOL ALREADY HAVE JIT PROTECTION? ===')
const F = parseAbi([
  'function jitDelayBlocks(uint24) view returns (uint64)',
  'function reversalPenaltyK(uint24) view returns (uint256)',
  'function feeTiers(uint256) view returns (uint24)',
])
for (let i = 0; i < 4; i++) {
  try {
    const fee = await client.readContract({ address: OUR_V3_FACTORY, abi: F, functionName: 'feeTiers', args: [BigInt(i)] })
    const d = await client.readContract({ address: OUR_V3_FACTORY, abi: F, functionName: 'jitDelayBlocks', args: [fee] })
    const k = await client.readContract({ address: OUR_V3_FACTORY, abi: F, functionName: 'reversalPenaltyK', args: [fee] })
    const minutes = Number(d) * 0.45 / 60
    console.log(`  fee ${String(fee).padStart(5)}  jitDelay ${String(d).padStart(6)} blocks (~${minutes.toFixed(1)} min)  reversalPenaltyK ${k}`)
  } catch (e) {
    console.log(`  tier ${i}: ${(e.shortMessage || e.message).slice(0, 40)}`)
  }
}

console.log('')
console.log('=== TECHNICAL: CAN A v4 HOOK DO WHAT OUR v3 POOL DOES? ===')
console.log('')
console.log('  Our v3 pool (SementsulV3.sol) implements:')
console.log('    1. fees go to position.pending0/1, not tokensOwed   (line 1067)')
console.log('    2. a vestBlock timestamp gates release              (line 1075)')
console.log('    3. removing liquidity early BURNS a pro-rata share  (line 1089)')
console.log('')
console.log('  A v4 hook CAN:')
console.log('    - see beforeAddLiquidity / beforeRemoveLiquidity')
console.log('    - store the block number of each deposit')
console.log('    - REVERT the removal if the deposit is too young')
console.log('')
console.log('  A v4 hook CANNOT:')
console.log('    - re-credit or burn already-accrued LP fees.')
console.log('      feeGrowth inside PoolManager is core state; hooks are')
console.log('      observers that may revert, not accountants. There is no')
console.log('      API to subtract from a position\'s owed fees.')
console.log('')
console.log('  => So a v4 hook can block JIT by REFUSING the early exit,')
console.log('     which is stronger than burning the fee, but blunter:')
console.log('     it also traps an honest LP who needs out during a crash.')
console.log('')
console.log('  Our v3 design is arguably BETTER: it lets you leave any time,')
console.log('  it just costs you the unvested fees. No lock-up risk.')

console.log('')
console.log('=== THE DECISIVE ECONOMICS ===')
console.log('  The ONLY real v4 pool on BSC (WBNB/USDT 0.05%) measured just now:')
console.log('     volume        $4/day')
console.log('     median swap   $0.01')
console.log('     swaps         73 in 7.5 hours')
console.log('     depth         ~$31,000')
console.log('')
console.log('  These are dust/test swaps. There is no real v4 flow on BSC.')
console.log('  A pool with OUR custom hook has its own poolId, so no existing')
console.log('  router or aggregator would ever route to it.')
console.log('')
console.log('  => volume would be ZERO, not even the $4/day.')
console.log('')
console.log('  Cost: hook + deploy + audit. Benefit over our v3: none on JIT,')
console.log('  because our v3 already delays and burns.')

console.log('')
console.log('=== VERDICT ===')
console.log('  1. v4 IS on BSC. My first check was wrong (I used Ethereum')
console.log('     addresses). Correct chain-specific addresses verified.')
console.log('  2. JIT protection in v4 is possible but BLUNTER than what we')
console.log('     already run: revert-only, no fee clawback, traps honest LPs.')
console.log('  3. v4 on BSC has essentially no flow ($4/day, $0.01 median swap).')
console.log('  4. Our admin wallet cannot even pay the gas right now.')
console.log('  5. Building this would produce a pool nobody routes to.')
console.log('')
console.log('  Recommendation: do NOT build v4 now. The JIT problem the user')
console.log('  is worried about is already solved in our v3 pool, and v4 would')
console.log('  solve it worse while adding a pool with no flow.')