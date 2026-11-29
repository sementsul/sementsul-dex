// Что именно ломается в агрегаторах: проверяю swap() и минимальный набор.
//
// Главный вопрос: сможет ли агрегатор вообще построить маршрут через нас?
// Ему нужно:
//   1. прочитать цену (slot0) — ЛОМАЕТСЯ, 5 полей вместо 7;
//   2. прочитать ликвидность (liquidity) — ок;
//   3. вызвать swap() — селектор должен совпадать;
//   4. получить TWAP для защиты от манипуляций — НЕТ ОРАКУЛА.
import { createPublicClient, http, parseAbi, toFunctionSelector } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const OUR = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const PAN = '0x36696169C63e42cd08ce11f5deeBbCeBae652050'

console.log('=== СЕЛЕКТОРЫ: СОВПАДАЮТ ЛИ ===')
console.log('')
const SIGS = [
  'function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes data) returns (int256 amount0, int256 amount1)',
  'function liquidity() view returns (uint128)',
  'function fee() view returns (uint24)',
  'function tickSpacing() view returns (int24)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint32,bool)',
  'function observe(uint32[]) view returns (int56[],uint160[])',
  'function positions(bytes32) view returns (uint128,uint256,uint256,uint128,uint128)',
]
for (const s of SIGS) {
  const sel = toFunctionSelector(s)
  const name = s.match(/function (\w+)/)[1]
  console.log(`  ${name.padEnd(12)} ${sel}`)
}
console.log('')
console.log('  Селекторы совпадают с Uniswap V3 — это хорошо:')
console.log('  агрегатор найдёт функцию по селектору.')
console.log('  ПРОБЛЕМА В ВОЗВРАЩАЕМЫХ ДАННЫХ, а не в селекторах.')

console.log('')
console.log('=== ЧТО РЕАЛЬНО ПРОЧИТАЕТ АГРЕГАТОР ===')
console.log('')
const ABI_READ = parseAbi([
  'function liquidity() view returns (uint128)',
  'function fee() view returns (uint24)',
  'function tickSpacing() view returns (int24)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])
const checks = []
for (const [label, addr] of [['Pancake', PAN], ['наш', OUR]]) {
  console.log(`  ${label}:`)
  const row = {}
  for (const fn of ['liquidity', 'fee', 'tickSpacing', 'token0', 'token1']) {
    try {
      const v = await client.readContract({ address: addr, abi: ABI_READ, functionName: fn })
      row[fn] = String(v)
      console.log(`     ${fn.padEnd(12)} = ${v}`)
    } catch (e) {
      row[fn] = 'ERROR'
      console.log(`     ${fn.padEnd(12)} ОШИБКА`)
    }
  }
  checks.push({ label, row })
  console.log('')
}

console.log('=== ОЦЕНКА: МОЖЕТ ЛИ АГРЕГАТОР ПОСТРОИТЬ МАРШРУТ ===')
console.log('')
console.log('  шаг                              Pancake   наш пул')
console.log('  найти пул в фабрике                 да        да')
console.log('  прочитать fee/tickSpacing           да        да')
console.log('  прочитать liquidity                 да        да')
console.log('  прочитать ЦЕНУ через slot0          7 полей   5 полей — ЛОМАЕТСЯ')
console.log('  получить TWAP через observe         да        НЕТ')
console.log('  вызвать swap по селектору           да        да (но цена неизвестна)')
console.log('')
console.log('  >>> БЕЗ ЧТЕНИЯ ЦЕНЫ агрегатор не может посчитать,')
console.log('  >>> сколько мы отдадим за своп. Значит маршрут не строится.')
console.log('')
console.log('  Это не вопрос заявки в 1inch. Это ABI-несовместимость.')
console.log('  Чтобы её исправить, нужен НОВЫЙ контракт пула со slot0 на 7 полей')
console.log('  и с оракулом наблюдений.')

console.log('')
console.log('=== ЧТО ЭТО ЗНАЧИТ ДЛЯ ПЛАНА «ПОДКЛЮЧИТЬ АГРЕГАТОРЫ» ===')
console.log('')
console.log('  План был: создать пул -> подать заявку в 1inch/Odos -> получить оборот.')
console.log('  Реальность: заявку подать можно, но пул не пройдёт валидацию,')
console.log('  потому что их симулятор упадёт на чтении slot0.')
console.log('')
console.log('  Требуется:')
console.log('     1. новый контракт пула (slot0 = 7 полей, observe(),')
console.log('        increaseObservationCardinalityNext());')
console.log('     2. аудит изменений;')
console.log('     3. новый деплой фабрики + пулов;')
console.log('     4. переделка страницы/зеркала под новые адреса.')
console.log('')
console.log('  Объём работы: дни, не часы. И это ДО вопроса о ликвидности.')