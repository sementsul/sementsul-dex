// Correct measurement: the RPC ignores the topic[1] filter, so we must
// filter client-side. Decode the 32 real swaps properly to get volume.
import { createPublicClient, http, parseAbi, keccak256, encodeAbiParameters, parseAbiParameters, decodeEventLog, formatUnits, toHex } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 120_000 }),
})

const PM = '0x28e2Ea090877bF75740558f6BFB36A5ffeE9e9dF'
const SV = '0xd13Dd3D6E93f276FAfc9Db9E6BB47C1180aeE0c4'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const ZERO = '0x0000000000000000000000000000000000000000'

const id = keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [USDT, WBNB, 500, 10, ZERO]))

const SVABI = parseAbi(['function getSlot0(bytes32) view returns (uint160,int24,uint24,uint24)', 'function getLiquidity(bytes32) view returns (uint128)'])
const [s0, liq] = await Promise.all([
  client.readContract({ address: SV, abi: SVABI, functionName: 'getSlot0', args: [id] }),
  client.readContract({ address: SV, abi: SVABI, functionName: 'getLiquidity', args: [id] }),
])
const sqrtP = Number(s0[0]) / 2 ** 96
const usdtPerWbnb = 1 / (sqrtP * sqrtP)

// Correct ABI with indexed marker
const SWAP_ABI = parseAbi([
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
])
const SWAP = keccak256(toHex('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)'))

const latest = await client.getBlockNumber()
const SPAN = 2000n
const ROUNDS = 30
let cursor = latest
const real = []
for (let i = 0; i < ROUNDS; i++) {
  const from = cursor - SPAN > 0n ? cursor - SPAN : 0n
  const logs = await client.getLogs({ address: PM, topics: [SWAP], fromBlock: from, toBlock: cursor })
  for (const l of logs) {
    if (l.topics[1] && l.topics[1].toLowerCase() === id.toLowerCase()) real.push(l)
  }
  cursor = from
}

console.log('=== v4 WBNB/USDT 0.05% ON BSC: REAL ACTIVITY ===')
console.log(`  poolId ${id}`)
console.log(`  price from pool: 1 WBNB = $${usdtPerWbnb.toFixed(2)}`)
console.log(`  liquidity ${liq}`)
console.log(`  scanned blocks ${cursor}..${latest} (${Number(latest - cursor)} blocks ~ ${(Number(latest - cursor) * 0.45 / 3600).toFixed(1)} h)`)
console.log(`  REAL swaps for this pool: ${real.length}`)
console.log('')

let volUsd = 0
let decoded = 0
const sizes = []
for (const l of real) {
  try {
    const d = decodeEventLog({ abi: SWAP_ABI, data: l.data, topics: l.topics })
    const a0 = d.args.amount0, a1 = d.args.amount1
    const u0 = Math.abs(Number(formatUnits(a0 < 0n ? -a0 : a0, 18)))          // USDT
    const u1 = Math.abs(Number(formatUnits(a1 < 0n ? -a1 : a1, 18))) * usdtPerWbnb // WBNB->USD
    const notional = Math.max(u0, u1)   // one leg is the input, the other output
    volUsd += notional
    sizes.push(notional)
    decoded++
  } catch (e) {
    if (decoded === 0) console.log('  decode sample failed:', e.message.slice(0, 90))
  }
}
sizes.sort((a, b) => b - a)
const hours = Number(latest - cursor) * 0.45 / 3600
console.log('=== VOLUME ===')
console.log(`  decoded swaps: ${decoded}`)
console.log(`  total notional: $${volUsd.toFixed(2)}`)
console.log(`  per day:        $${(volUsd / hours * 24).toFixed(0)}`)
console.log(`  fee/day at 0.05%: $${(volUsd / hours * 24 * 0.0005).toFixed(2)}`)
console.log(`  largest swap:   $${(sizes[0] || 0).toFixed(2)}`)
console.log(`  median swap:    $${(sizes[Math.floor(sizes.length / 2)] || 0).toFixed(2)}`)
console.log('')
console.log('=== COMPARE WITH PANCAKE v3 WBNB/USDT ===')
console.log('  Pancake v3 0.01% WBNB/USDT: ~$9.5M/day (from earlier measurement)')
console.log(`  Uniswap v4 0.05% WBNB/USDT: ~$${(volUsd / hours * 24).toFixed(0)}/day`)
console.log('')
console.log('=== WHAT THIS MEANS FOR US ===')
if (volUsd / hours * 24 < 100_000) {
  console.log('  Even Uniswap v4 on BSC has very little flow. Being early here')
  console.log('  does not mean being where the volume is.')
} else {
  console.log('  v4 on BSC does have flow. Worth considering.')
}