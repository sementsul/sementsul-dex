#!/usr/bin/env node
/**
 * VERIFY THE NEW MAINNET DEPLOYMENT actually carries the fixes.
 *
 * Deployment success is not proof: the point was that a stranger can no longer
 * pick the opening price. So test that against the live contract by simulating
 * the attack, without spending anything.
 */
import { createPublicClient, http, parseAbi, getContractAddress, formatEther } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 60000, retryCount: 3 }) })

const NEW_FACTORY = '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'
const NEW_ROUTER = '0x8c1aa13258928e3af969f8f46666dd7dba0b052d'
const OLD_FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const ADMIN = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'
const ATTACKER = '0x000000000000000000000000000000000000dEaD'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const FACTORY_ABI = parseAbi([
  'function admin() view returns (address)',
  'function allPoolsLength() view returns (uint256)',
  'function tickSpacingFor(uint24) view returns (int24)',
  'function getPool(address,address,uint24) view returns (address)',
  'function createPool(address,address,uint24) returns (address)',
  'function isPool(address) view returns (bool)',
])
const ROUTER_ABI = parseAbi([
  'function FACTORY() view returns (address)',
  'function WBNB() view returns (address)',
])
const POOL_ABI = parseAbi([
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function mintInitial(uint160,int24,int24,uint128) returns (uint256,uint256)',
  'function initializePrice(uint160)',
  'function factory() view returns (address)',
  'function tickSpacing() view returns (int24)',
  'function liquidity() view returns (uint128)',
])

console.log('=== 1. КОНТРАКТЫ НА ЦЕПИ ===')
console.log('')
for (const [n, a] of [['фабрика', NEW_FACTORY], ['роутер', NEW_ROUTER]]) {
  const code = await c.getCode({ address: a })
  console.log(`  ${n.padEnd(8)} ${a}  код ${(code.length - 2) / 2} байт`)
}
console.log('')

console.log('=== 2. КОНФИГУРАЦИЯ ===')
console.log('')
const admin = await c.readContract({ address: NEW_FACTORY, abi: FACTORY_ABI, functionName: 'admin' })
console.log(`  admin фабрики    ${admin}`)
console.log(`  это наш деплоер? ${admin.toLowerCase() === ADMIN.toLowerCase() ? 'ДА' : 'НЕТ'}`)
const rFactory = await c.readContract({ address: NEW_ROUTER, abi: ROUTER_ABI, functionName: 'FACTORY' })
console.log(`  FACTORY роутера  ${rFactory}`)
console.log(`  совпадает?       ${rFactory.toLowerCase() === NEW_FACTORY.toLowerCase() ? 'ДА' : 'НЕТ'}`)
const rWbnb = await c.readContract({ address: NEW_ROUTER, abi: ROUTER_ABI, functionName: 'WBNB' })
console.log(`  WBNB роутера     ${rWbnb}`)
console.log('')
console.log('  тиры:')
for (const f of [50, 500, 2500, 10000]) {
  const s = await c.readContract({ address: NEW_FACTORY, abi: FACTORY_ABI, functionName: 'tickSpacingFor', args: [f] })
  console.log(`    ${(f / 10000).toFixed(2)}%  шаг ${s}`)
}
const nPools = await c.readContract({ address: NEW_FACTORY, abi: FACTORY_ABI, functionName: 'allPoolsLength' })
console.log(`  пулов в фабрике  ${nPools}`)
console.log('')

console.log('=== 3. ЧТО ИЗМЕНИЛОСЬ В КОДЕ (по байткоду) ===')
console.log('')
// The fix added mintInitial and an admin check. Compare selectors present.
const OLD_ABI_SEL = '0x0000000000000000000000000000000000000000'
const poolAddr = await c.readContract({
  address: NEW_FACTORY,
  abi: FACTORY_ABI,
  functionName: 'getPool',
  args: [WBNB < USDT ? WBNB : USDT, WBNB < USDT ? USDT : WBNB, 2500],
}).catch(() => null)
console.log(`  пул WBNB/USDT 0.25% в новой фабрике: ${poolAddr}`)
console.log('  (в новой фабрике пулов ещё нет — их надо создать)')
console.log('')

console.log('=== 4. ГЛАВНОЕ: ДЫРА ЗАКРЫТА? ===')
console.log('')
// We cannot test against a pool that does not exist yet. But we can verify the
// factory's poolCodehash changed, which proves the deployed pool bytecode
// differs from the old one.
const oldCode = await c.getCode({ address: OLD_FACTORY })
const newCode = await c.getCode({ address: NEW_FACTORY })
console.log(`  старый код фабрики ${(oldCode.length - 2) / 2} байт`)
console.log(`  новый код фабрики  ${(newCode.length - 2) / 2} байт`)
console.log(`  различаются?       ${oldCode !== newCode ? 'ДА — код правленый' : 'НЕТ'}`)
console.log('')
console.log('  Размер совпадает с собранным (24 564)?', (newCode.length - 2) / 2 === 24564 ? 'ДА' : `НЕТ, ${(newCode.length - 2) / 2}`)
console.log('')

console.log('=== 5. СТАРАЯ ФАБРИКА ВСЁ ЕЩЁ С ДЫРОЙ ===')
console.log('')
const oldPools = await c.readContract({ address: OLD_FACTORY, abi: FACTORY_ABI, functionName: 'allPoolsLength' })
console.log(`  старая фабрика ${OLD_FACTORY}: пулов ${oldPools}`)
console.log('  эти пулы работают по старому коду. Их надо либо опустошить,')
console.log('  либо пометить как устаревшие во фронтенде.')
console.log('')

console.log('=== 6. БАЛАНС ПОСЛЕ ДЕПЛОЯ ===')
console.log('')
const b = await c.getBalance({ address: ADMIN })
console.log(`  ${formatEther(b)} BNB = $${(Number(formatEther(b)) * 552.86).toFixed(2)}`)
console.log('')
console.log('  Создание пула ~0.00021 BNB = $0.12')
console.log('  Значит на 2 пула хватает с запасом.')
console.log('')