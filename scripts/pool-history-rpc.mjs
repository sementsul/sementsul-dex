#!/usr/bin/env node
/**
 * Scan the pool's logs properly.
 *
 * Two earlier attempts failed for infrastructure reasons, not because the pool
 * is empty:
 *   1. getCode() binary search on a public node -> historical state unavailable,
 *      the search collapsed to ~10k blocks and I scanned only 75 minutes.
 *   2. BscScan v2 API returned NOTOK for both pools (key not authorised there).
 *
 * This one probes the node's actual getLogs limit, then walks backwards from
 * the tip in chunks of that size, shrinking only the failing chunk. It reports
 * exactly how many blocks were covered so the result cannot be misread.
 */
import { createPublicClient, http, parseAbiItem, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const POOLS = {
  'V3 WBNB/USDT 0.05%': {
    addr: '0x37c7702B589c69D1e4f4ad32E19f372ED6780278',
    event: parseAbiItem(
      'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint128 protocolFeesToken0, uint128 protocolFeesToken1)',
    ),
    kind: 'v3',
  },
  'V2 WBNB/SEM': {
    addr: '0x64Dbdff7478fb32A61d8BbA84a29983412FFeb18',
    event: parseAbiItem(
      'event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)',
    ),
    kind: 'v2',
  },
}

const latest = BigInt(await c.getBlockNumber())
console.log(`=== probing getLogs range limit on this node ===`)
console.log(`  latest block ${latest}`)
console.log('')

// probe downward until a range succeeds
let maxRange = null
for (const r of [100000n, 50000n, 20000n, 10000n, 5000n, 2000n]) {
  try {
    await c.getLogs({ address: '0x37c7702B589c69D1e4f4ad32E19f372ED6780278', fromBlock: latest - r, toBlock: latest })
    maxRange = r
    break
  } catch {
    /* try smaller */
  }
}
if (!maxRange) {
  console.log('  every tested range failed; cannot scan')
  process.exit(1)
}
console.log(`  node accepts up to ${maxRange} blocks per getLogs call`)
console.log('')

const LOOKBACK = 2000000n // ~10.4 days at 0.45s blocks
const from = latest - LOOKBACK

for (const [name, p] of Object.entries(POOLS)) {
  console.log(`=== ${name} ===`)
  console.log(`  scanning ${from} .. ${latest} (${LOOKBACK} blocks ~ ${((Number(LOOKBACK) * 0.45) / 86400).toFixed(1)} days)`)
  const t0 = Date.now()
  const evs = []
  let cur = from
  let step = maxRange
  let calls = 0
  let failedBlocks = 0n
  while (cur <= latest) {
    let end = cur + step - 1n
    if (end > latest) end = latest
    try {
      const got = await c.getLogs({ address: p.addr, event: p.event, fromBlock: cur, toBlock: end })
      evs.push(...got)
      calls++
      cur = end + 1n
    } catch {
      if (step > 500n) {
        step /= 2n
        continue
      }
      failedBlocks += end - cur + 1n
      cur = end + 1n
    }
  }
  const secs = ((Date.now() - t0) / 1000).toFixed(1)
  console.log(`  ${calls} calls in ${secs}s, ${failedBlocks} blocks skipped`)
  console.log(`  SWAP EVENTS FOUND: ${evs.length}`)
  console.log('')

  if (evs.length > 0) {
    const price = 558.8
    let vol = 0
    const usds = []
    const blocks = []
    for (const ev of evs) {
      blocks.push(Number(ev.blockNumber))
      if (p.kind === 'v3') {
        const a0 = ev.args.amount0
        const a1 = ev.args.amount1
        const usdt = Math.abs(Number(formatUnits(a0 < 0n ? -a0 : a0, 18)))
        const bnb = Math.abs(Number(formatUnits(a1 < 0n ? -a1 : a1, 18)))
        const u = Math.max(usdt, bnb * price)
        usds.push(u)
        vol += u
      } else {
        const in0 = Number(formatUnits(ev.args.amount0In, 18))
        const in1 = Number(formatUnits(ev.args.amount1In, 18))
        const u = Math.max(in0, in1 * price)
        usds.push(u)
        vol += u
      }
    }
    const spanBlocks = Math.max(...blocks) - Math.min(...blocks)
    const spanMin = (spanBlocks * 0.45) / 60
    console.log(`  first block ${Math.min(...blocks)}, last ${Math.max(...blocks)}`)
    console.log(`  span ${spanBlocks} blocks = ${spanMin.toFixed(0)} minutes`)
    console.log(`  total volume $${vol.toFixed(2)}`)
    console.log(`  average swap $${(vol / evs.length).toFixed(2)}`)
    console.log(`  largest swap $${Math.max(...usds).toFixed(2)}`)
    console.log('')
    // per-hour buckets
    const buckets = new Map()
    for (let i = 0; i < evs.length; i++) {
      const h = Math.floor((blocks[i] * 0.45) / 3600)
      buckets.set(h, (buckets.get(h) || 0) + usds[i])
    }
    const sorted = [...buckets.entries()].sort((a, b) => a[0] - b[0])
    console.log('  volume by hour bucket:')
    for (const [h, v] of sorted.slice(0, 20)) {
      console.log(`    hour ${h}: $${v.toFixed(2)}`)
    }
    if (sorted.length > 20) console.log(`    ... ${sorted.length - 20} more hours`)
  }
  console.log('')
}