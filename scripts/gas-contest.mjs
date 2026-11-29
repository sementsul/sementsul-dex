import { createPublicClient, http, formatEther } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

console.log('=== 1. what does a real swap actually cost in gas on BSC? ===')
console.log('')

// Pancake Smart Router v3 - find real swaps and read their gasUsed
const ROUTERS = new Set([
  '0x13f4EA83D0bd40E75C8222255bc855a974568Dd4'.toLowerCase(), // Pancake Smart Router
  '0x1b81D678ffb9C0263b24A97847620C99d213eB14'.toLowerCase(), // Pancake SwapRouter v3
])

const latest = await client.getBlockNumber()
const found = []
// scan a handful of blocks for router calls
for (let i = 0; i < 12 && found.length < 12; i++) {
  const b = await client.getBlock({ blockNumber: latest - BigInt(i), includeTransactions: true })
  for (const t of b.transactions) {
    if (typeof t === 'string') continue
    if (!t.to || !ROUTERS.has(t.to.toLowerCase())) continue
    if (found.length >= 12) break
    found.push(t)
  }
}

let gasSum = 0n
let n = 0
const gasSamples = []
for (const t of found) {
  try {
    const r = await client.getTransactionReceipt({ hash: t.hash })
    if (r.status !== 'success') continue
    gasSamples.push(Number(r.gasUsed))
    gasSum += r.gasUsed
    n++
  } catch { /* skip */ }
}

console.log(`  sampled ${n} successful router transactions`)
if (n) {
  gasSamples.sort((a, b) => a - b)
  const mean = gasSamples.reduce((a, b) => a + b, 0) / n
  console.log(`  gasUsed: median ${gasSamples[Math.floor(n / 2)].toLocaleString()}, mean ${Math.round(mean).toLocaleString()}, min ${gasSamples[0].toLocaleString()}, max ${gasSamples[n - 1].toLocaleString()}`)
}
console.log('')

// price it
const bnbPrice = parseFloat((await (await fetch('https://api.binance.com/api/v3/ticker/price?symbol=BNBUSDT')).json()).price)
const medGas = gasSamples.length ? gasSamples[Math.floor(gasSamples.length / 2)] : 150000
const gp = Number((await client.getGasPrice()))
console.log(`  BNB price      : $${bnbPrice.toFixed(2)}`)
console.log(`  gasPrice now   : ${(gp / 1e9).toFixed(4)} gwei`)
const gasCostUsd = (medGas * gp) / 1e18 * bnbPrice
console.log(`  cost per swap  : ${medGas.toLocaleString()} gas x ${(gp / 1e9).toFixed(4)} gwei = $${gasCostUsd.toFixed(5)}`)
console.log('')

console.log('=== 2. our own pool: what is fee income PER SWAP? ===')
console.log('')
const SWAPS = 81
const HOURS = 16.6
const TURNOVER = 1297.45
const FEES = 0.6487
const perSwapVol = TURNOVER / SWAPS
const perSwapFee = FEES / SWAPS
console.log(`  measured: ${SWAPS} swaps, ${HOURS}h, turnover $${TURNOVER}, fees $${FEES}`)
console.log(`  per swap: volume $${perSwapVol.toFixed(2)}, fee income $${perSwapFee.toFixed(4)}`)
console.log('')
const ratio = (gasCostUsd / perSwapFee) * 100
console.log(`  gas per swap / fee income per swap = ${ratio.toFixed(1)}%`)
console.log('')
if (gasCostUsd > perSwapFee) {
  console.log('  -> GAS COSTS MORE THAN THE FEE EARNED. Refunding it is pure loss.')
} else {
  console.log(`  -> gas is ${ratio.toFixed(0)}% of the fee. A full refund gives away ${ratio.toFixed(0)}% of income.`)
}
console.log('')

console.log('=== 3. if we refund gas, how much volume growth is needed to break even? ===')
console.log('')
console.log('  Refund model: we pay the user\'s gas. Income per swap is unchanged,')
console.log('  so net per swap = fee - gas. We need MORE swaps to cover the gap.')
console.log('')
const netPerSwap = perSwapFee - gasCostUsd
console.log(`  fee per swap  : $${perSwapFee.toFixed(4)}`)
console.log(`  gas per swap  : $${gasCostUsd.toFixed(4)}`)
console.log(`  net per swap  : $${netPerSwap.toFixed(4)}  (${netPerSwap > 0 ? 'still positive' : 'NEGATIVE'})`)
console.log('')
if (netPerSwap > 0) {
  const need = perSwapFee / netPerSwap
  console.log(`  to earn the same total with refunds, volume must grow ${need.toFixed(2)}x`)
  console.log(`  i.e. from ${SWAPS} swaps/16.6h to ~${Math.round(SWAPS * need)} swaps in the same time`)
  console.log('')
  console.log('  Is that plausible? Gas is $0.004 against slippage on a $16 order')
  const slip = (perSwapVol / 2223) * 1 // % impact at our depth
  console.log(`  in our pool: ${slip.toFixed(2)}% = $${((slip / 100) * perSwapVol).toFixed(3)} per swap.`)
  console.log(`  Slippage is ${(slip / 100 * perSwapVol / gasCostUsd).toFixed(0)}x the gas cost.`)
  console.log('  Users do not avoid us because of gas. They avoid us because of depth.')
} else {
  console.log('  Refunding makes every swap loss-making. Volume growth cannot fix a')
  console.log('  negative margin - it multiplies the loss.')
}
console.log('')

console.log('=== 4. can bots be made to COMPETE on gas, and does the pool gain? ===')
console.log('')
const b = await client.getBlock({ blockNumber: latest, includeTransactions: true })
const prices = b.transactions.filter((t) => typeof t !== 'string').map((t) => Number(t.gasPrice ?? 0n))
prices.sort((a, b2) => a - b2)
console.log(`  baseFeePerGas in this block : ${b.baseFeePerGas}  <- zero, so no priority auction`)
console.log(`  gasPrice median             : ${(prices[Math.floor(prices.length / 2)] / 1e9).toFixed(4)} gwei`)
console.log(`  gasPrice p90                : ${(prices[Math.floor(prices.length * 0.9)] / 1e9).toFixed(4)} gwei`)
console.log(`  gasPrice max                : ${(prices[prices.length - 1] / 1e9).toFixed(2)} gwei`)
console.log('')
console.log('  There IS a spread between median and max, so bots do bid up. But:')
console.log('')
const med = prices[Math.floor(prices.length / 2)]
const max = prices[prices.length - 1]
const delta = max - med
const poolShare = (delta * BigInt(medGas)) / 1n
console.log(`  the extra a top bidder pays vs median, on ${medGas.toLocaleString()} gas:`)
console.log(`    ${(Number(delta) / 1e9).toFixed(2)} gwei x ${medGas.toLocaleString()} = ${formatEther(poolShare)} BNB = $${(Number(formatEther(poolShare)) * bnbPrice).toFixed(4)}`)
console.log('')
console.log('  That money goes to the VALIDATOR, not to us. A pool contract cannot')
console.log('  intercept it: gas is charged to msg.sender and paid to coinbase.')
console.log('  The only way to capture it is for the trader to pay US instead of')
console.log('  the validator - and they have no reason to unless we gate access,')
console.log('  which requires ordering control we do not have on BSC.')
console.log('')
console.log('  And the amount is negligible anyway: cents per block, and blocks')
console.log('  come 192,000 times a day only because almost none of them touch us.')