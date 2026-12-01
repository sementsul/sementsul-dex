#!/usr/bin/env node
/**
 * BEFORE CREATING A POOL: what can actually be created, and what does it cost?
 *
 * createPool is permissionless, so the only limits are:
 *   - which fee tiers are ENABLED on our factory (0.01% is not)
 *   - whether the pair's pool already exists
 *   - whether the admin has BNB for gas
 *
 * I am NOT creating anything here. Reading state, quoting gas, and listing the
 * exact transaction the user would sign.
 */
import { createPublicClient, http, parseAbi, encodeFunctionData, keccak256, encodeAbiParameters, parseAbiParameters } from 'viem'
import { bsc } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'
import { readFileSync } from 'node:fs'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 30000, retryCount: 2 }) })

const FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const F = parseAbi([
  'function createPool(address tokenA, address tokenB, uint24 fee) returns (address pool)',
  'function tickSpacingFor(uint24) view returns (int24)',
  'function getPool(address,address,uint24) view returns (address)',
  'function allPoolsLength() view returns (uint256)',
  'function poolFor(address,address,uint24) view returns (address)',
])
const ERC = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
])

const TOK = {
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  USDT: '0x55d398326f99059fF775485246999027B3197955',
  USDC: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d',
  BTCB: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c',
  ETH: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8',
  slisBNB: '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B',
  BNBx: '0x1bdd3Cf7F79cfB8EdbB955f20ad99211551BA275',
  CAKE: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82',
}

// which key do we have?
const env = readFileSync('.env', 'utf8')
function getEnv(k) {
  const m = env.match(new RegExp('^' + k + '=(.*)$', 'm'))
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : null
}
const pk = getEnv('DEPLOYER_KEY')
const account = pk ? privateKeyToAccount(pk.startsWith('0x') ? pk : '0x' + pk) : null

console.log('=== 1. ЧТО РАЗРЕШЕНО НА НАШЕЙ ФАБРИКЕ ===')
console.log('')
console.log(`  фабрика  ${FACTORY}`)
console.log('')
console.log('  тир      tickSpacing   минимальная полоса   статус')
console.log('  ' + '-'.repeat(62))
for (const f of [100, 500, 2500, 10000]) {
  const ts = Number(await c.readContract({ address: FACTORY, abi: F, functionName: 'tickSpacingFor', args: [f] }))
  const minBand = ts * 0.01
  console.log(
    `  ${(f / 10000).toFixed(2).padStart(5)}%   ${String(ts).padStart(11)}   ±${minBand.toFixed(2).padStart(16)}%   ${ts === 0 ? 'ВЫКЛЮЧЕН' : 'можно создавать'}`,
  )
}
console.log('')
console.log('  ВАЖНО: 0.01% тир выключен. Все наши выводы про ±0.02% и ±0.09%')
console.log('  относились к чужому 0.01%-пулу Pancake. На нашей DEX минимальная')
console.log('  полоса в 0.05% тире — уже ±0.10%.')
console.log('')

console.log('=== 2. КАКИЕ ПУЛЫ УЖЕ ЕСТЬ У НАС ===')
console.log('')
const len = await c.readContract({ address: FACTORY, abi: F, functionName: 'allPoolsLength' })
console.log(`  создано пулов: ${len}`)
console.log('')

const PAIRS = [
  ['WBNB', 'USDT'],
  ['WBNB', 'USDC'],
  ['WBNB', 'BTCB'],
  ['WBNB', 'ETH'],
  ['WBNB', 'slisBNB'],
  ['WBNB', 'BNBx'],
  ['USDT', 'USDC'],
  ['BTCB', 'ETH'],
]
console.log('  пара              тир     пул у нас')
console.log('  ' + '-'.repeat(58))
const creatable = []
for (const [a, b] of PAIRS) {
  for (const f of [500, 2500, 10000]) {
    const p = await c.readContract({ address: FACTORY, abi: F, functionName: 'getPool', args: [TOK[a], TOK[b], f] })
    const exists = p !== '0x0000000000000000000000000000000000000000'
    if (!exists) creatable.push([a, b, f])
    console.log(`  ${(a + '/' + b).padEnd(16)}  ${(f / 10000).toFixed(2).padStart(5)}%  ${exists ? p : '— нет —'}`)
  }
}
console.log('')
console.log(`  можно создать: ${creatable.length} пулов`)
console.log('')

console.log('=== 3. ГАЗ: сколько стоит createPool ===')
console.log('')
const gp = await c.getGasPrice()
const gwei = Number(gp) / 1e9
const PX_BNB = 552.86
console.log(`  gasPrice сейчас ${gwei} gwei`)
console.log('')
console.log('  createPool делает ДВЕ вещи:')
console.log('    1. deploy контракта пула (SementsulV3Pool ~20 665 байт)')
console.log('    2. initialize() — записать токены, тир, стартовую цену')
console.log('')
// estimate from actual deploy
const data = encodeFunctionData({ abi: F, functionName: 'createPool', args: [TOK.WBNB, TOK.USDT, 500] })
let gasEst = null
if (account) {
  try {
    gasEst = await c.estimateGas({ account: account.address, to: FACTORY, data })
    console.log(`  estimateGas (реальный, из ноды): ${gasEst.toString()}`)
  } catch (e) {
    console.log(`  estimateGas упал: ${(e.shortMessage || e.message).slice(0, 80)}`)
    console.log('  (ожидаемо: пул WBNB/USDT 0.05% уже существует — POOL_EXISTS)')
  }
}
const GAS_CREATE = gasEst ?? 2_800_000n
const costBnb = Number(GAS_CREATE) * gwei * 1e-9
console.log(`  беру ${GAS_CREATE.toString()} газа -> ${costBnb.toFixed(6)} BNB = $${(costBnb * PX_BNB).toFixed(4)}`)
console.log('')

console.log('=== 4. ЧТО В КОШЕЛЬКЕ ===')
console.log('')
if (account) {
  const bal = await c.getBalance({ address: account.address })
  console.log(`  адрес    ${account.address}`)
  console.log(`  BNB      ${(Number(bal) / 1e18).toFixed(6)} BNB = $${((Number(bal) / 1e18) * PX_BNB).toFixed(2)}`)
  console.log(`  нужно    ${costBnb.toFixed(6)} BNB = $${(costBnb * PX_BNB).toFixed(2)}`)
  const ok = Number(bal) / 1e18 >= costBnb * 1.2
  console.log(`  хватает? ${ok ? 'ДА' : 'НЕТ — не хватает ' + ((costBnb - Number(bal) / 1e18) * PX_BNB).toFixed(2) + '$'}`)
  console.log('')
  console.log('  токены на админе (для добавления ликвидности после создания):')
  for (const [name, addr] of Object.entries(TOK)) {
    try {
      const [b, d] = await Promise.all([
        c.readContract({ address: addr, abi: ERC, functionName: 'balanceOf', args: [account.address] }),
        c.readContract({ address: addr, abi: ERC, functionName: 'decimals' }),
      ])
      const human = Number(b) / 10 ** Number(d)
      if (human > 0) console.log(`    ${name.padEnd(9)} ${human.toFixed(6)}`)
    } catch {}
  }
} else {
  console.log('  DEPLOYER_KEY не найден')
}
console.log('')

console.log('=== 5. ЧТО БУДЕТ ПОСЛЕ createPool ===')
console.log('')
console.log('  createPool только РАЗВОРАЧИВАЕТ пул. Он будет:')
console.log('    - с ценой 0 (не инициализирован до первого mint)')
console.log('    - с ликвидностью 0')
console.log('    - невидим для роутеров, пока в нём нет средств')
console.log('')
console.log('  Чтобы пул начал торговать, нужно ЕЩЁ:')
console.log('    1. mint() первую позицию -> задаёт стартовую цену')
console.log('    2. обеспечить обе стороны (WBNB + USDT)')
console.log('    3. добавить пул в роутер/фронтенд')
console.log('')
console.log('  Бюджет на $700: примерно $350 WBNB + $350 USDT.')
console.log('')

console.log('=== 6. ЧЕСТНЫЙ ВОПРОС ПЕРЕД ТЕМ, КАК ДЕЛАТЬ ===')
console.log('')
console.log('  Создать пул — это 5 минут и $0.01 газа. Проблема не в этом.')
console.log('  Проблема в том, что будет дальше:')
console.log('')
console.log('    - на Pancake WBNB/USDT 0.05% уже $9.62M ликвидности и $2.93M/день')
console.log('      объёма. Роутеры ведут по ЛУЧШЕЙ ЦЕНЕ, а не по нашей.')
console.log('    - наш пул с $700 будет давать худшую цену на любом размере')
console.log('    - значит объём будет ~0, значит комиссии ~0')
console.log('')
console.log('  Это ровно то, что уже произошло с нашим WBNB/USDT 0.05% пулом:')
console.log('  1 пул создан, ликвидность 0, комиссии $0. Он там висит с 29 ноября.')
console.log('')
console.log('  Создание второго такого же ничего не изменит.')
console.log('')
console.log('  Единственные варианты, где свой пул имеет смысл:')
console.log('    1. ПАРА, КОТОРОЙ НИГДЕ НЕТ — например WBNB/ankrBNB или WBNB/stkBNB.')
console.log('       Я проверил: на Pancake их нет ни в одном тире. Тогда мы не')
console.log('       конкурируем с $9M, а создаём рынок с нуля.')
console.log('    2. Токен SEM — но вы сами исключили его из биржи.')
console.log('    3. Тестовая пара для проверки механики перед запуском.')
console.log('')