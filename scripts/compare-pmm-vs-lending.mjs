// Сравнение двух вариантов по деньгам, на реальных данных BSC.
//
// ЧИСЛА, ИЗМЕРЕННЫЕ СЕЙЧАС:
//   • время блока BSC: 0.450 с
//   • блоков в году: 70 080 000
//   • Chainlink BNB/USD обновлялся 28 с назад (около 62 блоков)
//   • Venus vUSDT: APY 3.97%
//   • Venus vBNB: APY 0.02%
//   • газ 0.05 gwei, BNB $550.39
//
// Считаем, что реально даёт каждый вариант на нашем капитале.
const BLOCK_S = 0.45
const BLOCKS_YEAR = (365 * 24 * 3600) / BLOCK_S
const GWEI = 0.05
const BNB_USD = 550.39

const gasUsd = (units) => units * GWEI * 1e-9 * BNB_USD

// Наш капитал: то, что сейчас в пуле
const CAPITAL_USD = 636.08

console.log('=== ГАЗ: СКОЛЬКО СТОИТ ОДНА ОПЕРАЦИЯ ===')
console.log(`  газ ${GWEI} gwei, BNB $${BNB_USD}`)
console.log('')
for (const [label, units] of [
  ['своп (покупка WBNB)', 120_310],
  ['своп (продажа WBNB, дорогая)', 3_689_364],
  ['погашение в Venus', 180_000],
  ['внос в Venus', 130_000],
  ['итого цикл Venus (внос+вынос)', 310_000],
]) {
  console.log(`  ${label.padEnd(31)} ${units.toLocaleString().padStart(9)} = $${gasUsd(units).toFixed(6)}`)
}

console.log('')
console.log('=== ВАРИАНТ 2: ЛЕНДИНГ (Venus) ===')
console.log('')
console.log('  Идея: неактивная ликвидность лежит в Venus и приносит APY.')
console.log('  Вопрос: сколько это даёт на нашем капитале?')
console.log('')
const vUsdtApy = 0.0397
const vBnbApy = 0.0002

for (const [name, apy, portion] of [
  ['USDT в Venus (3.97%)', vUsdtApy, 0.5],
  ['BNB в Venus (0.02%)', vBnbApy, 0.5],
  ['оба (половина в каждом)', (vUsdtApy + vBnbApy) / 2, 1.0],
]) {
  const capital = CAPITAL_USD * portion
  const yearly = capital * apy
  const monthly = yearly / 12
  const daily = yearly / 365
  console.log(`  ${name}`)
  console.log(`     капитал: $${capital.toFixed(2)}, APY ${(apy * 100).toFixed(2)}%`)
  console.log(`     в год:   $${yearly.toFixed(4)}`)
  console.log(`     в месяц: $${monthly.toFixed(4)}`)
  console.log(`     в день:  $${daily.toFixed(5)}`)
  console.log('')
}

console.log('  ТЕПЕРЬ ВЫЧИТАЕМ ГАЗ:')
console.log('  Каждый раз, когда цена уходит из диапазона и возвращается,')
console.log('  нужен цикл «вынуть из Venus → отдать трейдеру» и обратно.')
const cycleGas = gasUsd(310_000)
console.log(`  Стоимость одного цикла: $${cycleGas.toFixed(6)}`)
console.log('')
const vUsdtMonthly = CAPITAL_USD * vUsdtApy / 12
console.log(`  Месячный доход со ВСЕГО капитала в vUSDT: $${vUsdtMonthly.toFixed(4)}`)
console.log(`  Циклов, которые он окупает: ${(vUsdtMonthly / cycleGas).toFixed(0)}`)
console.log('')
console.log(`  То есть: капитал $${CAPITAL_USD.toFixed(0)} в Venus даёт $${vUsdtMonthly.toFixed(2)}/мес.`)
console.log(`  Этого хватает на ${(vUsdtMonthly / cycleGas).toFixed(0)} циклов в месяц = ${(vUsdtMonthly / cycleGas / 30).toFixed(1)} в день.`)
console.log('')
console.log('  ЗВУЧИТ НЕПЛОХО — но есть три проблемы:')
console.log('')
console.log('  1. БОЛЬШАЯ ЧАСТЬ КАПИТАЛА — WBNB, а vBNB даёт 0.02% APY.')
console.log(`     Реально в Venus пойдёт только USDT, а его у нас $0.07.`)
console.log(`     Доход: $0.07 × 3.97% / 12 = $${(0.06573502 * vUsdtApy / 12).toFixed(6)} в месяц.`)
console.log('')
console.log('  2. В V3 «неактивная ликвидность» — это НЕ свободные токены.')
console.log('     Когда цена вне диапазона, позиция держит один токен целиком.')
console.log('     Но этот токен УЖЕ должен быть в пуле, чтобы обмен работал:')
console.log('     при возврате цены трейдеру нужно отдать его НЕМЕДЛЕННО, в той')
console.log('     же транзакции. Venus возвращает мгновенно, но за газ.')
console.log('')
console.log('  3. ГЛАВНОЕ: цена в нашем пуле выходит из диапазона почти всегда.')
console.log('     Диапазон 1.2%, а BNB ходит на 1-2% за часы. Значит циклов')
console.log('     будет много, и каждый стоит денег.')

console.log('')
console.log('=== ВАРИАНТ 1: PMM (цена за оракулом) ===')
console.log('')
console.log('  Chainlink BNB/USD обновлялся 28 с назад.')
const devBlocks = 28 / BLOCK_S
console.log(`  Это ${devBlocks.toFixed(0)} блоков BSC.`)
console.log('')
console.log('  За это время арбитражник видит расхождение между оракулом и')
console.log('  рынком и торгует против пула по цене оракула.')
console.log('')
console.log('  Оценим потерю. Пусть цена сдвинулась на g, а пул ещё держит')
console.log('  старую цену. Арбитражник забирает разницу. При глубине D:')
for (const gap of [0.001, 0.002, 0.005]) {
  const loss = CAPITAL_USD * gap
  console.log(`     расхождение ${(gap * 100).toFixed(1)}% → потеря ≈ $${loss.toFixed(2)} с одного окна`)
}
console.log('')
console.log('  При 28-секундной задержке таких окон за сутки:')
console.log(`     ${(86400 / 28).toFixed(0)} обновлений оракула в сутки`)
console.log('  Даже если расхождение случается в 1% обновлений:')
const windowsPerDay = (86400 / 28) * 0.01
const lossPerWindow = CAPITAL_USD * 0.001
console.log(`     ${windowsPerDay.toFixed(1)} окон × $${lossPerWindow.toFixed(2)} = $${(windowsPerDay * lossPerWindow).toFixed(2)} в день потерь`)
console.log(`     это $${(windowsPerDay * lossPerWindow * 30).toFixed(0)} в месяц — против $${vUsdtMonthly.toFixed(2)} дохода от Venus`)
console.log('')
console.log('  ВЫВОД: потери от LVR на порядки больше любого дохода от лендинга.')

console.log('')
console.log('=== СРАВНЕНИЕ В ОДНОЙ ТАБЛИЦЕ ===')
console.log('')
console.log('  вариант          доход/мес   риск/мес     сложность')
console.log(`  Venus (реально)  $${(0.06573502 * vUsdtApy / 12).toFixed(4)}      $0           средняя`)
console.log(`  Venus (если б весь капитал в USDT) $${vUsdtMonthly.toFixed(2)}   $0   средняя`)
console.log(`  PMM              $0           $${(windowsPerDay * lossPerWindow * 30).toFixed(0)}+     высокая`)
console.log('  обычный V3       $0           $0           уже есть')
console.log('')
console.log('  То есть на нашем размере капитала ОБА варианта убыточны или')
console.log('  бессмысленны. Не потому что идея плохая, а потому что $636')
console.log('  слишком мало: любая внешняя интеграция стоит дороже, чем приносит.')