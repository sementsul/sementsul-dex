import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })
const PYTH = '0x4D7E825f80bDf85e913E0DD2A2D54927e9dE1594'

// Confirm the feed ID against Pyth's own registry, so a stale answer cannot be
// blamed on me using the wrong ID.
console.log('=== A. what does Pyth Hermes say the BNB/USD id and price are? ===')
console.log('')
const res = await fetch(
  'https://hermes.pyth.network/v2/price_feeds?query=BNB%2FUSD&asset_type=crypto',
)
const feeds = await res.json()
for (const f of feeds) {
  const attrs = f.attributes || {}
  console.log(`  id     : ${f.id}`)
  console.log(`  symbol : ${attrs.symbol}   (${attrs.asset_type})`)
}
console.log('')

const targetId = '2f95862b045670cd22bee3114c39763a4a08beeb663b145d283c31d7d1101c4f'
const match = feeds.find((f) => f.id.replace(/^0x/, '') === targetId)
console.log(`  my id used ${targetId}`)
console.log(`  matches registry: ${match ? 'YES -> ' + match.attributes.symbol : 'NO'}`)
console.log('')

// Hermes latest price + how often it updates
console.log('=== B. Hermes latest price and update cadence ===')
console.log('')
const upd = await fetch(
  `https://hermes.pyth.network/v2/updates/price/latest?ids[]=0x${targetId}&encoding=hex`,
)
const uj = await upd.json()
const parsed = uj.parsed?.[0]?.price
if (parsed) {
  const real = Number(parsed.price) * 10 ** Number(parsed.expo)
  const conf = Number(parsed.conf) * 10 ** Number(parsed.expo)
  console.log(`  Hermes BNB/USD price : ${real.toFixed(4)}`)
  console.log(`  conf                 : ${conf.toFixed(4)} (${((conf / real) * 100).toFixed(4)}%)`)
  console.log(`  publish_time         : ${new Date(Number(parsed.publish_time) * 1000).toISOString()}`)
  console.log(`  age                  : ${Math.floor(Date.now() / 1000) - Number(parsed.publish_time)}s`)
}
console.log('')

console.log('=== C. the on-chain BSC copy, again, side by side ===')
console.log('')
const ABI = [{
  name: 'getPriceUnsafe', type: 'function', stateMutability: 'view',
  inputs: [{ name: 'id', type: 'bytes32' }],
  outputs: [{ name: 'price', type: 'tuple', components: [
    { name: 'price', type: 'int64' }, { name: 'conf', type: 'uint64' },
    { name: 'expo', type: 'int32' }, { name: 'publishTime', type: 'uint256' }] }],
}]
const onchain = await client.readContract({
  address: PYTH, abi: ABI, functionName: 'getPriceUnsafe', args: [`0x${targetId}`],
})
const onchainReal = Number(onchain.price) * 10 ** Number(onchain.expo)
const onchainAge = Math.floor(Date.now() / 1000) - Number(onchain.publishTime)

// live binance price for ground truth
const bin = await (await fetch('https://api.binance.com/api/v3/ticker/price?symbol=BNBUSDT')).json()
const live = parseFloat(bin.price)

console.log(`  Binance live         : $${live.toFixed(4)}`)
console.log(`  Pyth (on-chain, BSC) : $${onchainReal.toFixed(4)}   age ${onchainAge}s (${(onchainAge / 86400).toFixed(1)} days)`)
console.log(`  Pyth (Hermes, now)   : $${parsed ? (Number(parsed.price) * 10 ** Number(parsed.expo)).toFixed(4) : 'n/a'}`)
console.log('')
const staleErr = (onchainReal / live - 1) * 100
console.log(`  on-chain error vs live: ${staleErr.toFixed(2)}%`)
console.log('')

console.log('=== D. what an oracle-anchored pool would do with that price ===')
console.log('')
console.log(`If the pool anchors BNB at $${onchainReal.toFixed(2)} while the market is $${live.toFixed(2)}:`)
console.log('')
console.log('  the pool thinks BNB is worth MORE than it is by ' + staleErr.toFixed(1) + '%')
console.log('  so it will BUY BNB from anyone at ' + onchainReal.toFixed(2) + ' and pay')
console.log('  over the market. Every seller sends BNB, takes USDT.')
console.log('')
const cap = 700
console.log(`  on $${cap} of capital the pool loses ${staleErr.toFixed(1)}% of its USDT side`)
console.log(`  in the first transaction: ~$${((cap * Math.abs(staleErr)) / 100 / 2).toFixed(2)}`)
console.log('')
console.log('  and it keeps losing until the oracle catches up or the USDT runs out.')
console.log('')
console.log('THIS IS THE WHOLE PROBLEM WITH PULL ORACLES:')
console.log('  a pull oracle is not a price feed, it is a TRANSPORT.')
console.log('  Somebody must push the signed update on-chain. If nobody does, the')
console.log('  contract reads whatever was last pushed - here, 20 days old.')
console.log('')
console.log('  The proposal says "sub-second Pyth updates on BSC". Measured: 20 days.')
console.log('  That is not a tuning issue, it is the difference between working and')
console.log('  not working.')