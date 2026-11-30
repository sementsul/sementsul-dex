import { createPublicClient, http, keccak256, toHex } from 'viem'
import { bsc } from 'viem/chains'
const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })
const POOL = '0x37c7702b589c69d1e4f4ad32e19f372ed6780278'
const tx = '0x593668017a98a61b655cb1d2ed8e6b49eb01dd415590089ca57d2e5e955b8502'
const r = await c.getTransactionReceipt({ hash: tx })
console.log('tx status:', r.status, 'block', r.blockNumber, 'logs', r.logs.length)
console.log('')
const sig7 = 'Swap(address,address,int256,int256,uint160,uint128,int24)'
const sig9 = 'Swap(address,address,int256,int256,uint160,uint128,int24,uint128,uint128)'
console.log('topic0 for 7-field:', keccak256(toHex(sig7)))
console.log('topic0 for 9-field:', keccak256(toHex(sig9)))
console.log('')
console.log('logs emitted by the POOL:')
for (const l of r.logs) {
  if (l.address.toLowerCase() !== POOL) continue
  console.log(`  topic0 ${l.topic0}`)
  console.log(`    topics ${l.topics.length}, data bytes ${(l.data.length-2)/2}`)
}
console.log('')
console.log('all log addresses in this tx:')
const addrs = [...new Set(r.logs.map(l=>l.address.toLowerCase()))]
for (const a of addrs) console.log('  ', a)
