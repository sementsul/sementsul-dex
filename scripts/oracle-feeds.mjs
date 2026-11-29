import { createPublicClient, http, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const ABI = [
  { name: 'latestRoundData', type: 'function', stateMutability: 'view',
    inputs: [], outputs: [
      { name: 'roundId', type: 'uint80' }, { name: 'answer', type: 'int256' },
      { name: 'startedAt', type: 'uint256' }, { name: 'updatedAt', type: 'uint256' },
      { name: 'answeredInRound', type: 'uint80' }] },
  { name: 'decimals', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { name: 'description', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
]

// Chainlink BSC feeds (mainnet). Addresses from the Chainlink data-feeds registry.
const FEEDS = {
  'BTC/USD': '0x264990fbd0A4796A3E3d8E37C4d5F87a3aCa5Ebf',
  'BNB/USD': '0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE',
  'ETH/USD': '0x9ef1B8c0E4F7dc8bF5719Ea496883DC6401d5b2e',
  'USDT/USD': '0xB97Ad0E74fa7d920791E90258A6E2085088b4320',
}

console.log('=== does BSC have the feeds we would need? ===')
console.log('')
const got = {}
for (const [name, addr] of Object.entries(FEEDS)) {
  try {
    const [desc, dec, round] = await Promise.all([
      client.readContract({ address: addr, abi: ABI, functionName: 'description' }),
      client.readContract({ address: addr, abi: ABI, functionName: 'decimals' }),
      client.readContract({ address: addr, abi: ABI, functionName: 'latestRoundData' }),
    ])
    const price = Number(formatUnits(round[1], dec))
    const ageMin = (Date.now() / 1000 - Number(round[3])) / 60
    got[name] = { price, dec, desc }
    console.log(`  ${name.padEnd(9)} OK  ${desc.padEnd(10)} price ${price.toFixed(2).padStart(10)}  updated ${ageMin.toFixed(1)} min ago`)
  } catch (e) {
    console.log(`  ${name.padEnd(9)} FAIL  ${e.shortMessage || e.message}`)
  }
}
console.log('')

// can we derive BTC/BNB from two USD feeds?
if (got['BTC/USD'] && got['BNB/USD']) {
  const derived = got['BTC/USD'].price / got['BNB/USD'].price
  console.log('=== deriving BTC/BNB from two USD feeds ===')
  console.log(`  BTC/USD / BNB/USD = ${derived.toFixed(4)} BNB per BTC`)
  console.log('  This is exactly the pair we need, and it needs no dedicated feed.')
  console.log('')
}

// compare to the on-chain pool price
const POOL = '0x6bbc40579ad1BBD243895cA0ACB086BB6300d636' // Pancake BTCB/WBNB 0.05%
const SLOT0 = [{ name: 'slot0', type: 'function', stateMutability: 'view', inputs: [],
  outputs: [{ name: 'sqrtPriceX96', type: 'uint160' }, { name: 'tick', type: 'int24' },
    { name: 'observationIndex', type: 'uint16' }, { name: 'observationCardinality', type: 'uint16' },
    { name: 'observationCardinalityNext', type: 'uint16' }, { name: 'feeProtocol', type: 'uint8' },
    { name: 'unlocked', type: 'bool' }] }]

try {
  const s = await client.readContract({ address: POOL, abi: SLOT0, functionName: 'slot0' })
  const sq = Number(s[0]) / 2 ** 96
  // token0 = BTCB (18 dec), token1 = WBNB (18 dec)
  const poolPrice = sq * sq // WBNB per BTCB
  console.log('=== on-chain price vs oracle-derived price ===')
  console.log(`  Pancake BTCB/WBNB 0.05% pool : ${poolPrice.toFixed(4)} WBNB per BTCB`)
  if (got['BTC/USD'] && got['BNB/USD']) {
    const derived = got['BTC/USD'].price / got['BNB/USD'].price
    const gap = (poolPrice / derived - 1) * 100
    console.log(`  oracle-derived               : ${derived.toFixed(4)} WBNB per BTCB`)
    console.log(`  gap                          : ${gap.toFixed(4)}%`)
  }
} catch (e) {
  console.log('  pool read failed:', e.shortMessage || e.message)
}
console.log('')
console.log('=== also check: what is the oracle update cadence? ===')
console.log('Reading the last few rounds to see how often it actually moves:')
for (const name of ['BTC/USD', 'BNB/USD']) {
  if (!got[name]) continue
  const addr = FEEDS[name]
  const dec = got[name].dec
  try {
    const round = await client.readContract({ address: addr, abi: ABI, functionName: 'latestRoundData' })
    console.log(`  ${name}: current round ${round[0]}, updated ${new Date(Number(round[3]) * 1000).toISOString()}`)
    const now = Math.floor(Date.now() / 1000)
    console.log(`         age = ${((now - Number(round[3])) / 60).toFixed(1)} min`)
  } catch (e) { /* ignore */ }
}