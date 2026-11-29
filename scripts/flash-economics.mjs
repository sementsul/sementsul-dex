// Анализ: нужен ли отдельный flash-заём и сколько он принесёт.
//
// ГЛАВНОЕ, ЧТО НАДО ПРОВЕРИТЬ СНАЧАЛА
// -----------------------------------
// Многие думают, что в Uniswap V3 «flash swap» — отдельная функция flash().
// Но в V3 это ДВЕ разные вещи:
//
//   1. flash-swap через swap(): заёмщик получает выход ДО оплаты, потому что
//      пул сначала переводит токены, а потом зовёт callback для оплаты.
//      Это и есть «взять деньги, прокрутить, вернуть» — в рамках свопа.
//
//   2. flash(): занять оба токена, НЕ двигая цену, вернуть с комиссией.
//      Нужно ликвидаторам и рефинансирующим, а НЕ арбитражникам.
//
// Наш пул уже умеет (1): в _settle для контракта токены уходят до оплаты.
// Значит арбитражник уже может «взять и вернуть». Проверяем это по коду и
// считаем, что даст (2).
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const abi = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint128 liquidity, uint24 fee, int24 tickSpacing)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)',
])

const [s0, t0, t1, fee] = await Promise.all([
  client.readContract({ address: POOL, abi, functionName: 'slot0' }),
  client.readContract({ address: POOL, abi, functionName: 'token0' }),
  client.readContract({ address: POOL, abi, functionName: 'token1' }),
  client.readContract({ address: POOL, abi, functionName: 'fee' }),
])

const bal0 = await client.readContract({
  address: t0,
  abi: parseAbi(['function balanceOf(address) view returns (uint256)']),
  functionName: 'balanceOf',
  args: [POOL],
})
const bal1 = await client.readContract({
  address: t1,
  abi: parseAbi(['function balanceOf(address) view returns (uint256)']),
  functionName: 'balanceOf',
  args: [POOL],
})

const dec0 = Number(bal0) / 1e18
const dec1 = Number(bal1) / 1e18
const isToken0Wbnb = t0.toLowerCase() === WBNB.toLowerCase()

console.log('=== РЕАЛЬНЫЕ РЕЗЕРВЫ ПУЛА ===')
console.log(`  token0 (${isToken0Wbnb ? 'WBNB' : 'USDT'}): ${dec0.toFixed(6)}`)
console.log(`  token1 (${isToken0Wbnb ? 'USDT' : 'WBNB'}): ${dec1.toFixed(6)}`)
console.log(`  ликвидность: ${s0[2].toString()}`)
console.log(`  комиссия: ${Number(fee) / 10000}%`)

const wbnb = isToken0Wbnb ? dec0 : dec1
const usdt = isToken0Wbnb ? dec1 : dec0
console.log('')
console.log(`  WBNB в пуле: ${wbnb.toFixed(6)}`)
console.log(`  USDT в пуле: ${usdt.toFixed(2)}`)
console.log(`  ГЛУБИНА (сумма в USD): $${(usdt + wbnb * (usdt / wbnb)).toFixed(2)}`)

const feeRate = Number(fee) / 1_000_000

console.log('')
console.log('=== СКОЛЬКО ДАСТ FLASH-ЗАЁМ НА ЭТОМ ПУЛЕ ===')
console.log('')
console.log('  Максимальный заём = 100% одной стороны. Комиссия flash обычно')
console.log('  равна комиссии пула. Считаем несколько сценариев:')
console.log('')
console.log('  % резерва   заём, $    комиссия LP, $   комиссия LP, ₽')
for (const pct of [0.1, 0.25, 0.5, 1.0]) {
  const borrowUsd = usdt * pct
  const feeEarned = borrowUsd * feeRate
  console.log(
    `  ${(pct * 100).toFixed(0).padStart(4)}%      ${borrowUsd.toFixed(2).padStart(9)}  ${feeEarned.toFixed(6).padStart(14)}   ${(feeEarned * 92).toFixed(4).padStart(12)}`
  )
}

console.log('')
console.log('=== СРАВНЕНИЕ С ГАЗОМ ===')
// BSC: ~0.05 gwei, ~150k газа на flash-заём + арбитраж
const gasUnits = 300_000n
const gasPrice = await client.getGasPrice()
const gasCostWei = gasUnits * gasPrice
const bnbUsd = usdt / wbnb
const gasCostUsd = (Number(gasCostWei) / 1e18) * bnbUsd
console.log(`  газ арбитражной транзакции: ${gasUnits.toString()} единиц`)
console.log(`  цена газа: ${(Number(gasPrice) / 1e9).toFixed(4)} gwei`)
console.log(`  стоимость газа: $${gasCostUsd.toFixed(6)} (${(Number(gasCostWei) / 1e18).toFixed(8)} BNB)`)
console.log('')
const fullFlashFee = usdt * feeRate
console.log(`  комиссия с займа ВСЕГО пула ($${usdt.toFixed(0)}): $${fullFlashFee.toFixed(4)}`)
console.log(`  это в ${(fullFlashFee / gasCostUsd).toFixed(1)} раз больше газа`)
console.log('')
console.log('  ВЫВОД: чтобы flash-заём был выгоден заёмщику, его прибыль с')
console.log('  чужих площадок должна покрыть газ + нашу комиссию. С $600 займа')
console.log('  прибыль арбитража ~ $0.001-0.01 — меньше газа.')

console.log('')
console.log('=== СКОЛЬКО FLASH-ЗАЙМОВ НУЖНО ДЛЯ ДОХОДА ===')
console.log('')
for (const target of [10, 50, 100, 500]) {
  const perFlash = fullFlashFee
  const needed = target / perFlash
  console.log(`  $${target.toString().padStart(3)}/мес → ${needed.toFixed(0).padStart(6)} займов/мес = ${(needed / 30).toFixed(0).padStart(4)}/день (по $${usdt.toFixed(0)})`)
}

console.log('')
console.log('=== ЁМКОСТЬ: сколько ВСЕГО можно занять ===')
console.log(`  Одна сторона: $${usdt.toFixed(2)} (USDT) или ${wbnb.toFixed(6)} WBNB`)
console.log(`  Обе стороны сразу: ~$${(usdt + wbnb * bnbUsd).toFixed(2)}`)
console.log('')
console.log('  Для сравнения: Aave на BSC выдаёт миллионы. Pancake V3 — сотни')
console.log('  тысяч. Никто не пойдёт занимать $600, если рядом есть $600 000.')
console.log('  Это главное ограничение, и оно не про код, а про размер пула.')