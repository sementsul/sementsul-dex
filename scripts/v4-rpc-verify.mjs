// Verify PoolManager bytecode absence across several RPCs. A single
// node returning 0x could be a pruned/broken node; several agreeing is real.
const RPCS = [
  'https://bsc-rpc.publicnode.com',
  'https://bsc-dataseed.binance.org',
  'https://bsc-dataseed1.defibit.io',
  'https://bsc-dataseed1.ninicoin.io',
  'https://rpc.ankr.com/bsc',
]

const PM = '0x000000000004444c5dc75cB358380D2e3dE08A90'
const POSM = '0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c' // control: must have code

async function getCode(rpc, addr) {
  const r = await fetch(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getCode', params: [addr, 'latest'] }),
    signal: AbortSignal.timeout(20_000),
  })
  const j = await r.json()
  if (j.error) throw new Error(j.error.message)
  return j.result
}

console.log('=== eth_getCode across RPCs ===')
console.log('')
console.log('  RPC                              PoolManager   PositionManager   WBNB(control)')
for (const rpc of RPCS) {
  try {
    const [pm, posm, wbnb] = await Promise.all([
      getCode(rpc, PM).catch(() => 'ERR'),
      getCode(rpc, POSM).catch(() => 'ERR'),
      getCode(rpc, WBNB).catch(() => 'ERR'),
    ])
    const fmt = (c) => (c === 'ERR' ? 'ERR'.padStart(8) : c === '0x' ? 'EMPTY'.padStart(8) : `${((c.length - 2) / 2 + 'B').padStart(8)}`)
    console.log(`  ${rpc.padEnd(33)}${fmt(pm)}   ${fmt(posm)}        ${fmt(wbnb)}`)
  } catch (e) {
    console.log(`  ${rpc.padEnd(33)}FAILED ${e.message.slice(0, 30)}`)
  }
}

console.log('')
console.log('=== VERDICT ===')
console.log('  If every RPC reports EMPTY for PoolManager while reporting')
console.log('  real bytecode for PositionManager and WBNB, then the v4')
console.log('  PositionManager on BSC is deployed but its PoolManager is not.')
console.log('  That combination means v4 CANNOT be used: every pool lives')
console.log('  inside the PoolManager singleton, and it does not exist.')

console.log('')
console.log('=== HOW OFTEN DOES THIS HAPPEN? ===')
console.log('  Uniswap ships v4 as one CREATE2 bundle. A chain either gets')
console.log('  all of it or none. PositionManager without PoolManager would')
console.log('  be a broken deployment, worth confirming on a block explorer.')
console.log('  Explorer: https://bscscan.com/address/' + PM)
console.log('  Explorer: https://bscscan.com/address/' + POSM)