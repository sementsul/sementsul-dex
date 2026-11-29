import { createPublicClient, http, decodeEventLog } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const POOL = '0x36696169C63e42cd08ce11f5deeBbCeBae652050' // WBNB/USDT 0.05%
const TOPIC = '0x19b47279256b2a23a1665c810c8d55a1758940ee09377d4f8d26497a3577dc83'

const ABI = [{
  name: 'Swap', type: 'event',
  inputs: [
    { name: 'sender', type: 'address', indexed: true },
    { name: 'recipient', type: 'address', indexed: true },
    { name: 'amount0', type: 'int256', indexed: false },
    { name: 'amount1', type: 'int256', indexed: false },
    { name: 'sqrtPriceX96', type: 'uint160', indexed: false },
    { name: 'liquidity', type: 'uint128', indexed: false },
    { name: 'tick', type: 'int24', indexed: false },
    { name: 'fee', type: 'uint128', indexed: false },
    { name: 'protocolFees', type: 'uint128', indexed: false },
  ],
}]

const latest = await client.getBlockNumber()

// measure block time now
const b1 = await client.getBlock({ blockNumber: latest })
const b2 = await client.getBlock({ blockNumber: latest - 2000n })
const perBlock = Number(b1.timestamp - b2.timestamp) / 2000
const blocksPerDay = Math.round(86400 / perBlock)

console.log('=== block timing ===')
console.log('')
console.log(`  block time   : ${perBlock.toFixed(4)} s`)
console.log(`  blocks / 24h : ${blocksPerDay.toLocaleString()}`)
console.log('')

// Scan 12 hours (not 24) to keep the run bounded, then double it.
const HOURS = 12
const blocks = Math.round(blocksPerDay * (HOURS / 24))
const CH = 1500n
const totalChunks = Math.ceil(blocks / Number(CH))

console.log(`=== scanning ${blocks.toLocaleString()} blocks (~${HOURS}h) of Swap logs ===`)
console.log('')

let vol = 0n
let swaps = 0
let failed = 0
const start = latest - BigInt(blocks)

for (let from = start, i = 0; from < latest; from += CH, i++) {
  const to = from + CH - 1n > latest ? latest : from + CH - 1n
  try {
    const logs = await client.getLogs({ address: POOL, fromBlock: from, toBlock: to, topics: [TOPIC] })
    for (const l of logs) {
      const d = decodeEventLog({ abi: ABI, data: l.data, topics: l.topics })
      const a0 = d.args.amount0 < 0n ? -d.args.amount0 : d.args.amount0
      vol += a0
      swaps++
    }
  } catch {
    failed++
  }
  if (i % 25 === 0) {
    process.stdout.write(`\r  chunk ${i}/${totalChunks}  swaps ${swaps}  vol $${(Number(vol) / 1e18).toFixed(0)}      `)
  }
}
console.log('')
console.log('')

const volUsd = Number(vol) / 1e18
const vol24 = volUsd * (24 / HOURS)
const TVL = 4245656

console.log(`  swaps in ${HOURS}h       : ${swaps.toLocaleString()}`)
console.log(`  volume in ${HOURS}h      : $${volUsd.toLocaleString(undefined, { maximumFractionDigits: 0 })}`)
console.log(`  volume per 24h      : $${vol24.toLocaleString(undefined, { maximumFractionDigits: 0 })}`)
console.log(`  failed chunks       : ${failed}`)
console.log('')
const feeApr = ((vol24 * 0.0005 * 365) / TVL) * 100
console.log(`  pool TVL            : $${TVL.toLocaleString()}`)
console.log(`  fee APR (0.05% tier): ${feeApr.toFixed(2)}%`)
console.log(`  turnover/day        : ${(vol24 / TVL).toFixed(2)}x TVL`)
console.log('')

// ---------------------------------------------------------------- the question

console.log('=== 2% band on BNB/USDT ===')
console.log('')
const SIGMA_DAY = 0.04311
const SIGMA_YEAR = 0.824
const LVR = (365 * SIGMA_DAY ** 2) / 8 * 100
console.log(`  sigma_day            : ${(SIGMA_DAY * 100).toFixed(3)}%`)
console.log(`  LVR = 365*sigma^2/8  : ${LVR.toFixed(2)}%/yr`)
console.log(`  check via sigma_year : ${((SIGMA_YEAR ** 2) / 8 * 100).toFixed(2)}%/yr`)
console.log('')

const w = 0.02
const tau = (w / SIGMA_DAY) ** 2
const rebal = 365 / tau
console.log(`  band +/-2%`)
console.log(`    time to exit       : ${tau.toFixed(3)} days = ${(tau * 24).toFixed(1)} hours`)
console.log(`    rebalances / year  : ${rebal.toFixed(0)}`)
console.log('')

const lo = 1 - w, hi = 1 + w
const conc = 1 / (1 - Math.pow(lo / hi, 0.25))
const sqA = Math.sqrt(lo), sqB = Math.sqrt(hi)
const L = 1 / (2 - sqA - 1 / sqB)
const ilEdge = Math.abs((L * (sqB - sqA)) / (0.5 * (1 + hi)) - 1) * 100
console.log(`    concentration      : ${conc.toFixed(1)}x`)
console.log(`    IL at edge vs HODL : ${ilEdge.toFixed(2)}%`)
console.log('')

console.log('  break-even: fee APR >= LVR / inRange')
for (const inR of [1.0, 0.9, 0.8]) {
  console.log(`    in-range ${(inR * 100).toFixed(0)}% -> need ${(LVR / inR).toFixed(2)}%`)
}
console.log(`    pool pays      : ${feeApr.toFixed(2)}%`)
console.log('')

// round-trip cost
const swapCostPct = rebal * 0.5 * 0.0005 * 100
const gasYr = rebal * 0.0083
console.log('=== the cost of running a 2% band ===')
console.log('')
console.log(`  ${rebal.toFixed(0)} rebalances/yr, each swaps half the position at 0.05%`)
console.log(`  swap fees alone      : ${swapCostPct.toFixed(1)}% of capital per year`)
for (const cap of [700, 5000, 20000]) {
  const swapYr = (cap * swapCostPct) / 100
  const netFee = (cap * feeApr) / 100
  console.log(`    on $${String(cap).padStart(5)}: swap cost $${swapYr.toFixed(0).padStart(6)} vs fee income $${netFee.toFixed(0).padStart(5)} -> ${swapYr > netFee ? 'LOSS' : 'ok'}`)
}
console.log(`  gas per year         : $${gasYr.toFixed(0)} (small - swap fees dominate)`)
console.log('')

console.log('=== verdict for BNB/USDT +/-2% ===')
console.log('')
const need80 = LVR / 0.8
console.log(`  need ${need80.toFixed(1)}% fee APR at 80% in-range`)
console.log(`  pool pays ${feeApr.toFixed(2)}%`)
console.log(`  short by ${(need80 / feeApr).toFixed(1)}x`)
console.log('')
console.log(`  AND the rebalancing itself costs ${swapCostPct.toFixed(1)}% of capital/year in swap fees.`)
console.log(`  Even if the fee APR were doubled, the round trip would eat it.`)