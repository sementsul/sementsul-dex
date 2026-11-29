import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

// Measure 24h volume on the Pancake WBNB/USDT 0.05% pool by walking Swap logs
// in SMALL chunks, because the public RPC rejects wide ranges.
//
// BSC does ~0.449 s blocks = ~192,000 blocks/day. Public endpoints usually cap
// eth_getLogs at a few thousand blocks, so 192k in chunks of 2k = ~96 calls.

const POOL = '0x36696169C63e42cd08ce11f5deeBbCeBae652050' // WBNB/USDT 0.05%
const TOPIC = '0x19b47279256b2a23a1665c810c8d55a1758940ee09377d4f8d26497a3577dc83'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const DEC = [{ name: 'decimals', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] }]
const usdtDec = Number(await client.readContract({ address: USDT, abi: DEC, functionName: 'decimals' }))

const latest = await client.getBlockNumber()

// how many blocks in 24h? measure block time first from timestamps
const b1 = await client.getBlock({ blockNumber: latest })
const b2 = await client.getBlock({ blockNumber: latest - 2000n })
const secs = Number(b1.timestamp - b2.timestamp)
const perBlock = secs / 2000
const blocksPerDay = Math.round(86400 / perBlock)
console.log('=== block timing (measured now) ===')
console.log('')
console.log(`  2000 blocks span      : ${secs} s`)
console.log(`  block time            : ${perBlock.toFixed(4)} s`)
console.log(`  blocks per 24h        : ${blocksPerDay.toLocaleString()}`)
console.log('')

const CAP = 1500 // max chunk the RPC accepted in earlier probes
console.log(`=== walking ${blocksPerDay.toLocaleString()} blocks of Swap logs in chunks of ${CAP} ===`)
console.log('')

let volumeUsdt = 0n
let swaps = 0
let failed = 0
let covered = 0

const start = latest - BigInt(blocksPerDay)
const CH = BigInt(CAP)
const totalChunks = Math.ceil(blocksPerDay / CAP)

for (let from = start, i = 0; from < latest; from += CH, i++) {
  const to = from + CH - 1n > latest ? latest : from + CH - 1n
  try {
    const logs = await client.getLogs({ address: POOL, fromBlock: from, toBlock: to, topics: [TOPIC] })
    covered += Number(to - from + 1n)
    for (const l of logs) {
      const body = l.data.slice(2)
      // amount0 is the first word, int256 (USDT side for this pool)
      let a0 = BigInt('0x' + body.slice(0, 64))
      if (a0 >= 1n << 255n) a0 -= 1n << 256n
      if (a0 < 0n) a0 = -a0
      volumeUsdt += a0
      swaps++
    }
  } catch {
    failed++
  }
  if (i % 20 === 0) process.stdout.write(`\r  chunk ${i}/${totalChunks}  swaps ${swaps}  vol $${(Number(volumeUsdt) / 10 ** usdtDec).toFixed(0)}   `)
}
console.log('')
console.log('')

const vol = Number(volumeUsdt) / 10 ** usdtDec
console.log(`  swaps counted        : ${swaps.toLocaleString()}`)
console.log(`  blocks covered       : ${covered.toLocaleString()} of ~${blocksPerDay.toLocaleString()} (${((covered / blocksPerDay) * 100).toFixed(1)}%)`)
console.log(`  failed chunks        : ${failed}`)
console.log(`  24h volume (USDT)    : $${vol.toLocaleString(undefined, { maximumFractionDigits: 0 })}`)
console.log('')

const TVL = 4245656 // measured earlier
const feeApr = ((vol * 0.0005 * 365) / TVL) * 100
console.log(`  pool TVL             : $${TVL.toLocaleString()}`)
console.log(`  fee APR at 0.05%     : ${feeApr.toFixed(2)}%`)
console.log('')
console.log(`  (if coverage is partial, scale up: ${(feeApr / (covered / blocksPerDay)).toFixed(2)}% at 100% coverage)`)
console.log('')

// ---------------------------------------------------------------- the actual question

console.log('=== 2% range on BNB/USDT ===')
console.log('')
const SIGMA_DAY = 0.04311
const SIGMA_YEAR = 0.824
const LVR = (365 * SIGMA_DAY ** 2) / 8 * 100
console.log(`  sigma_day WBNB/USDT   : ${(SIGMA_DAY * 100).toFixed(3)}%`)
console.log(`  LVR = 365*sigma^2/8   : ${LVR.toFixed(2)}%/yr`)
console.log(`  (cross-check from sigma_year ${(SIGMA_YEAR * 100).toFixed(1)}%: ${((SIGMA_YEAR ** 2) / 8 * 100).toFixed(2)}%/yr)`)
console.log('')

const w = 0.02
const tau = (w / SIGMA_DAY) ** 2
console.log(`  band +/-2%: E[time to exit] = (w/sigma)^2 = ${tau.toFixed(3)} days = ${(tau * 24).toFixed(1)} hours`)
console.log(`  => ${(365 / tau).toFixed(0)} rebalances per year, one every ${(tau * 24).toFixed(1)} h`)
console.log('')

// exact concentration and IL at edge
const lo = 1 - w, hi = 1 + w
const conc = 1 / (1 - Math.pow(lo / hi, 0.25))
const sqA = Math.sqrt(lo), sqB = Math.sqrt(hi)
const L = 1 / (2 - sqA - 1 / sqB)
const vEdge = L * (sqB - sqA)
const ilEdge = Math.abs(vEdge / (0.5 * (1 + hi)) - 1) * 100
console.log(`  concentration        : ${conc.toFixed(1)}x`)
console.log(`  IL at edge vs HODL   : ${ilEdge.toFixed(2)}%`)
console.log('')

console.log('  break-even (from the identity):  fee APR >= LVR / inRange')
for (const inR of [1.0, 0.9, 0.8, 0.6]) {
  console.log(`    in-range ${(inR * 100).toFixed(0).padStart(3)}%  ->  need ${(LVR / inR).toFixed(2).padStart(6)}%`)
}
console.log('')
console.log(`  pool actually pays   : ${feeApr.toFixed(2)}%  (measured above)`)
console.log('')
if (feeApr >= LVR) {
  console.log(`  VERDICT: fee APR ${feeApr.toFixed(2)}% >= LVR ${LVR.toFixed(2)}% - margin exists`)
} else {
  console.log(`  VERDICT: fee APR ${feeApr.toFixed(2)}% < LVR ${LVR.toFixed(2)}% - NEGATIVE before the bot`)
  console.log(`           a 2% band needs ${(LVR / 0.8).toFixed(1)}%, which is ${((LVR / 0.8) / feeApr).toFixed(1)}x what the pool pays`)
}
console.log('')

console.log('=== and the cost of running it at 2% ===')
const GAS = 0.0083
const SWAPFEE = 0.0005
const rebal = 365 / tau
console.log(`  ${rebal.toFixed(0)} rebalances/yr x (gas $${GAS} + swap 0.05% of half the position)`)
for (const cap of [700, 5000, 20000]) {
  const gasYr = rebal * GAS
  const swapYr = rebal * (cap / 2) * SWAPFEE
  console.log(`    on $${String(cap).padStart(5)}: gas $${gasYr.toFixed(0).padStart(5)} + swap fees $${swapYr.toFixed(0).padStart(5)} = $${(gasYr + swapYr).toFixed(0)}/yr (${(((gasYr + swapYr) / cap) * 100).toFixed(1)}% of capital)`)
}
console.log('')
console.log('  Note the swap fees DOMINATE gas at every size, because the rebalance')
console.log('  swaps half the position and pays the pool fee on it. A 2% band on a')
console.log('  4.31%/day pair re-centres ~1700 times a year, so that fee is paid')
console.log('  ~850 times on a half-position - i.e. ~42% of capital per year.')
const pct = rebal * 0.5 * SWAPFEE * 100
console.log(`  exact: ${rebal.toFixed(0)} x 0.5 x 0.05% = ${pct.toFixed(1)}% of capital per year in swap fees alone.`)
console.log('')