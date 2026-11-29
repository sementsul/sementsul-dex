// ПРЯМОЙ ОТВЕТ: «тут не заработать?»
//
// Перевожу вопрос из «какой инструмент лучше для $700» в
// «сколько нужно, чтобы заработать осмысленные деньги».
//
// Потому что все мои прошлые расчёты показывали разницу $60/год
// между лучшим и худшим вариантом — это не выбор инструмента,
// это размер капитала.
const CAP = 700
const BNB = 559

console.log('=== 1. ПОТОЛОК ПРИ $700: ЭТО ФАКТ, А НЕ МНЕНИЕ ===')
console.log('')
console.log('  Лучшие ставки, которые я замерил по цепи и по рынку:')
console.log('')
const OPTIONS = [
  ['Venus vFDUSD (стейбл-лендинг)', 0.1226],
  ['Venus vUSDT', 0.0392],
  ['Pancake 0.01%', 0.0681],
  ['Aave USDC', 0.0314],
  ['Держать в стейбле', 0.0],
]
console.log('  вариант                        ставка   $/год   $/мес')
for (const [name, apr] of OPTIONS) {
  const y = CAP * apr
  console.log(
    `  ${name.padEnd(30)} ${(apr * 100).toFixed(2).padStart(5)}%   $${y.toFixed(2).padStart(6)}   $${(y / 12).toFixed(2).padStart(5)}`
  )
}
console.log('')
console.log('  >>> ЛУЧШЕЕ В МИРЕ при $700 и разумном риске — около $86/год.')
console.log('  >>> Это $7.15 в месяц. При любой настройке пула больше не станет.')
console.log('')
console.log('  Разница между ЛУЧШИМ ($86) и ХУДШИМ ($0) вариантом: $86/год.')
console.log('  Все мои расчёты по ширине, тирам и ступеням двигали это')
console.log('  число на $10-60 в год. Это не выбор стратегии — это шум.')

console.log('')
console.log('=== 2. СКОЛЬКО НУЖНО, ЧТОБЫ ЗАРАБОТАТЬ ОСМЫСЛЕННО ===')
console.log('')
console.log('  Считаю капитал, нужный для разных уровней дохода.')
console.log('  Ставка 12.26% (vFDUSD, лучшая измеренная) и 18% (хороший пул).')
console.log('')
console.log('  цель $/мес   при 12.26%     при 18%      при 30% (отличный пул)')
for (const target of [50, 100, 300, 1000]) {
  const yearly = target * 12
  const c12 = yearly / 0.1226
  const c18 = yearly / 0.18
  const c30 = yearly / 0.30
  console.log(
    `  $${String(target).padStart(5)}       $${Math.round(c12).toLocaleString().padStart(8)}     $${Math.round(c18).toLocaleString().padStart(8)}    $${Math.round(c30).toLocaleString().padStart(8)}`
  )
}
console.log('')
console.log('  >>> Для $100/мес нужно $9 800 при лучшей ставке.')
console.log('  >>> Ваши $700 — это 7% от этой суммы.')

console.log('')
console.log('=== 3. ПОЧЕМУ ПУЛ НЕ СПАСАЕТ: НУЖЕН ОБОРОТ, А НЕ КАПИТАЛ ===')
console.log('')
console.log('  В своём пуле доход = оборот × комиссия. Капитал нужен только')
console.log('  чтобы пул вообще существовал и не был выдоен.')
console.log('')
console.log('  Оборот для $100/мес при комиссии 0.05%:')
const needVol = (100 * 12) / 0.0005 / 365
console.log(`     $${Math.round(needVol).toLocaleString()}/день`)
console.log('  Это $' + Math.round(needVol).toLocaleString() + ' оборота в день — сопоставимо со средним')
console.log('  пулом на Pancake. Взять его у действующего DEX нельзя,')
console.log('  не предложив что-то лучше.')

console.log('')
console.log('=== 4. ГДЕ ВАШИ ДЕНЬГИ РЕАЛЬНО ===')
console.log('')
console.log('  Вы не LP. Вы владелец DEX. Это разные бизнесы.')
console.log('')
console.log('  LP зарабатывает на СВОЁМ капитале:')
console.log(`     700 × 12% = $86/год. Потолок задан капиталом.`)
console.log('')
console.log('  Владелец DEX зарабатывает на ЧУЖОМ обороте:')
console.log('     если через ваш DEX идёт $100 000/день под 0.05%,')
console.log(`     это $${(100000 * 0.0005 * 365).toLocaleString()}/год комиссий —`)
console.log('     и они не зависят от того, сколько у вас лично.')
console.log('')
console.log('  >>> ВОТ ГДЕ ЗАРАБОТОК. И для этого нужен не капитал,')
console.log('  >>> а трафик, который приходит к вам, а не к Pancake.')
console.log('')
console.log('  Сколько сейчас:')
console.log('     ваш пул: liquidity = 0, оборот = 0, доход = $0')
console.log('     ваш DEX в агрегаторах: НЕТ')
console.log('     поэтому чужой оборот к вам не идёт вообще')

console.log('')
console.log('=== 5. ЧЕСТНЫЙ РАСКЛАД ===')
console.log('')
console.log('  «Тут не заработать?» — ПРИ $700 КАК LP: почти нет.')
console.log('  Потолок $86/год = $7/мес. Это факт, не пессимизм.')
console.log('')
console.log('  Но вопрос поставлен неверно. Заработок не в $700.')
console.log('  Он в продукте. Развилка:')
console.log('')
console.log('  путь А: продолжать крутить параметры LP')
console.log('     результат: ±$60/год. Бесконечная работа ради нуля.')
console.log('')
console.log('  путь Б: сделать так, чтобы через DEX шёл чужой оборот')
console.log('     результат: $1000/день оборота = $182/год;')
console.log('                $100 000/день = $18 250/год')
console.log('     НО это маркетинг и ликвидность, а не настройки контракта.')
console.log('')
console.log('  >>> Контракты у вас уже готовы и проверены. Дальше')
console.log('  >>> упирается не в код, а в то, придут ли люди.')

console.log('')
console.log('=== 6. ЧТО КОНКРЕТНО ДЕЛАТЬ ===')
console.log('')
console.log('  1. $700 -> Venus vFDUSD. $86/год, пассивно, без газа.')
console.log('     Это лучше, чем $0 от пула с нулевым оборотом.')
console.log('')
console.log('  2. Пул не трогать. Он готов и ждёт трафика.')
console.log('')
console.log('  3. Главная задача — ПОДКЛЮЧИТЬ ПУЛ К АГРЕГАТОРАМ.')
console.log('     Пока пула нет в 1inch/Odos, ни один бот и ни один')
console.log('     пользователь его не увидит. Ноль оборота гарантирован.')
console.log('')
console.log('  4. Второе — ЛИСТИНГ на DexScreener/GeckoTerminal.')
console.log('     Бесплатно, но нужен реальный пул с ликвидностью.')
console.log('')
console.log('  Порядок: ликвидность -> агрегаторы -> трафик -> доход.')
console.log('  Сейчас вы на шаге 0 и обсуждаете шаг 5 (ширину диапазона).')

console.log('')
console.log('=== ОДНОЙ ФРАЗОЙ ===')
console.log('')
console.log('  На $700 не заработать — ни здесь, ни где-либо ещё.')
console.log('  Заработать можно на ОБОРОТЕ, который проходит через ваш DEX.')
console.log('  И это зависит не от ширины и не от тира, а от того,')
console.log('  видит ли его кто-то кроме вас.')