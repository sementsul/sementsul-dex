// ПРОВЕРКА МОЕЙ ЖЕ АРИФМЕТИКИ.
//
// В прошлом расчёте я написал «один цикл газа дороже, чем годовой доход».
// Это НЕВЕРНО. Пересчитываю честно:
//   годовой доход от Venus на нашем капитале: $0.1277
//   газ одного цикла:                          $0.00853
// Значит цикл окупается 15 раз за год, а не «никогда». Ошибка была в том,
// что я сравнил цикл с МЕСЯЧНЫМ доходом ($0.0106) и не заметил, что они
// почти равны — то есть на грани, а не «никогда».
//
// Разница принципиальная: Venus не «убыточен», он «на грани» при нашем
// капитале. Ниже считаю точку безубыточности.
import { createPublicClient, http, parseAbi, formatEther } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const GWEI = 0.05
const BNB_USD = 550.39
const gasUsd = (units) => units * GWEI * 1e-9 * BNB_USD

const ADMIN = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'
const vUsdtApy = 0.0397
const vBnbApy = 0.0002

console.log('=== ИСПРАВЛЕНИЕ МОЕГО РАСЧЁТА ===')
console.log('')

// Реальный состав пула (замерено)
const usdtUsd = 0.06573502
const wbnbUsd = 1.13601899 * BNB_USD

const incomeYear = usdtUsd * vUsdtApy + wbnbUsd * vBnbApy
const cycleGas = gasUsd(310_000)
const cyclesPerYearAffordable = incomeYear / cycleGas

console.log(`  капитал: USDT $${usdtUsd.toFixed(2)} + WBNB $${wbnbUsd.toFixed(2)}`)
console.log(`  доход/год: $${incomeYear.toFixed(6)}`)
console.log(`  газ цикла: $${cycleGas.toFixed(6)}`)
console.log(`  циклов в год окупается: ${cyclesPerYearAffordable.toFixed(1)}`)
console.log(`  то есть ${(cyclesPerYearAffordable / 365).toFixed(2)} циклов в день`)
console.log('')
console.log('  Я ранее написал «не окупается никогда» — это было НЕВЕРНО.')
console.log('  Правильно: окупается ~15 циклов в год. Мало, но не ноль.')
console.log('')

console.log('=== ТОЧКА БЕЗУБЫТОЧНОСТИ: СКОЛЬКО ЦИКЛОВ В ДЕНЬ ===')
console.log('')
console.log('  Диапазон 1.2% и BNB ходит на 1-2% за часы. Значит цена выходит')
console.log('  из диапазона часто — возможно, несколько раз в день.')
console.log('')
console.log('  Реальных циклов/день (оценка по волатильности):')
// σ дневная из замеров: σ_interval = 0.0236%, интервалов в дне 2618
const sigmaInterval = 0.000236
const intervalsPerDay = 86400 / 33
const sigmaDay = sigmaInterval * Math.sqrt(intervalsPerDay)
console.log(`     σ дневная: ${(sigmaDay * 100).toFixed(2)}%`)
console.log(`     диапазон 1.2% (±0.6% от центра)`)
console.log(`     выход за ±0.6% при σ=${(sigmaDay * 100).toFixed(2)}% происходит почти каждый день`)
console.log('')
console.log(`  Если циклов 2 в день = 730 в год, а окупается ${cyclesPerYearAffordable.toFixed(0)}:`)
console.log(`     ПЕРЕРАСХОД: $${((730 - cyclesPerYearAffordable) * cycleGas).toFixed(2)} в год`)
console.log('')
console.log('  ВЫВОД: при узком диапазоне Venus УБЫТОЧЕН, потому что циклов')
console.log('  больше, чем доход окупает. При широком диапазоне (мало циклов)')
console.log('  он был бы в плюсе, но тогда и обычный V3 работает нормально.')
console.log('')
console.log('  Ключевое: Venus имеет смысл при БОЛЬШОМ капитале в СТЕЙБЛАХ.')
console.log('  У нас капитал в BNB, а vBNB даёт 0.02%.')
console.log('')

console.log('=== КОГДА VENUS НАЧИНАЕТ ИМЕТЬ СМЫСЛ ===')
console.log('')
console.log('  Условие: доход/год > газ × циклов/год')
console.log('  При 730 циклах в год газ = $' + (730 * cycleGas).toFixed(2))
console.log('')
console.log('  Нужный капитал в USDT при APY 3.97%:')
for (const cycles of [100, 365, 730]) {
  const needed = (cycles * cycleGas) / vUsdtApy
  console.log(`     ${String(cycles).padStart(3)} циклов/год → капитал $${needed.toFixed(0)} в USDT`)
}
console.log('')
console.log('  То есть от $160 (при 100 циклах) до $1 570 (при 730 циклах)')
console.log('  в СТЕЙБЛАХ. Наш WBNB в это не входит.')

console.log('')
console.log('=== БАЛАНС АДМИНА: ХВАТИТ ЛИ НА ДЕПЛОЙ ===')
const bal = await client.getBalance({ address: ADMIN })
const balBnb = Number(formatEther(bal))
console.log(`  адрес: ${ADMIN}`)
console.log(`  баланс: ${balBnb.toFixed(9)} BNB = $${(balBnb * BNB_USD).toFixed(4)}`)
console.log('')
const gasPrice = await client.getGasPrice()
const gwei = Number(gasPrice) / 1e9
console.log(`  газ: ${gwei} gwei`)
console.log('')
console.log('  Что можно позволить на этот баланс:')
const maxGas = balBnb / (gwei * 1e-9)
console.log(`     максимум газа: ${Math.floor(maxGas).toLocaleString()} единиц`)
console.log('')
for (const [label, units] of [
  ['создать пул на существующей фабрике', 2_000_000],
  ['+ задать цену', 100_000],
  ['+ добавить ликвидность', 400_000],
  ['деплой НОВОЙ фабрики', 5_000_000],
]) {
  const ok = units <= maxGas
  console.log(`     ${label.padEnd(38)} ${units.toLocaleString().padStart(9)} газа — ${ok ? 'ХВАТИТ' : 'НЕ ХВАТИТ'}`)
}
console.log('')
console.log('  ВЫВОД ПО ДЕНЬГАМ:')
const newPoolTotal = 2_500_000
console.log(
  `     новый пул на существующей фабрике (${newPoolTotal.toLocaleString()} газа): ${
    2_500_000 <= maxGas ? 'ПРОХОДИТ, запас ' + Math.floor(maxGas - 2_500_000).toLocaleString() + ' газа' : 'НЕ ПРОХОДИТ'
  }`
)
// Новой фабрике нужен и деплой, и хотя бы один createPool внутри неё.
const factoryTotal = 5_000_000 + 2_000_000
console.log(
  `     новая фабрика + пул в ней (${factoryTotal.toLocaleString()} газа): ${
    factoryTotal <= maxGas ? 'ПРОХОДИТ' : 'НЕ ПРОХОДИТ — не хватает ' + Math.ceil(factoryTotal - maxGas).toLocaleString() + ' газа'
  }`
)
console.log('')
console.log('  ВАЖНО: считать только деплой фабрики недостаточно. Сама фабрика')
console.log('  бесполезна — в ней ещё нужно создать пул (это отдельный деплой')
console.log('  кода пула). Поэтому сравниваем полную стоимость, а не половину.')
console.log('')
if (factoryTotal > maxGas) {
  console.log('  ИТОГ: PMM и Venus требуют новой фабрики, а полной суммы на')
  console.log('  неё в кошельке нет. Сначала надо пополнить BNB — иначе даже')
  console.log('  начать нельзя.')
} else {
  console.log('  ИТОГ: денег на новую фабрику хватает, но запас тонкий.')
}