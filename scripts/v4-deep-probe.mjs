// PositionManager and UniversalRouter have code at the canonical v4 addresses,
// but PoolManager does not. Verify whether those are real v4 contracts.
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

async function tryCall(to, sig, label) {
  try {
    const r = await client.call({ to, data: sig })
    console.log(`  ${label.padEnd(30)} OK  ${r.data?.slice(0, 66)}`)
    return r.data
  } catch (e) {
    console.log(`  ${label.padEnd(30)} revert  ${(e.shortMessage || e.message).slice(0, 50)}`)
    return null
  }
}

const PM_IMPL = '0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e'
console.log('=== PositionManager at canonical v4 address ===')
console.log(`  address ${PM_IMPL}`)
// v4 PositionManager exposes poolManager() and permit2()
await tryCall(PM_IMPL, '0xdc4c90d3', 'poolManager()')     // poolManager()
await tryCall(PM_IMPL, '0x12210e8a', 'permit2()')        // permit2()
await tryCall(PM_IMPL, '0x1f9e9b1d', 'positionManager salt?')
await tryCall(PM_IMPL, '0x8da5cb5b', 'owner()')

// read the first bytes of bytecode to see if it looks like a proxy
const code = await client.getCode({ address: PM_IMPL })
console.log(`  bytecode size ${(code.length - 2) / 2} bytes`)
console.log(`  first 40 bytes: ${code.slice(0, 82)}`)
const looksProxy = /363d3d373d3d3d363d73/i.test(code.slice(0, 200))
console.log(`  looks like EIP-1167 minimal proxy: ${looksProxy}`)

// extract the embedded implementation address from a minimal proxy
const m = code.match(/363d3d373d3d3d363d73([0-9a-f]{40})5af43d82803e903d91602b57fd5bf3/i)
if (m) {
  console.log(`  proxy target: 0x${m[1]}`)
  const tcode = await client.getCode({ address: '0x' + m[1] })
  console.log(`  target code size: ${tcode && tcode !== '0x' ? (tcode.length - 2) / 2 : 0} bytes`)
}

console.log('')
console.log('=== UniversalRouter at canonical v4 address ===')
const UR = '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af'
const ucode = await client.getCode({ address: UR })
console.log(`  bytecode size ${(ucode.length - 2) / 2} bytes`)
await tryCall(UR, '0x8da5cb5b', 'owner()')

console.log('')
console.log('=== CONCLUSION LOGIC ===')
console.log('  PositionManager alone is useless: it stores positions and')
console.log('  calls poolManager(). Without a PoolManager there are no pools.')
console.log('  If poolManager() on the canonical PositionManager reverts or')
console.log('  returns an address with no code, v4 is NOT usable on BSC.')