import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'
const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const RPCS = ['https://bsc-dataseed.binance.org','https://bsc-dataseed1.defibit.io','https://1rpc.io/bnb','https://bsc-mainnet.public.blastapi.io','https://bsc-rpc.publicnode.com']
const latest = 136571292n
for (const url of RPCS) {
  const c = createPublicClient({ chain: bsc, transport: http(url, { timeout: 25000, retryCount: 0 }) })
  for (const r of [5000n, 1000n, 100n]) {
    try {
      const l = await c.getLogs({ address: POOL, fromBlock: latest-r, toBlock: latest })
      console.log(`OK   ${url}  range=${r}  logs=${l.length}`); break
    } catch (e) {
      console.log(`FAIL ${url}  range=${r}  ${(e.shortMessage||e.message||'').slice(0,80).replace(/\n/g,' ')}`)
    }
  }
}
