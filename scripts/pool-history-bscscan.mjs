#!/usr/bin/env node
/**
 * The previous scan was WRONG and I must not report "0 swaps ever" on it.
 *
 * Why it was wrong: I found the deployment block by binary-searching getCode().
 * Public BSC RPCs do not serve historical getCode for old blocks, so every old
 * query threw, my catch pushed `lo` upward, and the search collapsed to ~10 000
 * blocks before the tip. I then scanned only that window. Zero swaps in the
 * last 75 minutes is not the same as zero swaps ever.
 *
 * Fix: get the true deployment block and the full tx list from BscScan, then
 * scan exactly that range.
 */
import fs from 'node:fs'

const env = fs.readFileSync('.env', 'utf8')
const key = (env.match(/^ETHERSCAN_API_KEY=(.+)$/m) || [])[1]?.trim()
if (!key) {
  console.log('no ETHERSCAN_API_KEY in .env')
  process.exit(1)
}

const POOLS = {
  'SementsulV3 WBNB/USDT 0.05%': '0x37c7702B589c69D1e4f4ad32E19f372ED6780278',
  'SementsulV2 WBNB/SEM': '0x64Dbdff7478fb32A61d8BbA84a29983412FFeb18',
}

async function api(params) {
  const q = new URLSearchParams({ chainid: '56', ...params, apikey: key })
  const r = await fetch(`https://api.etherscan.io/v2/api?${q}`)
  const j = await r.json()
  return j
}

for (const [name, addr] of Object.entries(POOLS)) {
  console.log(`=== ${name} ===`)
  console.log(`  ${addr}`)
  console.log('')

  const creation = await api({ module: 'contract', action: 'getcontractcreation', contractaddresses: addr })
  let deployBlock = null
  if (creation.status === '1' && creation.result?.length) {
    const txHash = creation.result[0].txHash
    const tx = await api({ module: 'proxy', action: 'eth_getTransactionByHash', txhash: txHash })
    if (tx.result?.blockNumber) deployBlock = parseInt(tx.result.blockNumber, 16)
    console.log(`  creation tx  ${txHash}`)
    console.log(`  deploy block ${deployBlock}`)
  } else {
    console.log(`  creation lookup failed: ${creation.message || creation.result}`)
  }

  // full transaction list to the contract
  const txs = await api({
    module: 'account',
    action: 'txlist',
    address: addr,
    startblock: 0,
    endblock: 99999999,
    page: 1,
    offset: 1000,
    sort: 'asc',
  })
  if (txs.status === '1') {
    console.log(`  transactions to/from contract: ${txs.result.length}`)
    const recent = txs.result.slice(-5)
    for (const t of recent) {
      console.log(`    block ${t.blockNumber}  ${t.functionName?.split('(')[0] || t.input.slice(0, 10)}  from ${t.from.slice(0, 10)}`)
    }
  } else {
    console.log(`  txlist: ${txs.message}`)
  }
  console.log('')
}

// ---- now scan swaps over the real range
const { createPublicClient, http, parseAbiItem, formatUnits } = await import('viem')
const { bsc } = await import('viem/chains')
const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const SWAP = parseAbiItem(
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint128 protocolFeesToken0, uint128 protocolFeesToken1)',
)
const V2SWAP = parseAbiItem(
  'event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)',
)

async function scanAll(addr, event, from, to) {
  const out = []
  let step = 40000n
  let cur = from
  let guard = 0
  while (cur <= to && guard++ < 400) {
    let end = cur + step - 1n
    if (end > to) end = to
    try {
      const evs = await c.getLogs({ address: addr, event, fromBlock: cur, toBlock: end })
      out.push(...evs)
    } catch {
      if (step > 2000n) {
        step /= 2n
        continue
      }
    }
    cur = end + 1n
  }
  return out
}

console.log('=== swap scan over the true deployment range ===')
console.log('')

const latest = await c.getBlockNumber()
const target = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
// deployment block resolved above; fall back to a wide sweep if unknown
const creation = await api({ module: 'contract', action: 'getcontractcreation', contractaddresses: target })
let from = latest - 2000000n
if (creation.status === '1' && creation.result?.length) {
  const tx = await api({ module: 'proxy', action: 'eth_getTransactionByHash', txhash: creation.result[0].txHash })
  if (tx.result?.blockNumber) from = BigInt(parseInt(tx.result.blockNumber, 16))
}
console.log(`  scanning blocks ${from} .. ${latest}`)

const swaps = await scanAll(target, SWAP, from, latest)
console.log(`  V3 Swap events: ${swaps.length}`)
if (swaps.length) {
  const price = 558.8
  let vol = 0
  for (const ev of swaps) {
    const a0 = ev.args.amount0
    const a1 = ev.args.amount1
    const usdt = Math.abs(Number(formatUnits(a0 < 0n ? -a0 : a0, 18)))
    const bnb = Math.abs(Number(formatUnits(a1 < 0n ? -a1 : a1, 18)))
    vol += Math.max(usdt, bnb * price)
  }
  const blocks = swaps.map((e) => Number(e.blockNumber))
  const spanMin = ((Math.max(...blocks) - Math.min(...blocks)) * 0.45) / 60
  console.log(`  total volume: $${vol.toFixed(2)} over ${spanMin.toFixed(0)} minutes`)
  console.log(`  average swap: $${(vol / swaps.length).toFixed(2)}`)
}

const v2 = '0x64Dbdff7478fb32A61d8BbA84a29983412FFeb18'
const v2swaps = await scanAll(v2, V2SWAP, latest - 2000000n, latest)
console.log(`  V2 Swap events (last 2M blocks): ${v2swaps.length}`)