// Is Uniswap v4 actually deployed on BSC? Check the canonical addresses.
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

// Canonical Uniswap v4 addresses (CREATE2, same on every chain)
const CANDIDATES = {
  PoolManager: '0x000000000004444c5dc75cB358380D2e3dE08A90',
  PositionManager: '0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e',
  UniversalRouter: '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af',
  Permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
  StateView: '0x7fFE42C4a5DeE5e2453067987b2b6E8c20b7CC25',
  Quoter: '0x52F0E24D1c21C8A0cB1e5a5dD6198556BD9E1206',
  // v3 reference points, to confirm RPC is fine
  PancakeV3Factory: '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865',
}

console.log('=== BSC CHAIN 56: is v4 there? ===')
console.log('')
for (const [name, addr] of Object.entries(CANDIDATES)) {
  try {
    const code = await client.getCode({ address: addr })
    const has = code && code !== '0x'
    const size = has ? (code.length - 2) / 2 : 0
    console.log(`  ${name.padEnd(18)} ${addr}  ${has ? `CODE ${size} bytes` : 'NO CODE'}`)
  } catch (e) {
    console.log(`  ${name.padEnd(18)} ${addr}  ERROR ${e.message.slice(0, 40)}`)
  }
}

console.log('')
console.log('=== v4 POOLMANAGER PROBE (if present) ===')
const PM = CANDIDATES.PoolManager
try {
  const code = await client.getCode({ address: PM })
  if (code && code !== '0x') {
    // PoolManager has a protocolFeeController() getter and owner()
    const sel = {
      owner: '0x8da5cb5b',
      protocolFeeController: '0x95dd4b84',
    }
    for (const [fn, s] of Object.entries(sel)) {
      try {
        const r = await client.call({ to: PM, data: s })
        console.log(`  ${fn}: ${r.data}`)
      } catch (e) {
        console.log(`  ${fn}: revert/absent`)
      }
    }
  } else {
    console.log('  PoolManager not deployed at the canonical address on BSC.')
  }
} catch (e) {
  console.log('  probe failed:', e.message.slice(0, 60))
}

console.log('')
console.log('=== WHAT THIS MEANS ===')
console.log('  If PoolManager has no code on BSC, then "make a Uniswap v4 pool"')
console.log('  cannot mean deploying onto the official v4. It would mean')
console.log('  deploying our OWN v4-style PoolManager — which is a different,')
console.log('  much larger project than a v3 factory.')