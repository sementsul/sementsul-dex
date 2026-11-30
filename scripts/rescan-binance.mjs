import { createPublicClient, http, parseAbiItem, formatUnits } from 'viem'
import { bsc } from 'viem/chains'
const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 1 }) })
const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const SWAP = parseAbiItem('event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)')
const latest = BigInt(await c.getBlockNumber())
console.log('latest block', latest)
// probe max range that works
let maxRange = null
for (const r of [100000n, 50000n, 20000n, 10000n, 5000n]) {
  try { await c.getLogs({ address: POOL, event: SWAP, fromBlock: latest-r, toBlock: latest }); maxRange = r; break } catch (e) { }
}
console.log('max getLogs range:', maxRange)
if (!maxRange) { console.log('none worked'); process.exit(1) }
const LOOKBACK = 11500000n
const from = latest - LOOKBACK
console.log(`scanning ${from}..${latest} (~60 days)`)
const evs = []
let cur = from, step = maxRange, calls = 0, fail = 0
while (cur <= latest) {
  let end = cur + step - 1n
  if (end > latest) end = latest
  try {
    const got = await c.getLogs({ address: POOL, event: SWAP, fromBlock: cur, toBlock: end })
    evs.push(...got); calls++
    cur = end + 1n
  } catch (e) {
    fail++
    if (step > 1000n) { step = step / 2n; continue }
    cur = end + 1n
  }
}
console.log(`calls ${calls}, failed ${fail}, SWAPS: ${evs.length}`)
if (evs.length) {
  const rows = []
  for (const ev of evs) {
    const a0 = ev.args.amount0, a1 = ev.args.amount1
    const usdt = Number(formatUnits(a0 < 0n ? -a0 : a0, 18))
    const bnb = Number(formatUnits(a1 < 0n ? -a1 : a1, 18))
    rows.push({ blk: Number(ev.blockNumber), usdt, bnb, usd: Math.max(usdt, bnb*558.8) })
  }
  rows.sort((a,b)=>a.blk-b.blk)
  const vol = rows.reduce((s,r)=>s+r.usd,0)
  const spanMin = ((rows[rows.length-1].blk - rows[0].blk)*0.45)/60
  console.log(`VOLUME $${vol.toFixed(2)} over ${spanMin.toFixed(1)} min, avg $${(vol/rows.length).toFixed(2)}, max $${Math.max(...rows.map(r=>r.usd)).toFixed(2)}`)
  console.log('')
  console.log('block      usdt        bnb         usd')
  for (const r of rows) console.log(`${r.blk}  ${r.usdt.toFixed(4).padStart(10)}  ${r.bnb.toFixed(6).padStart(10)}  ${r.usd.toFixed(2).padStart(9)}`)
}
