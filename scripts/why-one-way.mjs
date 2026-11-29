// Почему продажа WBNB за USDT откатывается.
//
// Это не мелочь: если направление не работает, то половина арбитражных
// возможностей закрыта, и flash-заём WBNB бесполезен — его нельзя будет
// продать обратно в этом пуле.
//
// Проверяем по шагам, что именно ломается:
//   1. Какая ликвидность в текущем тике (slot0.liquidity).
//   2. Какие инициализированные тики есть рядом (tickBitmap, ticks).
//   3. Что говорит прямой вызов swap с настоящим лимитом.
//   4. Сколько USDT физически в пуле — сколько можно выдать.
import { createPublicClient, http, parseAbi, encodeFunctionData } from 'viem'
import { bsc } from 'viem/chains'

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const MIN_SQRT = 4295128739n
const MAX_SQRT = 1461446703485210103287273052203988822378723970342n

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const abi = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint128 liquidity, uint24 fee, int24 tickSpacing)',
  'function ticks(int24) view returns (uint128 liquidityGross, int128 liquidityNet, uint256 feeGrowthOutside0X128, uint256 feeGrowthOutside1X128, bool initialized)',
  'function tickBitmap(int16) view returns (uint256)',
  'function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes data) returns (int256, int256)',
])

const s0 = await client.readContract({ address: POOL, abi, functionName: 'slot0' })
const tick = Number(s0[1])
const spacing = Number(s0[4])
const liquidity = s0[2]

console.log('=== ТЕКУЩЕЕ СОСТОЯНИЕ ===')
console.log(`  tick: ${tick}, шаг тика: ${spacing}`)
console.log(`  ликвидность в тике: ${liquidity.toString()}`)
console.log('')

// Какой word тикбитмапа соответствует текущему тику
const compressed = Math.floor(tick / spacing)
const wordPos = Math.floor(compressed / 256)
console.log(`  сжатый тик: ${compressed}, word тикбитмапа: ${wordPos}`)

console.log('')
console.log('=== ИНИЦИАЛИЗИРОВАННЫЕ ТИКИ ВОКРУГ ===')
for (const w of [wordPos - 1, wordPos, wordPos + 1]) {
  const bm = await client.readContract({ address: POOL, abi, functionName: 'tickBitmap', args: [w] })
  const bits = []
  if (bm !== 0n) {
    for (let i = 0; i < 256; i++) {
      if ((bm >> BigInt(i)) & 1n) bits.push(w * 256 + i)
    }
  }
  const tickNumbers = bits.map((b) => b * spacing)
  console.log(`  word ${w}: ${bits.length} инициализированных тиков ${tickNumbers.length ? '→ ' + tickNumbers.join(', ') : ''}`)
}

console.log('')
console.log('=== ПОИСК ВСЕХ ИНИЦИАЛИЗИРОВАННЫХ ТИКОВ ===')
// Сканируем вокруг текущего тика на разумное расстояние
const found = []
for (let w = wordPos - 30; w <= wordPos + 30; w++) {
  const bm = await client.readContract({ address: POOL, abi, functionName: 'tickBitmap', args: [w] })
  if (bm === 0n) continue
  for (let i = 0; i < 256; i++) {
    if ((bm >> BigInt(i)) & 1n) found.push((w * 256 + i) * spacing)
  }
}
console.log(`  найдено тиков: ${found.length}`)
if (found.length) {
  console.log(`  диапазон: от ${Math.min(...found)} до ${Math.max(...found)}`)
  console.log(`  текущий тик ${tick} ${tick < Math.min(...found) ? 'НИЖЕ всех' : tick > Math.max(...found) ? 'ВЫШЕ всех' : 'внутри'}`)
  for (const t of found.slice(0, 12)) {
    const info = await client.readContract({ address: POOL, abi, functionName: 'ticks', args: [t] })
    console.log(`    тик ${t}: gross=${info[0]}, net=${info[1]}, init=${info[4]}`)
  }
}

console.log('')
console.log('=== ПРЯМОЙ ВЫЗОВ swap: ПРОДАЁМ WBNB (zeroForOne=false) ===')
const data = (amount, limit, zfo) =>
  encodeFunctionData({
    abi,
    functionName: 'swap',
    args: ['0x0000000000000000000000000000000000000001', zfo, amount, limit, '0x'],
  })

for (const amount of [10n ** 14n, 10n ** 15n, 10n ** 16n]) {
  try {
    const r = await client.call({
      to: POOL,
      data: data(amount, MAX_SQRT - 1n, false),
      gas: 3_000_000n,
    })
    console.log(`  ${amount} wei → OK: ${r.data}`)
  } catch (e) {
    console.log(`  ${amount} wei → ${String(e.shortMessage || e.message).split('\n')[0].slice(0, 90)}`)
  }
}

console.log('')
console.log('=== ПРЯМОЙ ВЫЗОВ swap: ПОКУПАЕМ WBNB (zeroForOne=true) ===')
for (const amount of [10n ** 16n, 10n ** 17n]) {
  try {
    const r = await client.call({
      to: POOL,
      data: data(amount, MIN_SQRT + 1n, true),
      gas: 3_000_000n,
    })
    console.log(`  ${amount} wei → OK: ${r.data}`)
  } catch (e) {
    console.log(`  ${amount} wei → ${String(e.shortMessage || e.message).split('\n')[0].slice(0, 90)}`)
  }
}