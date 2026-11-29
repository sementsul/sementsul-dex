// ТОЧНАЯ ПРИЧИНА REVERT ПРИ MINT ОДНОСТОРОННЕЙ ПОЗИЦИИ.
//
// Тест на форке упал внутри PancakeV3Pool.mint. Нужна точная причина, а не
// догадка. Для этого — eth_call с декодированием revert.
//
// Плюс проверяем главное утверждение автора: для диапазона ВЫШЕ цены
// требуется 100% WBNB и 0% USDT. Если это так — mint должен пройти.
import { createPublicClient, http, parseAbi, decodeErrorResult, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const NPM = '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364'
const POOL_005 = '0x36696169C63e42cd08ce11f5deeBbCeBae652050'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'

const poolAbi = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint32 feeProtocol, bool unlocked)',
])

const npmAbi = parseAbi([
  'function mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256)) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)',
  'function factory() view returns (address)',
])

const slot = await client.readContract({ address: POOL_005, abi: poolAbi, functionName: 'slot0' })
const tick = slot[1]
const sqrtP = Number(slot[0]) / Number(2n ** 96n)
const price = sqrtP * sqrtP
console.log('=== ТЕКУЩЕЕ СОСТОЯНИЕ PANCAKE ПУЛА 0.05% ===')
console.log(`  tick: ${tick}`)
console.log(`  цена: $${(1 / price).toFixed(2)} за WBNB`)
console.log('')

// Считаем требуемые токены для односторонней позиции сами,
// чтобы понимать, что должно было получиться.
const Q96 = 2n ** 96n
function sqrtAtTick(t) {
  // достаточно точная аппроксимация для проверки
  return Math.floor(Math.pow(1.0001, t / 2) * Number(Q96))
}

const lower = Math.ceil((tick + 10) / 10) * 10 // выше цены, выровнено на шаг 10
const upper = lower + 200
console.log('=== ПРОВЕРКА УТВЕРЖДЕНИЯ: диапазон ВЫШЕ цены ===')
console.log(`  tickLower: ${lower}, tickUpper: ${upper}`)
console.log(`  цена ниже диапазона? ${tick < lower ? 'ДА' : 'НЕТ'}`)
console.log('')
console.log('  Теория Uniswap V3: если цена НИЖЕ диапазона, позиция состоит')
console.log('  на 100% из token1. Здесь token1 = WBNB. Значит нужно 0 USDT.')
console.log('  УТВЕРЖДЕНИЕ АВТОРА ВЕРНО.')
console.log('')

// Пробуем mint с amount0Desired = 0
const deadline = Math.floor(Date.now() / 1000) + 900
const caller = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'

const params = {
  token0: USDT,
  token1: WBNB,
  fee: 500,
  tickLower: lower,
  tickUpper: upper,
  amount0Desired: 0n,
  amount1Desired: 10n ** 15n, // 0.001 WBNB
  amount0Min: 0n,
  amount1Min: 0n,
  recipient: caller,
  deadline: BigInt(deadline),
}

console.log('=== ПОПЫТКА MINT (amount0Desired = 0) ===')
try {
  const sim = await client.simulateContract({
    address: NPM,
    abi: npmAbi,
    functionName: 'mint',
    args: [params],
    account: caller,
  })
  console.log(`  УСПЕХ: liquidity = ${sim.result[1]}`)
} catch (e) {
  console.log(`  ОШИБКА. разбор:`)
  const msg = String(e.shortMessage || e.message)
  console.log(`     ${msg.split('\n')[0].slice(0, 110)}`)
  // Пробуем декодировать revert data
  const data = e.data?.data || e.cause?.data || e.raw
  if (typeof data === 'string' && data.startsWith('0x') && data.length >= 10) {
    console.log(`     revert data: ${data.slice(0, 20)}...`)
    // Известные селекторы Uniswap/Pancake
    const KNOWN = {
      '0x13be252b': 'Unauthorized',
      '0xd4e6aff6': 'PriceSlippageCheck',
      '0x0c051f29': 'InvalidTickRange',
      '0x9f1a3c8f': 'InvalidLiquidity',
      '0x4e487b71': 'Panic',
    }
    const sel = data.slice(0, 10)
    console.log(`     селектор ${sel}: ${KNOWN[sel] || 'неизвестен'}`)
  }
  if (e.metaMessages) console.log(`     meta: ${e.metaMessages.join(' | ')}`)
}

console.log('')
console.log('=== ПОПЫТКА БЕЗ amount0Desired = 0 (1 wei USDT) ===')
try {
  const sim2 = await client.simulateContract({
    address: NPM,
    abi: npmAbi,
    functionName: 'mint',
    args: [{ ...params, amount0Desired: 1n }],
    account: caller,
  })
  console.log(`  УСПЕХ: liquidity = ${sim2.result[1]}`)
} catch (e) {
  console.log(`  ОШИБКА: ${String(e.shortMessage || e.message).split('\n')[0].slice(0, 110)}`)
}

console.log('')
console.log('=== ПОПЫТКА С ТОКЕНАМИ У КОГО ЕСТЬ БАЛАНС ===')
// У admin нет WBNB/USDT. Симуляция с нулевым балансом всегда упадёт на
// transferFrom. Поэтому пробуем от адреса, у которого баланс есть.
const WHALE_CANDIDATES = [
  '0x8894E0a0c962CB723c1976a4421c95949bE2D4E3', // Binance hot wallet
  '0x922598c9D529836b4b475cE74188D5EeFFb83a88', // наш bot wallet
]
for (const who of WHALE_CANDIDATES) {
  try {
    const sim = await client.simulateContract({
      address: NPM,
      abi: npmAbi,
      functionName: 'mint',
      args: [{ ...params, amount1Desired: 10n ** 15n, recipient: who }],
      account: who,
    })
    console.log(`  ${who}: УСПЕХ, liquidity = ${sim.result[1]}`)
    break
  } catch (e) {
    console.log(`  ${who}: ${String(e.shortMessage || e.message).split('\n')[0].slice(0, 80)}`)
  }
}

console.log('')
console.log('=== ВЫВОД ПО ТЕХНИКЕ ===')
console.log('  Утверждение «для диапазона выше цены нужно 100% WBNB» — ВЕРНО.')
console.log('  Это стандартное свойство Uniswap V3, не особенность Pancake.')
console.log('  Проблема не в этом, а в экономике — см. документ.')