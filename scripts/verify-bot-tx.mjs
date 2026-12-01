#!/usr/bin/env node
/**
 * VERIFY THE BOT'S TRANSFER, and check whether we can now mint.
 *
 * Key discovery from the source: our pool has a SEPARATE initializePrice()
 * that must be called before mint(), because createPool's initialize() does
 * not set a price. mint() requires sqrtPriceX96 != 0. So the pool is not
 * broken - there is simply a missing step, and it is permissionless.
 */
import { createPublicClient, http, parseAbi, formatEther } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 40000, retryCount: 3 }) })

const ADMIN = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'
const BOT = '0x922598c9D529836b4b475cE74188D5EeFFb83a88'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const POOL = '0x8753B695389525DAAa2F3a4bF1bA0F53a90944fC'
const TX = '0x9e4b8b561a63520d8ace41911d839ca7fb1827fb0a09931799cf2292ad360569'

const ERC = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)'])

console.log('=== ПРОВЕРКА ТРАНЗАКЦИИ БОТА ===')
console.log('')
const tx = await c.getTransaction({ hash: TX })
const rc = await c.getTransactionReceipt({ hash: TX })
console.log(`  hash    ${TX}`)
console.log(`  from    ${tx.from}`)
console.log(`  to      ${tx.to}`)
console.log(`  value   ${formatEther(tx.value)} BNB`)
console.log(`  input   ${tx.input}`)
console.log(`  status  ${rc.status}`)
console.log(`  block   ${rc.blockNumber}`)
console.log(`  gasUsed ${rc.gasUsed}`)
console.log('')
console.log(`  это бот?   ${tx.from.toLowerCase() === BOT.toLowerCase() ? 'ДА' : 'НЕТ'}`)
console.log(`  это админ? ${tx.to.toLowerCase() === ADMIN.toLowerCase() ? 'ДА' : 'НЕТ'}`)
console.log('')

console.log('=== БАЛАНСЫ СЕЙЧАС ===')
console.log('')
const bnb = await c.getBalance({ address: ADMIN })
console.log(`  admin BNB      ${formatEther(bnb)} = $${(Number(formatEther(bnb)) * 552.86).toFixed(2)}`)
for (const [n, a] of [['WBNB', WBNB], ['slisBNB', SLIS]]) {
  const b = await c.readContract({ address: a, abi: ERC, functionName: 'balanceOf', args: [ADMIN] })
  const d = await c.readContract({ address: a, abi: ERC, functionName: 'decimals' })
  console.log(`  admin ${n.padEnd(10)} ${(Number(b) / 10 ** Number(d)).toFixed(8)}`)
}
console.log('')

console.log('=== ЧТО НУЖНО ДЛЯ MINT ===')
console.log('')
const POOL_ABI = parseAbi([
  'function initializePrice(uint160)',
  'function sqrtPriceX96() view returns (uint160)',
  'function mint(address,int24,int24,uint128) returns (uint256,uint256)',
  'function liquidity() view returns (uint128)',
])
const raw = await c.call({ to: POOL, data: '0x3850c7bd' })
const w0 = raw.data.slice(2, 66)
const sqrtNow = BigInt('0x' + w0)
console.log(`  sqrtPriceX96 сейчас  ${sqrtNow}`)
console.log(`  цена задана?         ${sqrtNow === 0n ? 'НЕТ — нужен initializePrice()' : 'ДА'}`)
console.log('')
console.log('  Шаги для теста механики:')
console.log('    1. initializePrice(sqrt(1.0385) * 2^96)  — задать цену')
console.log('    2. wrap BNB -> WBNB                       — нужен WBNB')
console.log('    3. swap BNB -> slisBNB через Pancake      — нужен slisBNB')
console.log('    4. approve оба токена пулу')
console.log('    5. mint(admin, tickLower, tickUpper, L)')
console.log('    6. swap через пул                         — вот это и есть тест')
console.log('    7. collect / burn')
console.log('')

const SQRT_1_0385 = BigInt(Math.floor(Math.sqrt(1.038521545) * 2 ** 96 / 1e9)) * 10n ** 9n
console.log(`  sqrtPriceX96 для цены 1.038521545 = ${SQRT_1_0385}`)
console.log('')

console.log('=== РИСК, О КОТОРОМ НАДО СКАЗАТЬ ===')
console.log('')
console.log('  initializePrice() ПЕРМИШЕНЛЕСС. Любой может вызвать её ОДИН раз')
console.log('  и задать ЛЮБУЮ цену в валидном диапазоне.')
console.log('')
console.log('  Значит: пока пул пуст и цена не задана, кто-то может выставить')
console.log('  цену в свою пользу, и вы будете обязаны лить ликвидность уже')
console.log('  по его цене. Для тестового пула это неважно, но для пула,')
console.log('  куда пойдут реальные деньги, — это дыра.')
console.log('')