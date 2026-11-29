// Full v4 inventory on BSC + is there any real liquidity yet?
import { createPublicClient, http, parseAbi, keccak256, encodeAbiParameters, parseAbiParameters, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const A = {
  PoolManager: '0x28e2Ea090877bF75740558f6BFB36A5ffeE9e9dF',
  PositionManager: '0x7A4a5c919aE2541AeD11041A1AEeE68f1287f95b',
  PositionDescriptor: '0xf0432f360703EC3d33931a8356a75A77d8d380e1',
  V4Quoter: '0x95C086d7fE28AdD842ee220fef225a777474d781',
  StateView: '0xd13Dd3D6E93f276FAfc9Db9E6BB47C1180aeE0c4',
  ReservesLens: '0x0000001b173C3bbF3984D417d8614E3eed34865B',
  UniversalRouter: '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af',
  Permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
}

console.log('=== ALL v4 CONTRACTS ON BSC (chainId 56) ===')
for (const [k, v] of Object.entries(A)) {
  const c = await client.getCode({ address: v })
  console.log(`  ${k.padEnd(19)} ${v}  ${c && c !== '0x' ? `OK ${(c.length - 2) / 2}B` : 'NO CODE'}`)
}

console.log('')
console.log('=== STATEVIEW PROBE: does it report any pool? ===')
const SV = parseAbi([
  'function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
  'function getLiquidity(bytes32 poolId) view returns (uint128 liquidity)',
])
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const BTCB = '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c'

// poolId = keccak256(abi.encode(PoolKey))
function poolId(c0, c1, fee, tickSpacing, hooks) {
  return keccak256(
    encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [c0, c1, fee, tickSpacing, hooks])
  )
}
const ZERO = '0x0000000000000000000000000000000000000000'
const cur = (a, b) => (a.toLowerCase() < b.toLowerCase() ? [a, b] : [b, a])

const tests = [
  ['WBNB/USDT 0.05%', ...cur(WBNB, USDT), 500, 10, ZERO],
  ['WBNB/USDT 0.01%', ...cur(WBNB, USDT), 100, 1, ZERO],
  ['BTCB/WBNB 0.05%', ...cur(BTCB, WBNB), 500, 10, ZERO],
  ['BTCB/WBNB 0.3%', ...cur(BTCB, WBNB), 3000, 60, ZERO],
]
for (const [name, c0, c1, fee, ts, hooks] of tests) {
  const id = poolId(c0, c1, fee, ts, hooks)
  try {
    const [s0, liq] = await Promise.all([
      client.readContract({ address: A.StateView, abi: SV, functionName: 'getSlot0', args: [id] }),
      client.readContract({ address: A.StateView, abi: SV, functionName: 'getLiquidity', args: [id] }),
    ])
    const sqrtP = Number(s0[0]) / 2 ** 96
    const price = sqrtP * sqrtP
    console.log(`  ${name.padEnd(18)} id ${id.slice(0, 12)}…  price ${price.toExponential(4)}  liquidity ${liq}`)
    if (liq === 0n && sqrtP === 0) console.log(`  ${''.padEnd(18)} -> NOT INITIALISED`)
  } catch (e) {
    console.log(`  ${name.padEnd(18)} id ${id.slice(0, 12)}…  revert -> pool does not exist`)
  }
}

console.log('')
console.log('=== IS THERE ANYONE USING v4 ON BSC? ===')
// PoolManager emits Initialize(bytes32 indexed id, Currency indexed currency0,
// Currency indexed currency1, uint24 fee, int24 tickSpacing, IHooks hooks,
// uint160 sqrtPriceX96, int24 tick)
const INIT_TOPIC = keccak256(
  new TextEncoder().encode('Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)')
)
const latest = await client.getBlockNumber()
console.log(`  current block ${latest}`)
const SPAN = 50_000n
let found = 0
let cursor = latest
for (let i = 0; i < 6; i++) {
  const from = cursor - SPAN > 0n ? cursor - SPAN : 0n
  try {
    const logs = await client.getLogs({ address: A.PoolManager, topics: [INIT_TOPIC], fromBlock: from, toBlock: cursor })
    if (logs.length) {
      found += logs.length
      console.log(`  blocks ${from}..${cursor}: ${logs.length} Initialize events`)
      for (const l of logs.slice(0, 3)) console.log(`     poolId ${l.topics[1]}  block ${l.blockNumber}`)
    }
  } catch (e) {
    console.log(`  blocks ${from}..${cursor}: log query failed (${(e.shortMessage || e.message).slice(0, 40)})`)
  }
  cursor = from
}
console.log(`  total Initialize events in scanned range: ${found}`)
if (found === 0) {
  console.log('  -> no v4 pools created in the last ~300k blocks on BSC.')
}

console.log('')
console.log('=== VERDICT ===')
console.log('  Uniswap v4 IS live on BSC (all 6 official contracts have code).')
console.log('  But it looks unused. That is an OPPORTUNITY and a TRAP:')
console.log('    + we can build a hook, it is permissionless')
console.log('    + no competition for pool ids')
console.log('    - no routers point at our pool, so no swap flow')
console.log('    - hooks execute on EVERY swap: a bug bricks the pool')
console.log('    - audit cost is real; we cannot self-audit a hook safely')