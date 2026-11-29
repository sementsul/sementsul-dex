// The WBNB/USDT 0.05% v4 pool on BSC EXISTS and has liquidity.
// Measure its real activity, and fix the topic hash for Initialize.
import { createPublicClient, http, parseAbi, keccak256, encodeAbiParameters, parseAbiParameters, formatUnits, toHex } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const PM = '0x28e2Ea090877bF75740558f6BFB36A5ffeE9e9dF'
const SV = '0xd13Dd3D6E93f276FAfc9Db9E6BB47C1180aeE0c4'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const ZERO = '0x0000000000000000000000000000000000000000'

const c0 = WBNB.toLowerCase() < USDT.toLowerCase() ? WBNB : USDT
const c1 = WBNB.toLowerCase() < USDT.toLowerCase() ? USDT : WBNB
const id = keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [c0, c1, 500, 10, ZERO]))
console.log(`=== v4 WBNB/USDT 0.05% pool on BSC ===`)
console.log(`  poolId ${id}`)

const SVABI = parseAbi([
  'function getSlot0(bytes32) view returns (uint160,int24,uint24,uint24)',
  'function getLiquidity(bytes32) view returns (uint128)',
])
const [s0, liq] = await Promise.all([
  client.readContract({ address: SV, abi: SVABI, functionName: 'getSlot0', args: [id] }),
  client.readContract({ address: SV, abi: SVABI, functionName: 'getLiquidity', args: [id] }),
])
const sqrtP = Number(s0[0]) / 2 ** 96
const p = sqrtP * sqrtP // token1 per token0
console.log(`  sqrtPriceX96 ${s0[0]}`)
console.log(`  tick ${s0[1]}`)
console.log(`  protocolFee ${s0[2]}  lpFee ${s0[3]}`)
console.log(`  liquidity ${liq}`)
// WBNB is token0 (lowercase wbnb 0xbb4... vs usdt 0x55d... -> 0x55 < 0xbb so USDT is token0!)
console.log(`  token0 ${c0}  ${c0.toLowerCase() === USDT.toLowerCase() ? '(USDT)' : '(WBNB)'}`)
console.log(`  token1 ${c1}  ${c1.toLowerCase() === WBNB.toLowerCase() ? '(WBNB)' : '(USDT)'}`)
console.log(`  price token1/token0 = ${p.toFixed(10)}`)
if (c0.toLowerCase() === USDT.toLowerCase()) {
  console.log(`  => 1 WBNB = $${(1 / p).toFixed(2)}`)
}
console.log(`  liquidity value: L=${liq} sqrtP=${sqrtP.toFixed(8)}`)
const wbnbOut = Number(liq) / 1e18 * (1 / sqrtP - 1 / Math.sqrt(sqrtP * sqrtP * 2))
console.log(`  (crude) WBNB-equivalent depth ~ ${(Number(liq) / 1e18 / sqrtP).toFixed(4)} WBNB = $${(Number(liq) / 1e18 / sqrtP * (1 / p)).toFixed(0)}`)

// ---- correct Initialize topic ----
console.log('')
console.log('=== CORRECT EVENT TOPIC ===')
const sig = 'Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)'
const topic = keccak256(toHex(sig))
console.log(`  sig: ${sig}`)
console.log(`  topic: ${topic}`)
// Try to find this exact pool's Initialize
const latest = await client.getBlockNumber()
console.log(`  latest block ${latest}`)

// chunk properly; publicnode rejected 50k, try 2k
async function scanChunks(topicList, span = 2000n, rounds = 25) {
  let cursor = latest
  let hits = 0
  for (let i = 0; i < rounds; i++) {
    const from = cursor - span > 0n ? cursor - span : 0n
    try {
      const logs = await client.getLogs({ address: PM, topics: [topicList], fromBlock: from, toBlock: cursor })
      if (logs.length) {
        hits += logs.length
        for (const l of logs.slice(0, 5)) {
          console.log(`     block ${l.blockNumber} poolId ${l.topics[1]}`)
        }
      }
    } catch (e) {
      console.log(`  chunk ${from}..${cursor} failed: ${(e.shortMessage || e.message).slice(0, 45)}`)
      return hits
    }
    cursor = from
  }
  return hits
}
const hits = await scanChunks(topic)
console.log(`  Initialize events found in last ~${25 * 2000} blocks: ${hits}`)

// ---- Swap activity on our target pool ----
console.log('')
console.log('=== SWAP ACTIVITY ON THIS POOL ===')
const SWAP = keccak256(toHex('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)'))
console.log(`  Swap topic ${SWAP}`)
let swaps = 0
let cursor2 = latest
for (let i = 0; i < 25; i++) {
  const from = cursor2 - 2000n > 0n ? cursor2 - 2000n : 0n
  try {
    const logs = await client.getLogs({
      address: PM,
      topics: [SWAP, id],
      fromBlock: from,
      toBlock: cursor2,
    })
    swaps += logs.length
    if (logs.length) console.log(`     blocks ${from}..${cursor2}: ${logs.length} swaps`)
  } catch (e) {
    console.log(`  chunk failed: ${(e.shortMessage || e.message).slice(0, 45)}`)
    break
  }
  cursor2 = from
}
console.log(`  swaps on this pool in last ~50k blocks: ${swaps}`)
console.log('')
console.log('=== MEANING ===')
if (swaps === 0) {
  console.log('  The pool is initialised and has liquidity, but nobody swaps.')
  console.log('  Same disease as our own pool: liquidity without flow.')
}