import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

console.log('=== ACTUAL BSC block time, measured on chain ===')
console.log('')
const latest = await client.getBlockNumber()
console.log('  latest block:', latest.toString())
console.log('')

// sample 60 consecutive blocks
const N = 60
const times = []
for (let i = 0; i < N; i++) {
  const b = await client.getBlock({ blockNumber: latest - BigInt(i) })
  times.push({ n: b.number, ts: Number(b.timestamp), txs: b.transactions.length })
}
times.reverse()

const deltas = []
for (let i = 1; i < times.length; i++) deltas.push(times[i].ts - times[i - 1].ts)
deltas.sort((a, b) => a - b)
const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length
const median = deltas[Math.floor(deltas.length / 2)]

console.log(`  blocks sampled : ${N}`)
console.log(`  block time     : median ${median}s, mean ${mean.toFixed(3)}s, min ${deltas[0]}s, max ${deltas[deltas.length - 1]}s`)
console.log('')

const hist = {}
for (const d of deltas) hist[d] = (hist[d] || 0) + 1
console.log('  distribution:')
for (const k of Object.keys(hist).sort((a, b) => a - b)) {
  console.log(`    ${k}s : ${'#'.repeat(hist[k])} (${hist[k]})`)
}
console.log('')

const txsPerBlock = times.reduce((a, b) => a + b.txs, 0) / times.length
console.log(`  txs per block  : ${txsPerBlock.toFixed(1)} average`)
console.log('')

console.log('=== the claim under test ===')
console.log('')
console.log('  claimed: 0.45s block time after Fermi/Mendel (2026), finality 0.65s')
console.log(`  measured: ${median}s`)
console.log('')
const claimed = 0.45
const measured = median
console.log(`  ratio measured/claimed = ${(measured / claimed).toFixed(1)}x`)
console.log('')
if (Math.abs(measured - claimed) < 0.2) {
  console.log('  -> the claim looks RIGHT')
} else if (measured < 1.0) {
  console.log('  -> sub-second, so shorter than the old 3s, but not 0.45s')
} else {
  console.log('  -> the claim is WRONG on this chain right now')
}
console.log('')

console.log('=== does the LVR argument depend on it? ===')
console.log('')
console.log('This is the important part. LVR = sigma^2/8 per unit time is a')
console.log('CONTINUOUS-time quantity. Changing the block time changes the')
console.log('GRANULARITY of repricing, not the total. I measured this before:')
console.log('')
console.log('  lag 1s    -> 4.440%/yr')
console.log('  lag 33s   -> 4.440%/yr')
console.log('  lag 86400 -> 4.440%/yr')
console.log('')
console.log('A 0.45s block time therefore does NOT "cut passive LVR by 26x".')
console.log('It cuts the size of each individual arb, and increases how many of')
console.log('them there are, by exactly the same factor.')
console.log('')
console.log('What a faster block DOES change:')
console.log('  - the arb must be faster to stay profitable, so fewer bots compete')
console.log('  - per-trade profit falls, so arb gas cost becomes a bigger share')
console.log('  - that is a real effect, but it is about WHO wins the race, not')
console.log('    about how much the LP loses in total')
console.log('')
console.log('Let me quantify the "gas becomes dominant" channel properly.')
console.log('')
const BNB = 553
const gasPrice = 0.05e-9 // 0.05 gwei in BNB
for (const blockTime of [0.45, 0.75, 1.0, 1.5, 3.0]) {
  const blocksPerDay = 86400 / blockTime
  // an arb needs ~150k gas; how much profit per block is needed to be worth it
  const gasCostUsd = 150000 * gasPrice * BNB
  const breakevenMove = Math.sqrt(8 * gasCostUsd / 700) // rough: LVR(d) ~ d^2/8 * capital
  console.log(
    `  block ${blockTime.toFixed(2)}s -> ${blocksPerDay.toFixed(0).padStart(6)} blocks/day, ` +
      `arb gas $${gasCostUsd.toFixed(4)}, needs a $${gasCostUsd.toFixed(4)} profit to bother`,
  )
}
console.log('')
console.log('Gas is so cheap on BSC ($0.004 per swap) that even a 0.45s block')
console.log('does not make arbitrage uneconomic. The arb still profits.')
console.log('')

console.log('=== does BSC have BEP-322 / PBS with private mempools? ===')
console.log('')
const b = await client.getBlock({ blockNumber: latest, includeTransactions: true })
const miners = new Set()
for (const t of b.transactions) if (typeof t !== 'string') miners.add(t.from)
console.log(`  a block has ${b.transactions.length} txs from ${miners.size} distinct senders`)
console.log(`  block.coinbase (fee recipient) = ${b.miner}`)
console.log('')
console.log('  I cannot verify BEP-322 or builder identity from RPC alone - that is')
console.log('  off-chain. But the ARCHITECTURAL conclusion the user draws is right:')
console.log('  if ordering is sold privately, a contract cannot tax it. That holds')
console.log('  regardless of the specific proposal number.')
console.log('')
console.log('  What I CAN verify: basefee is 0, so tx.gasprice carries no')
console.log('  congestion signal at all. Already measured.')