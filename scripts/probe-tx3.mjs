import { createPublicClient, http, keccak256, toHex } from 'viem'
import { bsc } from 'viem/chains'
const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 20000, retryCount: 0 }) })
const POOL = '0x37c7702b589c69d1e4f4ad32e19f372ed6780278'
const TX = '0x593668017a98a61b655cb1d2ed8e6b49eb01dd415590089ca57d2e5e955b8502'
const r = await c.getTransactionReceipt({ hash: TX })
const sig7 = 'Swap(address,address,int256,int256,uint160,uint128,int24)'
const sig9 = 'Swap(address,address,int256,int256,uint160,uint128,int24,uint128,uint128)'
const h7 = keccak256(toHex(sig7)).toLowerCase()
const h9 = keccak256(toHex(sig9)).toLowerCase()
console.log('h7', h7)
console.log('h9', h9)
console.log('')
for (const l of r.logs) {
  const mine = l.address.toLowerCase() === POOL
  console.log(`${mine ? '>>>' : '   '} ${l.address}`)
  l.topics.forEach((t,i)=>console.log(`      [${i}] ${t}`))
  console.log(`      data ${l.data.slice(0,130)}...`)
  const t0 = (l.topics[0]||'').toLowerCase()
  console.log(`      match7=${t0===h7} match9=${t0===h9}`)
}
