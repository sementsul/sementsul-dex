import { createPublicClient, http, parseAbiItem, formatUnits } from 'viem'
import { bsc } from 'viem/chains'
const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })
const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
// YOUR contract emits SEVEN fields, not Pancake's nine. That is why my
// earlier scan found nothing - I was filtering on the wrong topic0.
const SWAP = parseAbiItem('event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)')
const latest = BigInt(await c.getBlockNumber())
const from = latest - 11500000n
console.log(`scanning ${from} .. ${latest} (~60 days) with the CORRECT 7-field topic`)
const evs = []
let cur = from
const step = 10000n
let calls = 0
while (cur <= latest) {
  let end = cur + step - 1n
  if (end > latest) end = latest
  try {
    const got = await c.getLogs({ address: POOL, event: SWAP, fromBlock: cur, toBlock: end })
    evs.push(...got); calls++
  } catch {}
  cur = end + 1n
}
console.log(`calls ${calls}, SWAPS FOUND: ${evs.length}`)
if (evs.length) {
  const price = 558.8
  const rows = []
  let vol = 0
  for (const ev of evs) {
    const a0 = ev.args.amount0, a1 = ev.args.amount1
    const usdt = Number(formatUnits(a0 < 0n ? -a0 : a0, 18))
    const bnb = Number(formatUnits(a1 < 0n ? -a1 : a1, 18))
    const usd = Math.max(usdt, bnb * price)
    vol += usd
    rows.push({ blk: Number(ev.blockNumber), usd, usdt, bnb, a0: a0 < 0n ? 'in' : 'out', a1: a1 < 0n ? 'in' : 'out' })
  }
  rows.sort((a,b)=>a.blk-b.blk)
  const spanMin = ((rows[rows.length-1].blk - rows[0].blk) * 0.45) / 60
  console.log(`total volume $${vol.toFixed(2)} over ${spanMin.toFixed(1)} minutes`)
  console.log(`average swap $${(vol/rows.length).toFixed(2)}, largest $${Math.max(...rows.map(r=>r.usd)).toFixed(2)}`)
  console.log('')
  console.log('block      usdt       bnb        usd       dir')
  for (const r of rows.slice(0,60)) {
    console.log(`${r.blk}  ${r.usdt.toFixed(4).padStart(10)}  ${r.bnb.toFixed(6).padStart(10)}  ${r.usd.toFixed(2).padStart(9)}  ${r.a0}/${r.a1}`)
  }
  if (rows.length>60) console.log(`... ${rows.length-60} more`)
}
