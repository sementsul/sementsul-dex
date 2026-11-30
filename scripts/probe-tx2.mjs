import { createPublicClient, http, keccak256, toHex } from 'viem'
import { bsc } from 'viem/chains'
const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 20000, retryCount: 0 }) })
const POOL = '0x37c7702b589c69d1e4f4ad32e19f372ed6780278'
const TX = '0x593668017a98a61b655cb1d2ed8e6b49eb01dd415590089ca57d2e5e955b8502'
const r = await c.getTransactionReceipt({ hash: TX })
console.log('block', r.blockNumber, 'status', r.status, 'logs', r.logs.length)
console.log('')
const sig7 = 'Swap(address,address,int256,int256,uint160,uint128,int24)'
const sig9 = 'Swap(address,address,int256,int256,uint160,uint128,int24,uint128,uint128)'
const h7 = keccak256(toHex(sig7)).toLowerCase()
const h9 = keccak256(toHex(sig9)).toLowerCase()
console.log('expected topic0 7-field:', h7)
console.log('expected topic0 9-field:', h9)
console.log('')
for (const l of r.logs) {
  const mine = l.address.toLowerCase() === POOL
  console.log(`${mine ? '>>>' : '   '} addr ${l.address.slice(0,12)} topic0 ${l.topic0}`)
  console.log(`      match7=${l.topic0.toLowerCase()===h7} match9=${l.topic0.toLowerCase()===h9} topics=${l.topics.length} dataBytes=${(l.data.length-2)/2}`)
}
console.log('')
const mine = r.logs.filter(l => l.address.toLowerCase() === POOL)
console.log('pool log count:', mine.length)
if (mine.length) {
  const l = mine[0]
  console.log('topics:')
  l.topics.forEach((t,i)=>console.log(`  [${i}] ${t}`))
  console.log('data:', l.data)
}
