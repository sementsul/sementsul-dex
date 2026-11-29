// Проверка гипотезы на цепи: зависание на ГРАНИЦЕ ДИАПАЗОНА.
//
// Гипотеза: когда цена вплотную к границе тика, где ликвидность обнуляется,
// цикл swap() не сходится — остаток суммы не тратится, цена не двигается.
//
// Отличие от «пыли» в том, что здесь это срабатывает на ЛЮБУЮ сумму, а не на
// экзотическую. Если гипотеза верна, то в нашем пуле нельзя продать WBNB
// вообще — ни на 1 wei, ни на 1000 WBNB.
//
// Проверяем прямо: пробуем продать разные суммы и смотрим, падает ли вызов
// по газу (а не по балансу/allowance).
//
// ВАЖНО про отличие от обычной ошибки:
//   • «transfer from the zero address» — дошло до оплаты, значит логика
//     прошла, ошибка только в отсутствии баланса у тестового адреса;
//   • «Transaction creation failed» при любом лимите газа — не сошлось.
import { createPublicClient, http, parseAbi, encodeFunctionData } from 'viem'
import { bsc } from 'viem/chains'

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const MIN_SQRT = 4295128739n
const MAX_SQRT = 1461446703485210103287273052203988822378723970342n

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const abi = parseAbi([
  'function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes data) returns (int256, int256)',
])
const data = (zfo, amount, limit) =>
  encodeFunctionData({
    abi,
    functionName: 'swap',
    args: ['0x0000000000000000000000000000000000000001', zfo, amount, limit, '0x'],
  })

async function attempt(zfo, amount, gas = 3_000_000n) {
  const limit = zfo ? MIN_SQRT + 1n : MAX_SQRT - 1n
  try {
    const r = await client.call({ to: POOL, data: data(zfo, amount, limit), gas })
    return { kind: 'ok', detail: r.data }
  } catch (e) {
    const msg = String(e.shortMessage || e.message).split('\n')[0]
    if (/Transaction creation failed/i.test(msg)) return { kind: 'gas', detail: msg }
    if (/transfer from the zero/i.test(msg)) return { kind: 'reached-payment', detail: msg }
    if (/UNPAID/i.test(msg)) return { kind: 'reached-payment', detail: msg }
    return { kind: 'other', detail: msg.slice(0, 70) }
  }
}

console.log('=== ПРОДАЁМ WBNB (zeroForOne = false) ===')
console.log('  Покупаем token0=USDT, отдаём token1=WBNB.')
console.log('  Цена идёт ВВЕРХ, к границе диапазона -63280.')
console.log('')
console.log('  сумма, WBNB      результат')
const sells = [
  1n, // 1 wei
  10n ** 6n, // 0.000000000001
  10n ** 12n, // 0.000001
  10n ** 15n, // 0.001
  10n ** 16n, // 0.01
  10n ** 17n, // 0.1
  10n ** 18n, // 1.0
]
for (const amount of sells) {
  const r = await attempt(false, amount)
  const label = (Number(amount) / 1e18).toFixed(12)
  const icon = r.kind === 'gas' ? 'ЗАВИСАЕТ (газ)' : r.kind === 'reached-payment' ? 'дошло до оплаты' : r.kind === 'ok' ? 'OK' : 'другое'
  console.log(`  ${label.padStart(14)}  ${icon}  ${r.kind === 'other' ? r.detail : ''}`)
}

console.log('')
console.log('=== ПОКУПАЕМ WBNB (zeroForOne = true) ===')
console.log('  Отдаём token0=USDT, покупаем token1=WBNB.')
console.log('  Цена идёт ВНИЗ, от границы внутрь диапазона.')
console.log('')
console.log('  сумма, USDT      результат')
for (const amount of [10n ** 15n, 10n ** 16n, 10n ** 17n, 10n ** 18n, 5n * 10n ** 18n]) {
  const r = await attempt(true, amount)
  const label = (Number(amount) / 1e18).toFixed(6)
  const icon = r.kind === 'gas' ? 'ЗАВИСАЕТ (газ)' : r.kind === 'reached-payment' ? 'дошло до оплаты' : r.kind === 'ok' ? 'OK' : 'другое'
  console.log(`  ${label.padStart(12)}  ${icon}  ${r.kind === 'other' ? r.detail : ''}`)
}

console.log('')
console.log('=== ПРОВЕРКА ГИПОТЕЗЫ ПРО ГАЗ ===')
console.log('  Если «зависает» — это не нехватка газа. Дадим в 10 раз больше:')
const r1 = await attempt(false, 10n ** 15n, 30_000_000n)
console.log(`  продажа 0.001 WBNB, газ 30 000 000: ${r1.kind === 'gas' ? 'ВСЁ РАВНО ЗАВИСАЕТ' : r1.kind}`)
console.log('')
console.log('  Такой лимит заведомо больше, чем нужно любой нормальной сделке.')
console.log('  Если и он не помогает — вызов не завершается, а не «не хватает газа».')