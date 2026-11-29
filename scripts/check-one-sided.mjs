// Проверка: пул односторонний? Работает ли продажа WBNB?
//
// Факт: в пуле 0.0657 USDT и 1.136 WBNB. Если цена у нижней границы
// диапазона, то ликвидности хватает только на покупку WBNB (за USDT).
// Обратная сделка — отдать WBNB, получить USDT — упрётся в то, что USDT в
// пуле почти нет.
//
// Это надо проверить, потому что от этого зависит ВСЁ:
//   • если продать WBNB нельзя, арбитраж бывает только в одну сторону;
//   • flash-заём WBNB можно выдать (он есть), а USDT — нельзя;
//   • и главное: это перекос, а не нормальное состояние.
import { createPublicClient, http, parseAbi, encodeFunctionData } from 'viem'
import { bsc } from 'viem/chains'

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const QUOTER = '0xf05aac8bb52498c59b826e092a7908c60787ccdc'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const FEE = 500

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const qAbi = parseAbi([
  'function quoteExactInputSingle(address tokenIn, address tokenOut, uint24 fee, uint256 amountIn, uint160 sqrtPriceLimitX96) returns (uint256 amountOut)',
])

async function quote(tokenIn, tokenOut, amountIn) {
  const data = encodeFunctionData({
    abi: qAbi,
    functionName: 'quoteExactInputSingle',
    args: [tokenIn, tokenOut, FEE, amountIn, 0n],
  })
  try {
    const res = await client.call({ to: QUOTER, data, gas: 3_000_000n })
    return { out: BigInt(res.data), err: null }
  } catch (e) {
    return { out: null, err: String(e.shortMessage || e.message).split('\n')[0].slice(0, 70) }
  }
}

console.log('=== НАПРАВЛЕНИЕ 1: покупаем WBNB за USDT ===')
console.log('  (это то, что делают боты: вносят USDT, забирают WBNB)')
console.log('')
for (const usd of [1, 10, 100, 500, 1000]) {
  const amt = BigInt(usd) * 10n ** 18n
  const { out, err } = await quote(USDT, WBNB, amt)
  if (out !== null) {
    const wbnb = Number(out) / 1e18
    console.log(`  ${usd.toString().padStart(5)} USDT → ${wbnb.toFixed(8)} WBNB  (цена ${(usd / wbnb).toFixed(2)})`)
  } else {
    console.log(`  ${usd.toString().padStart(5)} USDT → ОШИБКА: ${err}`)
  }
}

console.log('')
console.log('=== НАПРАВЛЕНИЕ 2: продаём WBNB за USDT ===')
console.log('  (это обратная сделка: вносим WBNB, забираем USDT)')
console.log('')
for (const w of ['0.0001', '0.001', '0.01', '0.1', '0.5', '1']) {
  const amt = BigInt(Math.round(Number(w) * 1e18))
  const { out, err } = await quote(WBNB, USDT, amt)
  if (out !== null) {
    const usd = Number(out) / 1e18
    console.log(`  ${w.padStart(7)} WBNB → ${usd.toFixed(8)} USDT  ${usd < 0.1 ? '← ЭТО МЕНЬШЕ ЧЕМ В ПУЛЕ ЕСТЬ ДОЛЖНО БЫТЬ' : ''}`)
  } else {
    console.log(`  ${w.padStart(7)} WBNB → ОШИБКА: ${err}`)
  }
}

console.log('')
console.log('=== ЧТО ЭТО ЗНАЧИТ ===')
console.log('  Если во втором направлении цифры микроскопические, значит пул')
console.log('  может только ПРОДАВАТЬ WBNB за USDT в объёме $0.07, а дальше')
console.log('  упирается: USDT в пуле кончился.')
console.log('')
console.log('  Причина: цена на нижней границе диапазона позиции. Вся')
console.log('  ликвидность уже «переварилась» в WBNB. Чтобы вернуть USDT,')
console.log('  нужен обратный поток покупок — то есть кто-то должен купить')
console.log('  WBNB за USDT и поднять цену обратно в диапазон.')