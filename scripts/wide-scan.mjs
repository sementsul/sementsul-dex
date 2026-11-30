import { createPublicClient, http, parseAbiItem, formatUnits } from 'viem'
import { bsc } from 'viem/chains'
const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })
const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const SWAP = parseAbiItem('event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint128 protocolFeesToken0, uint128 protocolFeesToken1)')
const latest = BigInt(await c.getBlockNumber())
const LOOKBACK = 11500000n
const from = latest - LOOKBACK
console.log(`wide scan ${from} .. ${latest} = ${(Number(LOOKBACK)*0.45/86400).toFixed(1)} days`)
const evs = []
let cur = from
const step = 10000n
let calls = 0
while (cur <= latest) {
  let end = cur + step - 1n
  if (end > latest) end = latest
  try {
    const got = await c.getLogs({ address: POOL, event: SWAP, fromBlock: cur, toBlock: end })
    evs.push(...got)
    calls++
  } catch {}
  cur = end + 1n
}
console.log(`calls ${calls}, SWAPS FOUND: ${evs.length}`)
if (evs.length) {
  const price = 558.8
  let vol = 0
  const blocks = []
  const usds = []
  for (const ev of evs) {
    blocks.push(Number(ev.blockNumber))
    const a0 = ev.args.amount0, a1 = ev.args.amount1
    const usdt = Math.abs(Number(formatUnits(a0 < 0n ? -a0 : a0, 18)))
    const bnb = Math.abs(Number(formatUnits(a1 < 0n ? -a1 : a1, 18)))
    const u = Math.max(usdt, bnb * price)
    usds.push(u); vol += u
  }
  console.log(`volume $${vol.toFixed(2)}, avg $${(vol/evs.length).toFixed(2)}, max $${Math.max(...usds).toFixed(2)}`)
  console.log(`first block ${Math.min(...blocks)}, last ${Math.max(...blocks)}`)
  const buckets = new Map()
  for (let i=0;i<evs.length;i++){ const h=Math.floor(blocks[i]*0.45/3600); buckets.set(h,(buckets.get(h)||0)+usds[i]) }
  const sorted=[...buckets.entries()].sort((a,b)=>a[0]-b[0])
  console.log('by hour:')
  for (const [h,v] of sorted.slice(0,40)) console.log(`  hour ${h}: $${v.toFixed(2)}`)
}
