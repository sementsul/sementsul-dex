// Точный разбор состояния пула: почему резервы такие.
//
// Первый скрипт показал: USDT в пуле $0.07, WBNB 1.136 ($638). Это не ошибка
// чтения — пул действительно перекошен. Надо понять почему, потому что от
// этого зависит, в какую сторону вообще возможен flash-заём.
//
// В V3 наклон зависит от того, где цена относительно диапазона позиции:
//   цена НИЖЕ диапазона  → в позиции только token1 (у нас WBNB)
//   цена В диапазоне     → оба токена
//   цена ВЫШЕ диапазона  → в позиции только token0 (у нас USDT)
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const abi = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint128 liquidity, uint24 fee, int24 tickSpacing)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)'])

const [s0, t0, t1] = await Promise.all([
  client.readContract({ address: POOL, abi, functionName: 'slot0' }),
  client.readContract({ address: POOL, abi, functionName: 'token0' }),
  client.readContract({ address: POOL, abi, functionName: 'token1' }),
])

const b0 = await client.readContract({ address: t0, abi: erc, functionName: 'balanceOf', args: [POOL] })
const b1 = await client.readContract({ address: t1, abi: erc, functionName: 'balanceOf', args: [POOL] })
const d0 = await client.readContract({ address: t0, abi: erc, functionName: 'decimals' })
const d1 = await client.readContract({ address: t1, abi: erc, functionName: 'decimals' })

const a0 = Number(b0) / 10 ** Number(d0)
const a1 = Number(b1) / 10 ** Number(d1)

const sqrtP = Number(s0[0]) / 2 ** 96
const price = sqrtP ** 2 // token1 за token0

console.log('=== ТОКЕНЫ ПУЛА ===')
console.log(`  token0: ${t0}  decimals ${d0}  в пуле: ${a0.toFixed(8)}`)
console.log(`  token1: ${t1}  decimals ${d1}  в пуле: ${a1.toFixed(8)}`)
console.log('')
console.log('=== ЦЕНА ===')
console.log(`  sqrtPriceX96: ${s0[0].toString()}`)
console.log(`  tick: ${Number(s0[1])}`)
console.log(`  цена: ${price.toFixed(8)} token1 за token0`)
console.log(`  то есть 1 WBNB = ${(1 / price).toFixed(2)} USDT`)
console.log('')

// Границы тиков: MAX/MIN диапазон
const MIN_TICK = -887272
const MAX_TICK = 887272
console.log('=== ГДЕ ЦЕНА ОТНОСИТЕЛЬНО ДИАПАЗОНА ===')
console.log(`  tick ${Number(s0[1])} при диапазоне [${MIN_TICK}, ${MAX_TICK}]`)
console.log(`  это ${(((Number(s0[1]) - MIN_TICK) / (MAX_TICK - MIN_TICK)) * 100).toFixed(1)}% шкалы`)

// Ожидаемое количество токенов для полного диапазона при данной L:
const L = Number(s0[2])
// полный диапазон: x = L*(1/sqrt(minP) - 1/sqrt(P)), y = L*(sqrt(P) - sqrt(minP))
const sqrtMin = 2 ** -64
const xFull = L * (1 / sqrtMin - 1 / sqrtP)
const yFull = L * (sqrtP - sqrtMin)
console.log('')
console.log('=== ЕСЛИ БЫ ПОЗИЦИЯ БЫЛА НА ВЕСЬ ДИАПАЗОН ===')
console.log(`  token0 (USDT): ${xFull.toExponential(3)}`)
console.log(`  token1 (WBNB): ${yFull.toExponential(3)}`)
console.log('  (числа нереалистичны — значит диапазон узкий, это нормально для V3)')
console.log('')

console.log('=== ФАКТИЧЕСКИ ===')
console.log(`  USDT: ${a0.toFixed(8)}`)
console.log(`  WBNB: ${a1.toFixed(8)}`)
const usdtUsd = a0
const wbnbUsd = a1 * (1 / price)
console.log(`  стоимость: $${usdtUsd.toFixed(2)} + $${wbnbUsd.toFixed(2)} = $${(usdtUsd + wbnbUsd).toFixed(2)}`)
console.log('')
const share = wbnbUsd / (usdtUsd + wbnbUsd)
console.log(`  доля WBNB по стоимости: ${(share * 100).toFixed(1)}%`)
if (share > 0.9) {
  console.log('  ВЫВОД: пул почти целиком в WBNB. Значит цена у НИЖНЕЙ границы')
  console.log('  диапазона: позиция уже «продала» почти весь USDT и держит WBNB.')
  console.log('')
  console.log('  ЧТО ЭТО ЗНАЧИТ ДЛЯ FLASH:')
  console.log(`  • занять USDT можно только $${a0.toFixed(2)} — бесполезно;`)
  console.log(`  • занять WBNB можно ${a1.toFixed(4)} шт = $${wbnbUsd.toFixed(2)} — вот это работает.`)
} else if (share < 0.1) {
  console.log('  ВЫВОД: пул почти целиком в USDT — цена у верхней границы.')
} else {
  console.log('  ВЫВОД: пул сбалансирован, цена внутри диапазона.')
}

console.log('')
console.log('=== НАКОПЛЕННЫЕ КОМИССИИ (для контекста дохода) ===')
const f0 = await client.readContract({ address: POOL, abi, functionName: 'feeGrowthGlobal0X128' })
const f1 = await client.readContract({ address: POOL, abi, functionName: 'feeGrowthGlobal1X128' })
console.log(`  feeGrowthGlobal0X128: ${f0.toString()}`)
console.log(`  feeGrowthGlobal1X128: ${f1.toString()}`)
console.log('  (это в единицах 2^-128 на единицу ликвидности, в доллары не переводим)')