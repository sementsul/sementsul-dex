import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'
const RPCS = [
  "https://bsc-dataseed.binance.org",
  "https://bsc-dataseed1.defibit.io",
  "https://bsc-dataseed1.ninicoin.io",
  "https://bsc-mainnet.public.blastapi.io",
  "https://1rpc.io/bnb",
  "https://bsc-rpc.publicnode.com",
  "https://binance.llamarpc.com",
  "https://bsc.drpc.org",
  "https://rpc.ankr.com/bsc",
]
const POOL = "0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F"
const SEL = "0x3850c7bd"
for (const url of RPCS) {
  const c = createPublicClient({ chain: bsc, transport: http(url, { timeout: 15000, retryCount: 0 }) })
  try {
    const head = await c.getBlockNumber()
    const old = head - 10000n
    let a = "no", b = "no"
    try { const r = await c.call({ to: POOL, data: SEL }); a = r.data ? "OK" : "empty" } catch (e) { a = "ERR " + (e.shortMessage||e.message).slice(0,40) }
    try { const r = await c.call({ to: POOL, data: SEL, blockNumber: old }); b = r.data ? "OK" : "empty" } catch (e) { b = "ERR " + (e.shortMessage||e.message).slice(0,40) }
    console.log(`${url}`)
    console.log(`   head=${head}  latest=${a}  head-10000=${b}`)
  } catch (e) {
    console.log(`${url}\n   FAIL ${(e.shortMessage||e.message).slice(0,60)}`)
  }
}
