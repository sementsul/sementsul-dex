// CAREFUL verification: does the v4 WBNB/USDT pool on BSC really get swaps,
// and how much volume? Previous run reported 99,101 swaps but the Initialize
// count was identical, which smells like a filter being ignored.
// Verify topics[1] matches the poolId on every log, and decode amounts.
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

const c0 = USDT  // 0x55... < 0xbb...
const c1 = WBNB
const id = keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [c0, c1, 500, 10, ZERO]))
console.log(`poolId ${id}`)

const SVABI = parseAbi(['function getSlot0(bytes32) view returns (uint160,int24,uint24,uint24)', 'function getLiquidity(bytes32) view returns (uint128)'])
const [s0, liq] = await Promise.all([
  client.readContract({ address: SV, abi: SVABI, functionName: 'getSlot0', args: [id] }),
  client.readContract({ address: SV, abi: SVABI, functionName: 'getLiquidity', args: [id] }),
])
const sqrtP = Number(s0[0]) / 2 ** 96
const usdtPerWbnb = 1 / (sqrtP * sqrtP)
console.log(`liquidity ${liq}   BNB price from pool $${usdtPerWbnb.toFixed(2)}`)

// Swap event in v4:
// Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1,
//      uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)
const SWAP_SIG = 'Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)'
const SWAP = keccak256(toHex(SWAP_SIG))
console.log(`Swap topic ${SWAP}`)

const latest = await client.getBlockNumber()
const SPAN = 2000n
const ROUNDS = 10
let cursor = latest
let totalLogs = 0
let matched = 0
let mismatch = 0
let volUsd = 0
let firstBlock = null
let lastBlock = null
const bidx = []

for (let i = 0; i < ROUNDS; i++) {
  const from = cursor - SPAN > 0n ? cursor - SPAN : 0n
  const logs = await client.getLogs({ address: PM, topics: [SWAP, id], fromBlock: from, toBlock: cursor })
  totalLogs += logs.length
  for (const l of logs) {
    if (l.topics[1] && l.topics[1].toLowerCase() === id.toLowerCase()) {
      matched++
      try {
        const dec = decodeEventLog({
          abi: parseAbi([`event ${SWAP_SIG}`]),
          data: l.data,
          topics: l.topics,
        })
        const a0 = dec.args.amount0   // USDT (token0), 18 dec
        const a1 = dec.args.amount1   // WBNB (token1), 18 dec
        // USD notional: use the larger leg valued in USD
        const usd0 = Math.abs(Number(formatUnits(a0 < 0n ? -a0 : a0, 18)))
        const usd1 = Math.abs(Number(formatUnits(a1 < 0n ? -a1 : a1, 18))) * usdtPerWbnb
        volUsd += (usd0 + usd1) / 2
      } catch (e) {
        // ignore decode failures, they only affect the volume sum
      }
      if (firstBlock === null || l.blockNumber < firstBlock) firstBlock = l.blockNumber
      if (lastBlock === null || l.blockNumber > lastBlock) lastBlock = l.blockNumber
    } else {
      mismatch++
    }
  }
  bidx.push({ from, to: cursor, n: logs.length })
  cursor = from
}

console.log('')
console.log('=== FILTER INTEGRITY ===')
console.log(`  logs returned:        ${totalLogs}`)
console.log(`  topics[1] == poolId:  ${matched}`)
console.log(`  topics[1] != poolId:  ${mismatch}`)
if (mismatch > 0) {
  console.log('  >>> WARNING: the RPC is returning logs for other pools.')
  console.log('  >>> The 99,101 figure from the earlier run was an artefact.')
} else {
  console.log('  Filter is clean: every log belongs to this pool.')
}

console.log('')
console.log('=== VOLUME ===')
const blocks = Number(lastBlock - firstBlock) + 1
const hours = blocks * 0.45 / 3600
console.log(`  blocks spanned: ${blocks}  (~${hours.toFixed(2)} hours)`)
console.log(`  swaps: ${matched}  -> ${(matched / Math.max(hours, 0.01)).toFixed(0)}/hour`)
console.log(`  notional volume (both legs averaged): $${volUsd.toFixed(0)}`)
console.log(`  volume/day estimate: $${(volUsd / Math.max(hours, 0.01) * 24).toFixed(0)}`)
console.log(`  fee at 0.05%:        $${(volUsd / Math.max(hours, 0.01) * 24 * 0.0005).toFixed(0)}/day`)
console.log('')
console.log('  per-chunk log counts:')
for (const b of bidx.slice(0, 5)) console.log(`     ${b.from}..${b.to}  ${b.n}`)