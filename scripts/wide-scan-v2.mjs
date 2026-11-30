import { createPublicClient, http, parseAbiItem, formatUnits } from 'viem'
import { bsc } from 'viem/chains'
const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })
const TARGETS = {
  'V2 WBNB/SEM': '0x64Dbdff7478fb32A61d8BbA84a29983412FFeb18',
  'V3 Router': '0xf98b7f4effb34dae1f785010ecf71ff796e7fdd1',
  'SwapRouter': '0x7e9C223A53Afa8f57374F5AC12773e8CB2405A3e',
  'ArbVault': '0x9b0c10544604c9b9b26279b4fc6e3fb230927791',
}
const SWAPV2 = parseAbiItem('event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)')
const latest = BigInt(await c.getBlockNumber())
const LOOKBACK = 11500000n
const from = latest - LOOKBACK
for (const [name, addr] of Object.entries(TARGETS)) {
  const evs = []
  let cur = from
  const step = 10000n
  while (cur <= latest) {
    let end = cur + step - 1n
    if (end > latest) end = latest
    try {
      const got = await c.getLogs({ address: addr, event: SWAPV2, fromBlock: cur, toBlock: end })
      evs.push(...got)
    } catch {}
    cur = end + 1n
  }
  console.log(`${name}: ${evs.length} V2-style Swap events in 60 days`)
  if (evs.length) {
    const price = 558.8
    let vol = 0
    for (const ev of evs) {
      const i0 = Number(formatUnits(ev.args.amount0In, 18))
      const i1 = Number(formatUnits(ev.args.amount1In, 18))
      vol += Math.max(i0, i1 * price)
    }
    console.log(`  volume $${vol.toFixed(2)}`)
  }
}
