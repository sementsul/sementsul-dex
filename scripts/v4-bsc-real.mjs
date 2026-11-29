// CORRECTION: Uniswap v4 IS on BNB Chain, at chain-specific addresses.
// My earlier probe used the canonical Ethereum addresses and wrongly
// concluded v4 was absent. Verify the real BSC addresses from
// developers.uniswap.org/deployments.json (generated 2026-11-09).
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const BSC_V4 = {
  PoolManager: '0x28e2Ea090877bF75740558f6BFB36A5ffeE9e9dF',
  PositionManager: '0x7A4a5c919aE2541AeD11041A1AEeE68f1287f95b',
  ReservesLens: '0x0000001b173C3bbF3984D417d8614E3eed34865B',
}
// StateView / Quoter for BSC were not in the truncated output; probe later.

console.log('=== VERIFYING REAL BSC v4 ADDRESSES ===')
console.log('')
for (const [name, addr] of Object.entries(BSC_V4)) {
  const code = await client.getCode({ address: addr })
  const has = code && code !== '0x'
  console.log(`  ${name.padEnd(16)} ${addr}  ${has ? `CODE ${(code.length - 2) / 2} bytes` : 'NO CODE'}`)
}

console.log('')
console.log('=== PoolManager STATE ===')
const PM = BSC_V4.PoolManager
const PM_ABI = parseAbi([
  'function owner() view returns (address)',
  'function protocolFeeController() view returns (address)',
  'function protocolFees() view returns (uint24,uint24)',
  'function MIN_PROTOCOL_FEE_DENOMINATOR() view returns (uint256)',
])
for (const fn of ['owner', 'protocolFeeController', 'protocolFees', 'MIN_PROTOCOL_FEE_DENOMINATOR']) {
  try {
    const r = await client.readContract({ address: PM, abi: PM_ABI, functionName: fn })
    console.log(`  ${fn.padEnd(30)} ${JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? v.toString() : v))}`)
  } catch (e) {
    console.log(`  ${fn.padEnd(30)} revert: ${(e.shortMessage || e.message).slice(0, 50)}`)
  }
}

console.log('')
console.log('=== WHAT A v4 HOOK CAN DO THAT v3 CANNOT ===')
console.log('  v4 hooks are contracts that run on EVERY pool action:')
console.log('    beforeInitialize / afterInitialize')
console.log('    beforeAddLiquidity / afterAddLiquidity')
console.log('    beforeRemoveLiquidity / afterRemoveLiquidity')
console.log('    beforeSwap / afterSwap')
console.log('    beforeDonate / afterDonate')
console.log('')
console.log('  This is exactly the surface needed to stop JIT properly:')
console.log('    - beforeAddLiquidity: record block.number for this LP')
console.log('    - afterSwap: credit fees only to LPs whose deposit has')
console.log('      aged past N blocks')
console.log('    - beforeRemoveLiquidity: revert or burn fees if too young')
console.log('')
console.log('  In v3 (our current contract) we do this inside the pool via')
console.log('  pending/vestBlock bookkeeping. In v4 it becomes a hook.')

console.log('')
console.log('=== COST REALITY ===')
console.log('  Deploying a hook is cheap. But a v4 pool is keyed by')
console.log('  (currency0, currency1, fee, tickSpacing, hooks). Our own')
console.log('  hook means our own pool id, and routers must be told about it.')
console.log('  Dynamic fee pools in v4 use fee=0x800000 and a hook that')
console.log('  returns the fee in beforeSwap -- that is the closest thing')
console.log('  to "fee that adapts", but it does NOT stop JIT by itself.')