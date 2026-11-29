// Уточнение: зависание или просто дорогой проход по тикам?
//
// Прошлый тест дал «ЗАВИСАЕТ» на лимите 3 000 000 газа, а на 30 000 000 —
// «другое» с неразборчивым текстом. Это важно различить:
//
//   • если на большом лимите вызов ЗАВЕРШАЕТСЯ — это не дефект, а просто
//     дорогой обход пустых тиков. Тогда достаточно поднять лимит газа,
//     и «продажа WBNB не работает» — неверный вывод;
//   • если не завершается НИ НА КАКОМ лимите — цикл не сходится, и это
//     настоящий дефект.
//
// Разница принципиальная, поэтому проверяем аккуратно и печатаем точный
// текст ошибки.
import { createPublicClient, http, parseAbi, encodeFunctionData } from 'viem'
import { bsc } from 'viem/chains'

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const MIN_SQRT = 4295128739n
const MAX_SQRT = 1461446703485210103287273052203988822378723970342n

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 120_000 }),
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

console.log('=== ПРОДАЖА 0.001 WBNB ПРИ РАЗНЫХ ЛИМИТАХ ГАЗА ===')
console.log('  (предел RPC — 16 777 216, выше узел отклонит сам)')
console.log('')
for (const gas of [3_000_000n, 8_000_000n, 16_000_000n]) {
  const t0 = Date.now()
  try {
    const r = await client.call({
      to: POOL,
      data: data(false, 10n ** 15n, MAX_SQRT - 1n),
      gas,
    })
    console.log(`  газ ${gas.toString().padStart(9)}: ЗАВЕРШИЛСЯ, ответ ${r.data}  (${Date.now() - t0} мс)`)
  } catch (e) {
    const full = String(e.shortMessage || e.message)
    const cause = e.cause ? String(e.cause.message || '').slice(0, 120) : ''
    console.log(`  газ ${gas.toString().padStart(9)}: ${full.split('\n')[0].slice(0, 70)}  (${Date.now() - t0} мс)`)
    if (cause) console.log(`             причина: ${cause}`)
  }
}

console.log('')
console.log('=== ТО ЖЕ, НО С БЛИЖНИМ ЛИМИТОМ ЦЕНЫ ===')
console.log('  Вместо края диапазона ставим лимит в 1 тик от текущей цены.')
console.log('  Если дело в бесконечном обходе пустых тиков, то с близким')
console.log('  лимитом вызов завершится сразу.')
console.log('')
// sqrtRatioAtTick(-63280) — следующий тик вверх
const nextTickSqrt = 3348424753360241903810904064n
for (const [label, limit] of [
  ['лимит = следующий тик', nextTickSqrt],
  ['лимит чуть выше', nextTickSqrt + 1n],
]) {
  try {
    const r = await client.call({
      to: POOL,
      data: data(false, 10n ** 15n, limit),
      gas: 3_000_000n,
    })
    console.log(`  ${label.padEnd(24)}: ЗАВЕРШИЛСЯ, ответ ${r.data}`)
  } catch (e) {
    console.log(`  ${label.padEnd(24)}: ${String(e.shortMessage || e.message).split('\n')[0].slice(0, 60)}`)
  }
}

console.log('')
console.log('=== КАК ЭТО ЧИТАТЬ ===')
console.log('  Если с близким лимитом вызов завершается, а с дальним висит на')
console.log('  любом лимите газа — значит цикл уходит в долгий обход пустых')
console.log('  тиков вверх, где ликвидности нет. Это всё равно дефект (любая')
console.log('  сделка, которой нужен остаток, не завершится), но механизм')
console.log('  другой: не «нет прогресса», а «прогресс есть, но пустой».')