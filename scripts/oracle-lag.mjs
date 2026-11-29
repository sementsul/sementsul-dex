import { createPublicClient, http, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const ABI = [
  { name: 'latestRoundData', type: 'function', stateMutability: 'view', inputs: [],
    outputs: [{ name: 'roundId', type: 'uint80' }, { name: 'answer', type: 'int256' },
      { name: 'startedAt', type: 'uint256' }, { name: 'updatedAt', type: 'uint256' },
      { name: 'answeredInRound', type: 'uint80' }] },
  { name: 'getRoundData', type: 'function', stateMutability: 'view',
    inputs: [{ name: '_roundId', type: 'uint80' }],
    outputs: [{ name: 'roundId', type: 'uint80' }, { name: 'answer', type: 'int256' },
      { name: 'startedAt', type: 'uint256' }, { name: 'updatedAt', type: 'uint256' },
      { name: 'answeredInRound', type: 'uint80' }] },
  { name: 'decimals', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
]

const FEEDS = {
  'BTC/USD': '0x264990fbd0A4796A3E3d8E37C4d5F87a3aCa5Ebf',
  'BNB/USD': '0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE',
}

console.log('=== how often does Chainlink actually update on BSC? ===')
console.log('')
console.log('This sets the floor on oracle lag: the pool cannot be fresher than the')
console.log('feed. If the feed updates hourly, an oracle-pegged pool is an hour')
console.log('stale and is picked clean exactly like a normal pool.')
console.log('')

for (const [name, addr] of Object.entries(FEEDS)) {
  const dec = await client.readContract({ address: addr, abi: ABI, functionName: 'decimals' })
  const latest = await client.readContract({ address: addr, abi: ABI, functionName: 'latestRoundData' })
  const latestId = latest[0]

  const times = []
  const prices = []
  for (let i = 0; i < 40; i++) {
    try {
      const r = await client.readContract({
        address: addr, abi: ABI, functionName: 'getRoundData',
        args: [latestId - BigInt(i)],
      })
      if (Number(r[1]) <= 0) continue
      times.push(Number(r[3]))
      prices.push(Number(formatUnits(r[1], dec)))
    } catch { break }
  }

  const gaps = []
  for (let i = 1; i < times.length; i++) {
    const d = times[i - 1] - times[i]
    if (d > 0) gaps.push(d)
  }
  gaps.sort((a, b) => a - b)
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length
  const median = gaps[Math.floor(gaps.length / 2)]

  // how big are the moves between updates
  const moves = []
  for (let i = 1; i < prices.length; i++) moves.push(Math.abs(prices[i - 1] / prices[i] - 1))
  moves.sort((a, b) => a - b)
  const meanMove = moves.reduce((a, b) => a + b, 0) / moves.length

  console.log(`${name}  (${times.length} rounds read)`)
  console.log(`  update interval: median ${median.toFixed(0)}s, mean ${mean.toFixed(0)}s, min ${gaps[0].toFixed(0)}s, max ${gaps[gaps.length - 1].toFixed(0)}s`)
  console.log(`  move per update: mean ${(meanMove * 100).toFixed(3)}%, median ${(moves[Math.floor(moves.length / 2)] * 100).toFixed(3)}%`)
  console.log('')
}

// ============================================================ CEX gap

console.log('=== Chainlink vs the real CEX price, right now ===')
console.log('')
async function binance(sym) {
  const r = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${sym}`)
  const j = await r.json()
  return parseFloat(j.price)
}
const btcCex = await binance('BTCUSDT')
const bnbCex = await binance('BNBUSDT')
const btcUsd = await client.readContract({ address: FEEDS['BTC/USD'], abi: ABI, functionName: 'latestRoundData' })
const bnbUsd = await client.readContract({ address: FEEDS['BNB/USD'], abi: ABI, functionName: 'latestRoundData' })
const btcOracle = Number(formatUnits(btcUsd[1], 8))
const bnbOracle = Number(formatUnits(bnbUsd[1], 8))

console.log(`  BTC/USDT binance ${btcCex.toFixed(2)}   chainlink ${btcOracle.toFixed(2)}   gap ${((btcOracle / btcCex - 1) * 100).toFixed(4)}%`)
console.log(`  BNB/USDT binance ${bnbCex.toFixed(2)}   chainlink ${bnbOracle.toFixed(2)}   gap ${((bnbOracle / bnbCex - 1) * 100).toFixed(4)}%`)
console.log('')
const ratioCex = btcCex / bnbCex
const ratioOracle = btcOracle / bnbOracle
console.log(`  BTC/BNB from binance  : ${ratioCex.toFixed(4)}`)
console.log(`  BTC/BNB from oracles  : ${ratioOracle.toFixed(4)}`)
console.log(`  gap                   : ${((ratioOracle / ratioCex - 1) * 100).toFixed(4)}%`)
console.log('')
console.log('That gap is the residual edge an arbitrageur keeps even against a')
console.log('perfectly oracle-pegged pool. Compare it to the fee we would charge.')
console.log('')

// pool price again for context
const POOL = '0x6bbc40579ad1BBD243895cA0ACB086BB6300d636'
const SLOT0 = [{ name: 'slot0', type: 'function', stateMutability: 'view', inputs: [],
  outputs: [{ name: 'sqrtPriceX96', type: 'uint160' }, { name: 'tick', type: 'int24' },
    { name: 'observationIndex', type: 'uint16' }, { name: 'observationCardinality', type: 'uint16' },
    { name: 'observationCardinalityNext', type: 'uint16' }, { name: 'feeProtocol', type: 'uint8' },
    { name: 'unlocked', type: 'bool' }] }]
const s = await client.readContract({ address: POOL, abi: SLOT0, functionName: 'slot0' })
const sq = Number(s[0]) / 2 ** 96
const poolP = sq * sq
console.log(`  Pancake BTCB/WBNB pool : ${poolP.toFixed(4)}`)
console.log(`  vs binance ratio       : ${((poolP / ratioCex - 1) * 100).toFixed(4)}%`)
console.log(`  vs oracle ratio        : ${((poolP / ratioOracle - 1) * 100).toFixed(4)}%`)
console.log('')