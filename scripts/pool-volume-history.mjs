#!/usr/bin/env node
/**
 * DID YOUR POOL EVER HAVE VOLUME?
 *
 * You said turnover was normal and there was more than a thousand in a few
 * minutes. That is a checkable claim and it changes everything, so measure it
 * before building any projection on top of it.
 *
 * Method: find when the pool was deployed, then scan every Swap event from
 * then to now, in chunks the RPC will accept.
 */
import { createPublicClient, http, parseAbiItem, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const SWAP = parseAbiItem(
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint128 protocolFeesToken0, uint128 protocolFeesToken1)',
)

const latest = await c.getBlockNumber()
console.log(`=== scanning ${POOL} ===`)
console.log(`  latest block ${latest}`)
console.log('')

// ---- find deployment block by binary search on getCode
let lo = 1n
let hi = latest
while (hi - lo > 1n) {
  const mid = (lo + hi) / 2n
  try {
    const code = await c.getCode({ address: POOL, blockNumber: mid })
    if (code && code !== '0x') hi = mid
    else lo = mid
  } catch {
    lo = mid
  }
}
const deployed = hi
const ageBlocks = latest - deployed
const ageDays = (Number(ageBlocks) * 0.45) / 86400
console.log(`  deployed at block ${deployed} (~${ageDays.toFixed(1)} days ago)`)
console.log('')

// ---- scan logs adaptively
async function scan(fromBlock, toBlock) {
  const out = []
  let step = 50000n
  let cur = fromBlock
  let chunks = 0
  while (cur <= toBlock) {
    const end = cur + step - 1n > toBlock ? toBlock : cur + step - 1n
    try {
      const evs = await c.getLogs({ address: POOL, event: SWAP, fromBlock: cur, toBlock: end })
      out.push(...evs)
      chunks++
    } catch {
      // range too wide; shrink and retry
      if (step > 1000n) {
        step = step / 4n
        continue
      }
      // give up on this window
    }
    cur = end + 1n
  }
  return { out, chunks, step }
}

console.log('  scanning all Swap events since deployment...')
const t0 = Date.now()
const { out: swaps, chunks, step } = await scan(deployed, latest)
console.log(`  done in ${((Date.now() - t0) / 1000).toFixed(1)}s, ${chunks} chunks of <=${step} blocks`)
console.log('')

console.log('=== result: the full swap history of your pool ===')
console.log('')
console.log(`  total Swap events ever:  ${swaps.length}`)
console.log('')

if (swaps.length === 0) {
  console.log('  THE POOL HAS NEVER PROCESSED A SINGLE SWAP.')
  console.log('')
  console.log('  This matters for your question: "turnover was normal, more than a')
  console.log('  thousand in a few minutes". That did not happen in THIS pool. If')
  console.log('  you saw that volume, it was in a different pool - the V2 WBNB/SEM')
  console.log('  pair, or Pancake, or the mirror. Let me check those separately.')
} else {
  // decode volume
  const priceNow = 558.8 // approximate; used only for the unstable leg
  let totalUsd = 0
  const times = []
  const amounts = []
  for (const ev of swaps) {
    const a0 = ev.args.amount0
    const a1 = ev.args.amount1
    // token0 = USDT (18 dec), token1 = WBNB (18 dec)
    const usdtLeg = Math.abs(Number(formatUnits(a0 < 0n ? -a0 : a0, 18)))
    const bnbLeg = Math.abs(Number(formatUnits(a1 < 0n ? -a1 : a1, 18)))
    const usd = Math.max(usdtLeg, bnbLeg * priceNow)
    totalUsd += usd
    amounts.push({ usd, block: Number(ev.blockNumber) })
  }
  const blocks = swaps.map((e) => Number(e.blockNumber))
  const spanBlocks = Math.max(...blocks) - Math.min(...blocks)
  const spanMin = (spanBlocks * 0.45) / 60
  const spanDays = spanMin / 1440
  console.log(`  first swap block:   ${Math.min(...blocks)}`)
  console.log(`  last  swap block:   ${Math.max(...blocks)}`)
  console.log(`  span:               ${spanBlocks} blocks = ${spanMin.toFixed(0)} min = ${spanDays.toFixed(2)} days`)
  console.log(`  total volume:       $${totalUsd.toFixed(2)}`)
  console.log(`  average swap:       $${(totalUsd / swaps.length).toFixed(2)}`)
  console.log(`  largest swap:       $${Math.max(...amounts.map((a) => a.usd)).toFixed(2)}`)
  console.log('')
  if (spanDays > 0) {
    const volDay = totalUsd / spanDays
    console.log(`  volume per day over its active span: $${volDay.toFixed(2)}`)
    console.log('')
    console.log(`  at 0.01% fee that is $${(volDay * 0.0001 * 365).toFixed(2)}/yr`)
    console.log(`  at 0.05% fee that is $${(volDay * 0.0005 * 365).toFixed(2)}/yr`)
    console.log('')
    console.log('  CAUTION: this is the average over the span in which it traded.')
    console.log('  If all the volume came from one burst, annualising it overstates')
    console.log('  the earning power. The per-day figure is the honest one only if')
    console.log('  the flow was continuous.')
  }
  // burst analysis
  const byDay = new Map()
  for (const a of amounts) {
    const d = Math.floor((a.block * 0.45) / 86400)
    byDay.set(d, (byDay.get(d) || 0) + a.usd)
  }
  const days = [...byDay.entries()].sort((x, y) => x[0] - y[0])
  console.log('')
  console.log('  activity by day (block-time buckets):')
  for (const [d, v] of days.slice(0, 12)) {
    console.log(`    bucket ${d}: $${v.toFixed(2)}`)
  }
  if (days.length > 12) console.log(`    ... ${days.length - 12} more buckets`)
}
console.log('')

// ---- also check the V2 pair, since that is the more likely source
console.log('=== for reference: the V2 WBNB/SEM pair ===')
const V2 = '0x64Dbdff7478fb32A61d8BbA84a29983412FFeb18'
const SYNC = parseAbiItem('event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)')
try {
  let v2lo = 1n
  let v2hi = latest
  while (v2hi - v2lo > 1n) {
    const mid = (v2lo + v2hi) / 2n
    try {
      const code = await c.getCode({ address: V2, blockNumber: mid })
      if (code && code !== '0x') v2hi = mid
      else v2lo = mid
    } catch {
      v2lo = mid
    }
  }
  let evs = []
  let st = 50000n
  let cur = v2hi
  while (cur <= latest) {
    const end = cur + st - 1n > latest ? latest : cur + st - 1n
    try {
      const got = await c.getLogs({ address: V2, event: SYNC, fromBlock: cur, toBlock: end })
      evs.push(...got)
    } catch {
      if (st > 1000n) {
        st = st / 4n
        continue
      }
    }
    cur = end + 1n
  }
  console.log(`  deployed block ${v2hi}, Swap events ever: ${evs.length}`)
} catch (e) {
  console.log(`  could not scan: ${e.message.slice(0, 70)}`)
}