// ВАШИ 3 ЦЕНТА: РАЗБОР ДО КОНЦА.
//
// Факт: 3 цента на своём пуле. Проверяю, что это значит и что осталось
// после вычета потерь от движения цены.
//
// Главный вопрос, который решает всё:
//   СВОП БЫЛ ОТ РЕТЕЙЛА или от АРБИТРАЖНОГО БОТА?
//
//   Ретейл: платит комиссию по своей воле. Пул получает $0.03 ЧИСТЫМИ.
//   Арбитраж: бот забирает разницу. Пул получает $0.03 комиссии,
//             но ТЕРЯЕТ примерно столько же на движении цены.
const COMMISSION = 0.0005 // 0.05%

console.log('=== 1. ПРОВЕРКА АРИФМЕТИКИ ===')
console.log('')
console.log('  3 цента при комиссии 0.05% => объём свопа:')
const vol = 0.03 / COMMISSION
console.log(`     $0.03 / 0.0005 = $${vol.toFixed(0)}`)
console.log('')
console.log('  Это правдоподобно. Своп на $60 в тонком пуле — обычное дело.')
console.log('  Математика сходится: комиссия ровно 0.05%.')
console.log('')

console.log('=== 2. ПОЧЕМУ НА СВОЁМ ПУЛЕ ЭТО ВОЗМОЖНО, А НА PANCAKE НЕТ ===')
console.log('')
console.log('  Вы были ЕДИНСТВЕННЫМ LP в своём пуле => ваша доля 100%.')
console.log('  В Pancake с $636 ваша доля 0.00616%.')
console.log('')
console.log('  На одном и том же свопе $60:')
console.log('     свой пул (доля 100%):        $0.030000')
const pancakeShare = 0.0000616
console.log(`     Pancake (доля ${(pancakeShare * 100).toFixed(5)}%):   $${(vol * COMMISSION * pancakeShare).toFixed(8)}`)
console.log('')
console.log(`  РАЗНИЦА: ${Math.round(1 / pancakeShare).toLocaleString()}x`)
console.log('')
console.log('  >>> Я ЭТО НЕДООЦЕНИЛ РАНЬШЕ. Я говорил «наш пул пуст, его APR = 0,')
console.log('  >>> доход $0». Это верно только пока в пуле нет оборота.')
console.log('  >>> Но КОГДА оборот есть, вы забираете ВСЁ, а не 0.006%.')
console.log('  >>> Это и есть настоящий аргумент за собственный пул —')
console.log('  >>> не «лучшая математика», а «вы единственный получатель».')

console.log('')
console.log('=== 3. ГЛАВНОЕ: КОМИССИИ ЭТО НЕ ПРИБЫЛЬ ===')
console.log('')
console.log('  Если своп был от АРБИТРАЖНОГО БОТА, он забрал разницу.')
console.log('  Считаю, при каком отклонении цены это было:')
console.log('')
console.log('  комиссия  объём   прибыль бота при отклонении   убыток пула (LVR)   ЧИСТО пулу')
for (const gap of [0.0005, 0.001, 0.0015, 0.002, 0.003]) {
  const botProfit = vol * (gap / 2 - COMMISSION)
  const poolLVR = vol * (gap / 2)
  const poolFee = vol * COMMISSION
  const poolNet = poolFee - poolLVR
  console.log(
    `  ${(COMMISSION * 100).toFixed(2)}%   $${vol}    ${(gap * 100).toFixed(2)}% -> ${botProfit >= 0 ? '+' : ''}$${botProfit.toFixed(4)}        $${poolLVR.toFixed(4)}          ${poolNet >= 0 ? '+' : ''}$${poolNet.toFixed(4)}`
  )
}
console.log('')
console.log('  КЛЮЧЕВАЯ ТОЧКА: при отклонении 0.10% (gap/2 = 0.05% = комиссия)')
console.log('  бот входит ровно на пороге, а пул получает РОВНО НОЛЬ:')
const exact = vol * COMMISSION - vol * 0.001 / 2
console.log(`     комиссия $${(vol * COMMISSION).toFixed(4)} - LVR $${(vol * 0.001 / 2).toFixed(4)} = $${exact.toFixed(4)}`)
console.log('')
console.log('  Это ровно та теорема, что я выводил: пул безубыточен на')
console.log('  арбитраже только при f = gap/2, и при этом бот тоже на нуле.')
console.log('  Реально бот входит при gap/2 > f, значит LVR БОЛЬШЕ комиссии.')
console.log('')
console.log('  >>> Значит: если это был арбитраж, ваши 3 цента комиссии')
console.log('  >>> сопровождались потерей 3+ центов на стоимости позиции.')
console.log('  >>> Если это был РЕТЕЙЛ — 3 цента ЧИСТЫЕ.')

console.log('')
console.log('=== 4. КАК ОТЛИЧИТЬ ОДНО ОТ ДРУГОГО ===')
console.log('')
console.log('  Признак ретейла: цена в пуле ПОСЛЕ свопа осталась близко')
console.log('  к цене Pancake. Ретейл не пытается выровнять цены.')
console.log('')
console.log('  Признак арбитража: после свопа цена в нашем пуле подтянулась')
console.log('  к Pancake. Именно это и делает бот.')
console.log('')
console.log('  Проверить можно по своему tx или по истории свопов:')
console.log('  если своп двигал тик к цене Pancake — это арбитраж.')

console.log('')
console.log('=== 5. СКОЛЬКО НУЖНО ДЛЯ ПОСТОЯННОГО ДОХОДА ===')
console.log('')
console.log('  Ваши 3 цента — РЫВОК. Считаю, что нужно для стабильности:')
console.log('')
console.log('  цель/мес    нужен оборот/день   свопов по $60/день   газ/мес')
const GAS_PER_SWAP = 0.0039 // 120 310 газа = $0.0039 (замерено)
for (const target of [1, 5, 30, 100]) {
  const needDay = target / COMMISSION / 30
  const swapsPerDay = needDay / vol
  const gasMonth = swapsPerDay * 30 * GAS_PER_SWAP
  console.log(
    `  $${String(target).padStart(3)}       $${Math.round(needDay).toLocaleString().padStart(9)}          ${Math.round(swapsPerDay).toString().padStart(6)}            $${gasMonth.toFixed(2)}`
  )
}
console.log('')
console.log('  ВАЖНО: газ здесь платит ТОТ, КТО ДЕЛАЕТ СВОП, а не LP.')
console.log('  Если свопы делает ваш же бот — газ ваш, и его надо вычесть.')
console.log('  Если свопы делают чужие — газ их, и он не влияет на ваш доход.')

console.log('')
console.log('=== 6. ЧТО ЭТО ЗНАЧИТ ПРАКТИЧЕСКИ ===')
console.log('')
console.log('  ПЛОХАЯ НОВОСТЬ: рывок нельзя превратить в ставку.')
console.log('  3 цента за минуты = 496% APR в пересчёте, но повторить')
console.log('  это 288 раз в сутки нечем — нужен постоянный поток свопов.')
const perMin = 0.03 / 5
console.log(`  При 3 центах за 5 минут: $${(perMin * 1440).toFixed(2)}/день = $${(perMin * 1440 * 365).toFixed(0)}/год`)
console.log('')
console.log('  ХОРОШАЯ НОВОСТЬ: сам механизм работает и он ваш.')
console.log('  Вы доказали главное — в своём пуле вы получаете ВСЁ,')
console.log('  а не 0.006%. Это фундаментальное преимущество, и оно реально.')
console.log('')
console.log('  ЧТО НУЖНО, ЧТОБЫ ЭТО СТАЛО ДОХОДОМ:')
console.log('     1. постоянный поток свопов (не арбитражных!);')
console.log('     2. ликвидность в пуле, иначе свопы ревертят;')
console.log('     3. цена внутри диапазона, иначе свопы уходят мимо.')
console.log('')
console.log('  Пункт 1 — единственный, который вы не контролируете.')
console.log('  Но у вас есть бот, который может генерировать поток.')
console.log('  Вопрос в том, будет ли этот поток ЧИСТЫМ или арбитражным.')

console.log('')
console.log('=== 7. ИТОГ ОДНОЙ СТРОКОЙ ===')
console.log('')
console.log('  Ваши 3 цента реальны и доказывают, что свой пул выгоднее')
console.log('  Pancake в 16 000 раз на том же объёме.')
console.log('  Но это был рывок, а не ставка.')
console.log('  Ставка появится только когда будет постоянный оборот.')
console.log('  Пока ликвидность в пуле 0 — дохода нет вообще (ΔfeeGrowth = 0).')