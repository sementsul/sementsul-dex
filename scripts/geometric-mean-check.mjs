// РЕШАЮЩАЯ ЗАКОНОМЕРНОСТЬ: ПО КАКОЙ ЦЕНЕ РЕАЛЬНО ПРОДАЁТСЯ BNB.
//
// Тест показал: 1.8154 BNB в диапазоне [$551-$560] превратились в $1008.
// Делим: 1008 / 1.8154 = $555.3.
//
// Это не случайность. Для односторонней позиции Uniswap V3 отношение
// "сколько USDT получили" / "сколько BNB внесли" равно ГЕОМЕТРИЧЕСКОМУ
// СРЕДНЕМУ границ диапазона: sqrt(lower * upper).
//
// Следствие, которое всё меняет: LP НЕ ВЫБИРАЕТ цену продажи.
// Он выбирает только диапазон, а цена продажи получается сама —
// и она всегда НИЖЕ верхней границы.
//
// Проверяю формулу на данных теста и считаю варианты.
const W_BNB = 1.8154 // вложено BNB (~$1000 при $550.8)
const PRICE_NOW = 550.8

console.log('=== ПРОВЕРКА ФОРМУЛЫ НА ДАННЫХ ТЕСТА ===')
const got = 1008 // измерено в тесте
const avgReal = got / W_BNB
const geo = Math.sqrt(551 * 560)
console.log(`  вложено:            ${W_BNB} BNB`)
console.log(`  получено (замер):   $${got}`)
console.log(`  фактическая цена:   $${avgReal.toFixed(2)} за BNB`)
console.log(`  геом. среднее [$551,$560]: $${geo.toFixed(2)}`)
console.log(`  расхождение:        $${Math.abs(avgReal - geo).toFixed(2)} (округление)`)
console.log('')
console.log('  ФОРМУЛА ПОДТВЕРЖДЕНА. Цена продажи = sqrt(lower * upper).')
console.log('  Комиссии в этой цифре — доли цента, то есть НОЛЬ.')
console.log('')

console.log('=== ЧТО ЭТО ЗНАЧИТ ДЛЯ КАЖДОГО ДИАПАЗОНА ===')
console.log('')
console.log('  диапазон        цена продажи   vs рынок $550.8')
const ranges = [
  [581, 590],
  [551, 590],
  [551, 560],
  [581, 620],
  [500, 590],
  [551, 700],
  [610, 649],
  [610, 700],
]
for (const [lo, hi] of ranges) {
  const g = Math.sqrt(lo * hi)
  const diff = ((g - PRICE_NOW) / PRICE_NOW) * 100
  const sign = diff >= 0 ? '+' : ''
  console.log(`  $${lo}-$${hi}`.padEnd(16) + `$${g.toFixed(2)}`.padStart(11) + `      ${sign}${diff.toFixed(2)}%`)
}
console.log('')
console.log('  ЧИТАЕМ:')
console.log('  Чем ШИРЕ диапазон, тем НИЖЕ цена продажи — она тянется к')
console.log('  нижней границе. Это обратное тому, что нужно:')
console.log('')
console.log('  [$581-$590] -> продажа по $585.4  (узко, хорошо)')
console.log('  [$551-$590] -> продажа по $570.2  (шире, ХУЖЕ на $15)')
console.log('  [$551-$700] -> продажа по $621.2  (широко вверх, лучше — но редко)')
console.log('')
console.log('  Поэтому совет «широкий диапазон $500-$590» даёт продажу по')
console.log(`  $${Math.sqrt(500 * 590).toFixed(2)} при рынке $550.8 — то есть продажу В УБЫТОК на ${(((Math.sqrt(500 * 590) - PRICE_NOW) / PRICE_NOW) * 100).toFixed(0)}%.`)
console.log('')

console.log('=== ГЛАВНЫЙ ВОПРОС: КОГДА СЕТКА ВЫГОДНА ===')
console.log('')
const SELL_LO = 551
const SELL_HI = 560
const sellPrice = Math.sqrt(SELL_LO * SELL_HI)
const usdtAfter = W_BNB * sellPrice
console.log(`  Продали ${W_BNB} BNB, получили $${usdtAfter.toFixed(2)} по $${sellPrice.toFixed(2)}.`)
console.log('')
console.log('  Чтобы выиграть, надо откупить BNB ДЕШЕВЛЕ $' + sellPrice.toFixed(2) + '.')
console.log('')
console.log('  цена откупа    получим BNB    vs было    результат')
for (const p of [500, 520, 540, 550, 555, 560, 569, 590]) {
  const back = usdtAfter / p
  const delta = back - W_BNB
  const pct = (delta / W_BNB) * 100
  const verdict = delta > 0 ? 'ПЛЮС' : 'МИНУС'
  console.log(
    `  $${String(p).padEnd(12)} ${back.toFixed(4).padStart(10)}   ${(delta >= 0 ? '+' : '') + delta.toFixed(4)}`.padEnd(46) +
      `${(pct >= 0 ? '+' : '') + pct.toFixed(2)}%  ${verdict}`
  )
}
console.log('')
console.log('  Точка безубыточности — ровно $' + sellPrice.toFixed(2) + '.')
console.log('  Всё, что выше — потеря BNB. Всё, что ниже — прибыль.')
console.log('')

console.log('=== ЭКОНОМИКА ШАГА СЕТКИ НА $1000 ===')
console.log('')
const GAS_STEP = 1_030_925 // замерено в тесте
const GWEI = 0.05
const BNB_USD = PRICE_NOW
const gasUsd = (GAS_STEP * GWEI * 1e-9 * BNB_USD)
console.log(`  газ на шаг (закрыть+открыть): ${GAS_STEP.toLocaleString()} = $${gasUsd.toFixed(4)}`)
console.log(`  ваш капитал: $1000`)
console.log(`  газ как доля капитала: ${((gasUsd / 1000) * 100).toFixed(4)}%`)
console.log('')
console.log('  Чтобы сетка окупалась, каждый полный цикл должен давать больше:')
console.log(`     $${gasUsd.toFixed(4)} на круг`)
console.log('')
console.log('  Один полный круг (продали на $555, откупили на $550) даёт:')
const cycleProfit = (usdtAfter / 550 - W_BNB) * 550
console.log(`     ${(usdtAfter / 550 - W_BNB).toFixed(4)} BNB = $${cycleProfit.toFixed(2)}`)
console.log(`     это ${(cycleProfit / gasUsd).toFixed(0)}x больше газа — сетка окупается`)
console.log('')
console.log('  НО: круг засчитывается только если цена РЕАЛЬНО вернулась ниже')
console.log(`  $${sellPrice.toFixed(2)}. Если ушла выше — вы в USDT и ждёте.`)

console.log('')
console.log('=== СКОЛЬКО РАЗ ЦЕНА ВОЗВРАЩАЕТСЯ ===')
console.log('')
console.log('  По замеру волатильности (σ день = 1.21%):')
console.log('  вероятность, что цена вырастет на 1.7% (до $560) и вернётся:')
console.log('   • дойти до $560 за день: 16.4%')
console.log('   • дойти за 7 дней: 59.8%')
console.log('')
console.log('  Круг требует ДВУХ событий: вверх И обратно вниз.')
console.log('  Если каждое ~50%, круг случается примерно раз в 4 подхода.')
console.log('')
console.log('  При 1 круге в неделю: $' + cycleProfit.toFixed(2) + '/нед = $' + (cycleProfit * 4.3).toFixed(2) + '/мес')
console.log('  Газ за 2 шага на круг: $' + (gasUsd * 2).toFixed(4))
console.log('  Чистыми: $' + (cycleProfit * 4.3 - gasUsd * 2 * 4.3).toFixed(2) + '/мес на $1000')
console.log('')
console.log('  Это выглядит неплохо НА БУМАГЕ. Но:')
console.log('   1. Требует угадать, что цена вернётся. В тренде — не вернётся.')
console.log('   2. Всё это время капитал в чужом протоколе (Pancake).')
console.log('   3. Наш пул при этом ПУСТ — LP не могут выйти.')
console.log('   4. Это активная торговля, а не пассивный доход.')