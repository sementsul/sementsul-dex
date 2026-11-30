import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'
const TX = '0x593668017a98a61b655cb1d2ed8e6b49eb01dd415590089ca57d2e5e955b8502'
const RPCS = [
  'https://bsc-dataseed.binance.org',
  'https://bsc-dataseed1.defibit.io',
  'https://bsc-dataseed1.ninicoin.io',
  'https://binance.llamarpc.com',
  'https://bsc.drpc.org',
  'https://bsc-mainnet.public.blastapi.io',
  'https://1rpc.io/bnb',
  'https://bsc.blockrazor.xyz',
  'https://rpc.ankr.com/bsc',
]
for (const url of RPCS) {
  try {
    const c = createPublicClient({ chain: bsc, transport: http(url, { timeout: 15000, retryCount: 0 }) })
    const r = await c.getTransactionReceipt({ hash: TX })
    const poolLogs = r.logs.filter(l => l.address.toLowerCase() === '0x37c7702b589c69d1e4f4ad32e19f372ed6780278')
    console.log(`OK   ${url}  logs=${r.logs.length} poolLogs=${poolLogs.length}`)
  } catch (e) {
    console.log(`FAIL ${url}  ${(e.shortMessage || e.message).slice(0, 60)}`)
  }
}
