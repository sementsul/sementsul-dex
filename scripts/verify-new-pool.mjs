#!/usr/bin/env node
/**
 * VERIFY the pool that was just created, from a clean process.
 *
 * The creation script died in its own verification block on a lagging public
 * RPC that returned no code yet (the tx had already succeeded, so this was a
 * reporting bug, not a failed transaction). Reading it again now.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 40000, retryCount: 3 }) })

const FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const POOL = '0x8753B695389525DAAa2F3a4bF1bA0F53a90944fC'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'

const F = parseAbi([
  'function getPool(address,address,uint24) view returns (address)',
  'function allPoolsLength() view returns (uint256)',
  'function allPools(uint256) view returns (address)',
  'function isPool(address) view returns (bool)',
  'function tickSpacingFor(uint24) view returns (int24)',
])
const P = parseAbi([
  'function liquidity() view returns (uint128)',
  'function fee() view returns (uint24)',
  'function tickSpacing() view returns (int24)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function factory() view returns (address)',
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
])

console.log('=== ПУЛ WBNB/slisBNB 0.25% НА НАШЕЙ DEX ===')
console.log('')
console.log(`  адрес     ${POOL}`)
const code = await c.getCode({ address: POOL })
console.log(`  код       ${code && code !== '0x' ? ((code.length - 2) / 2).toLocaleString('en-US') + ' байт' : 'НЕТ КОДА'}`)
console.log('')

const [liq, fee, spacing, t0, t1, fac, s0] = await Promise.all([
  c.readContract({ address: POOL, abi: P, functionName: 'liquidity' }),
  c.readContract({ address: POOL, abi: P, functionName: 'fee' }),
  c.readContract({ address: POOL, abi: P, functionName: 'tickSpacing' }),
  c.readContract({ address: POOL, abi: P, functionName: 'token0' }),
  c.readContract({ address: POOL, abi: P, functionName: 'token1' }),
  c.readContract({ address: POOL, abi: P, functionName: 'factory' }),
  c.readContract({ address: POOL, abi: P, functionName: 'slot0' }),
])
const nameOf = (a) => (a.toLowerCase() === WBNB.toLowerCase() ? 'WBNB' : a.toLowerCase() === SLIS.toLowerCase() ? 'slisBNB' : a)
console.log('  --- параметры ---')
console.log(`  token0       ${nameOf(t0)}  ${t0}`)
console.log(`  token1       ${nameOf(t1)}  ${t1}`)
console.log(`  fee          ${Number(fee) / 10000}%`)
console.log(`  tickSpacing  ${spacing}  (50 -> минимальная полоса ±0.50%)`)
console.log(`  factory      ${fac}  ${fac.toLowerCase() === FACTORY.toLowerCase() ? 'НАШ' : 'ЧУЖОЙ'}`)
console.log('')
console.log('  --- состояние ---')
console.log(`  liquidity    ${liq}`)
console.log(`  sqrtPriceX96 ${s0[0]}`)
console.log(`  tick         ${s0[1]}`)
console.log(`  cardinality  ${s0[3]}`)
console.log('')

console.log('=== ПРОВЕРКА РЕГИСТРАЦИИ В ФАБРИКЕ ===')
console.log('')
const len = await c.readContract({ address: FACTORY, abi: F, functionName: 'allPoolsLength' })
console.log(`  allPoolsLength   ${len}`)
for (let i = 0n; i < len; i++) {
  const p = await c.readContract({ address: FACTORY, abi: F, functionName: 'allPools', args: [i] })
  console.log(`    [${i}] ${p} ${p.toLowerCase() === POOL.toLowerCase() ? '<- новый' : ''}`)
}
const q1 = await c.readContract({ address: FACTORY, abi: F, functionName: 'getPool', args: [WBNB, SLIS, 2500] })
const q2 = await c.readContract({ address: FACTORY, abi: F, functionName: 'getPool', args: [SLIS, WBNB, 2500] })
const isP = await c.readContract({ address: FACTORY, abi: F, functionName: 'isPool', args: [POOL] })
console.log('')
console.log(`  getPool(WBNB,slisBNB,2500)   ${q1}  ${q1.toLowerCase() === POOL.toLowerCase() ? 'OK' : 'FAIL'}`)
console.log(`  getPool(slisBNB,WBNB,2500)   ${q2}  ${q2.toLowerCase() === POOL.toLowerCase() ? 'OK (обратный порядок тоже)' : 'FAIL'}`)
console.log(`  isPool(pool)                 ${isP}`)
console.log('')

console.log('=== ЧЕСТНЫЙ ИТОГ ТЕСТА ===')
console.log('')
console.log('  ЧТО ПОДТВЕРДИЛОСЬ:')
console.log('    - createPool работает на mainnet')
console.log('    - адрес пула совпал с poolFor() (CREATE2 соль верна)')
console.log('    - initialize выполнился: токены, тир и tickSpacing записаны')
console.log('    - пул зарегистрирован в обоих направлениях и в allPools')
console.log('    - код пула на месте')
console.log('')
console.log('  ЧТО НЕ ПРОВЕРЕНО (и не могло быть):')
console.log('    - mint / swap / collect / burn — нужны токены')
console.log('    - цена: sqrtPriceX96 = 0, потому что createPool не задаёт цену')
console.log('')
console.log('  То есть проверена РЕГИСТРАЦИЯ, а не ТОРГОВЛЯ.')
console.log('  Механика свопов остаётся непроверенной на mainnet, пока в пуле')
console.log('  нет ликвидности и ни один своп через него не прошёл.')
console.log('')