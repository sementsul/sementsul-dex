// Точная причина реверта при продаже WBNB.
//
// На лимите 3 000 000 газа RPC отвечает «Transaction creation failed»
// (это его способ сказать «газа не хватило»). На 8 000 000 и 16 000 000 —
// уже нормальный реверт. Значит вызов ЗАВЕРШАЕТСЯ, просто дорого.
//
// Значит моя первая версия объяснения была неверной: это НЕ бесконечный
// цикл. Надо найти настоящую причину.
//
// Кандидаты:
//   1. NO_SWAP — обмен ничего не сделал.
//   2. OUT_TOO_HIGH — выход больше запрошенного.
//   3. Дорогой обход пустых тиков вверх, где ликвидности нет.
//   4. Что-то в оплате.
//
// Получаем точный текст причины.
import { createPublicClient, http, parseAbi, encodeFunctionData, decodeErrorResult } from 'viem'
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

// ABI ошибок с текстом-причинами, которые пул может бросить
const errorsAbi = parseAbi([
  'error Error(string reason)',
])

async function reason(zfo, amount, limit, gas = 16_000_000n) {
  try {
    const r = await client.call({ to: POOL, data: data(zfo, amount, limit), gas })
    return { ok: true, data: r.data }
  } catch (e) {
    // viem кладёт исходные данные реверта в разные места
    const raw = e.data ?? e.cause?.data ?? e.cause?.cause?.data ?? null
    const msg = String(e.shortMessage || e.message)
    let decoded = null
    if (raw) {
      try {
        decoded = decodeErrorResult({ abi: [...errorsAbi], data: raw })
      } catch {
        try {
          decoded = decodeErrorResult({ abi: abi, data: raw })
        } catch {
          decoded = null
        }
      }
    }
    return { ok: false, raw, decoded, msg: msg.split('\n')[0] }
  }
}

console.log('=== ПРОДАЖА WBNB: ТОЧНАЯ ПРИЧИНА ===')
console.log('')
for (const amount of [10n ** 15n, 10n ** 17n, 10n ** 18n]) {
  const r = await reason(false, amount, MAX_SQRT - 1n)
  const label = (Number(amount) / 1e18).toFixed(4)
  if (r.ok) {
    console.log(`  ${label} WBNB → OK: ${r.data}`)
  } else {
    console.log(`  ${label} WBNB → реверт`)
    if (r.decoded) {
      console.log(`     причина: ${JSON.stringify(r.decoded.args ?? r.decoded, (k, v) => (typeof v === 'bigint' ? v.toString() : v))}`)
    }
    if (r.raw) console.log(`     raw: ${String(r.raw).slice(0, 80)}`)
    else console.log(`     ${r.msg}`)
  }
}

console.log('')
console.log('=== ПОКУПКА WBNB ДЛЯ СРАВНЕНИЯ ===')
for (const amount of [10n ** 17n, 10n ** 18n]) {
  const r = await reason(true, amount, MIN_SQRT + 1n)
  const label = (Number(amount) / 1e18).toFixed(4)
  if (r.ok) {
    console.log(`  ${label} USDT → OK: ${r.data}`)
  } else {
    console.log(`  ${label} USDT → реверт`)
    if (r.decoded) {
      console.log(`     причина: ${JSON.stringify(r.decoded.args ?? r.decoded, (k, v) => (typeof v === 'bigint' ? v.toString() : v))}`)
    } else if (r.raw) {
      console.log(`     raw: ${String(r.raw).slice(0, 80)}`)
    } else {
      console.log(`     ${r.msg}`)
    }
  }
}

console.log('')
console.log('=== СКОЛЬКО ГАЗА НУЖНО, ЧТОБЫ ПРОДАЖА ЗАВЕРШИЛАСЬ ===')
for (const gas of [3_000_000n, 5_000_000n, 6_000_000n, 7_000_000n, 8_000_000n]) {
  const r = await reason(false, 10n ** 15n, MAX_SQRT - 1n, gas)
  const kind = r.ok
    ? 'завершился успешно'
    : r.msg.includes('creation failed')
      ? 'не хватило газа'
      : r.decoded
        ? 'реверт: ' + JSON.stringify(r.decoded.args?.[0] ?? '')
        : 'реверт без текста'
  console.log(`  газ ${gas.toString().padStart(9)}: ${kind}`)
}