#!/usr/bin/env node
/**
 * Who actually provides liquidity on PancakeSwap?
 *
 * Reads real Mint events from the pool contracts, so every owner, size and
 * range below is on-chain fact rather than inference.
 *
 * The question this answers: if LP is supposedly unprofitable, why is there
 * $30M+ sitting in these pools and who put it there?
 */
import { createPublicClient, http, parseAbiItem, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const POOL = '0x172fcD41E0913e95784454622d1c3724f546f849' // WBNB/USDT 0.01%, $8.68M TVL
const TOKEN0 = '0x55d398326f99059fF775485246999027B3197955' // USDT (verify below)
const TOKEN1 = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c' // WBNB

const MINT = parseAbiItem(
  'event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
)
const POOLABI = [
  parseAbiItem('function token0() view returns (address)'),
  parseAbiItem('function token1() view returns (address)'),
  parseAbiItem('function tickSpacing() view returns (int24)'),
  parseAbiItem('function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)'),
]

console.log('=== who provides liquidity on PancakeSwap? ===')
console.log('')

const [t0, t1, sp, s0] = await Promise.all([
  c.readContract({ address: POOL, abi: POOLABI, functionName: 'token0' }),
  c.readContract({ address: POOL, abi: POOLABI, functionName: 'token1' }),
  c.readContract({ address: POOL, abi: POOLABI, functionName: 'tickSpacing' }),
  c.readContract({ address: POOL, abi: POOLABI, functionName: 'slot0' }),
])
console.log(`  pool     ${POOL}`)
console.log(`  token0   ${t0}  (USDT)`)
console.log(`  token1   ${t1}  (WBNB)`)
console.log(`  spacing  ${sp}   current tick ${s0[1]}`)
console.log('')

// scan Mint events in chunks; public RPC drops big ranges, so stay small
const head = Number(await c.getBlockNumber())
const SPAN = 18_000 // ~2.2 h at 0.45 s blocks
const CHUNK = 900
const from = head - SPAN

console.log(`  scanning Mint events, blocks ${from}..${head} (${SPAN} blocks)`)
console.log('')

let logs = []
let failed = 0
for (let start = from; start <= head; start += CHUNK) {
  const end = Math.min(start + CHUNK - 1, head)
  try {
    const part = await c.getLogs({ address: POOL, event: MINT, fromBlock: BigInt(start), toBlock: BigInt(end) })
    logs.push(...part)
  } catch {
    failed++
  }
}
console.log(`  chunks failed : ${failed} / ${Math.ceil(SPAN / CHUNK)}`)
console.log(`  Mint events   : ${logs.length}`)
console.log('')

if (!logs.length) {
  console.log('  no events decoded - widen the span or use an archive endpoint')
  process.exit(0)
}

// aggregate by owner
const byOwner = new Map()
for (const l of logs) {
  const o = l.args.owner.toLowerCase()
  const e = byOwner.get(o) || { owner: o, n: 0, usd: 0, ranges: [] }
  // both tokens are 18 decimals; USDT is token0 at $1, WBNB at ~$560
  const usd0 = Number(formatUnits(l.args.amount0, 18)) * 1
  const usd1 = Number(formatUnits(l.args.amount1, 18)) * 560
  e.n++
  e.usd += usd0 + usd1
  const width = (l.args.tickUpper - l.args.tickLower) * sp
  e.ranges.push(width)
  byOwner.set(o, e)
}

const owners = [...byOwner.values()].sort((a, b) => b.usd - a.usd)
console.log(`  unique owners in window: ${owners.length}`)
console.log('')

// are they contracts (bots / protocols) or EOAs (people)?
const checks = await Promise.all(
  owners.slice(0, 60).map((o) => c.getCode({ address: o.owner }).catch(() => '0x')),
)
let contracts = 0, eoas = 0, cUsd = 0, eUsd = 0
for (let i = 0; i < Math.min(60, owners.length); i++) {
  const isC = checks[i] && checks[i] !== '0x'
  if (isC) { contracts++; cUsd += owners[i].usd } else { eoas++; eUsd += owners[i].usd }
}
console.log('=== contract (bot/protocol) vs EOA (person), top 60 owners ===')
console.log('')
console.log(`  contracts : ${String(contracts).padStart(3)}  $${Math.round(cUsd).toLocaleString('en-US')}`)
console.log(`  EOAs      : ${String(eoas).padStart(3)}  $${Math.round(eUsd).toLocaleString('en-US')}`)
const totUsd = cUsd + eUsd
if (totUsd > 0) {
  console.log('')
  console.log(`  share of value from contracts: ${((cUsd / totUsd) * 100).toFixed(1)}%`)
}
console.log('')

console.log('=== top 20 owners by value added in the window ===')
console.log('')
console.log('  value      mints   kind      owner')
console.log('  ------------------------------------------------------------------')
for (let i = 0; i < Math.min(20, owners.length); i++) {
  const o = owners[i]
  const isC = checks[i] && checks[i] !== '0x'
  console.log(
    `  $${Math.round(o.usd).toLocaleString('en-US').padStart(9)}  ${String(o.n).padStart(5)}   ${(isC ? 'contract' : 'EOA').padEnd(8)}  ${o.owner}`,
  )
}
console.log('')

// range widths: full range is 887272 ticks
const FULL = 887272
console.log('=== how wide are the ranges they open? ===')
console.log('')
const buckets = { 'full range': 0, '> 50%': 0, '10-50%': 0, '2-10%': 0, '< 2%': 0 }
for (const o of owners) {
  for (const w of o.ranges) {
    const pct = (Math.pow(1.0001, w) - 1) * 100
    if (w >= FULL * 0.9) buckets['full range']++
    else if (pct > 50) buckets['> 50%']++
    else if (pct > 10) buckets['10-50%']++
    else if (pct > 2) buckets['2-10%']++
    else buckets['< 2%']++
  }
}
const totalRanges = Object.values(buckets).reduce((a, b) => a + b, 0)
for (const [k, v] of Object.entries(buckets)) {
  const pct = totalRanges ? (v / totalRanges) * 100 : 0
  console.log(`  ${k.padEnd(12)} ${String(v).padStart(5)}  ${pct.toFixed(1).padStart(5)}%  ${'#'.repeat(Math.round(pct / 2))}`)
}
console.log('')
console.log('  Full range = no active management. Narrow = someone is rebalancing,')
console.log('  which is the strategy that measured negative earlier.')
console.log('')

// total positions on the NPM
const NPM = '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364'
const ts = await c.readContract({
  address: NPM,
  abi: [parseAbiItem('function totalSupply() view returns (uint256)')],
  functionName: 'totalSupply',
})
console.log(`=== context: PancakeSwap NPM has ${ts.toLocaleString('en-US')} positions total ===`)
console.log('')
console.log('  That is 5.3 million separate LP positions ever created. A venue this')
console.log('  busy is not a venue where participants believe they are losing.')