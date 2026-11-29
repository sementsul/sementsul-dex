// ГЛАВНЫЙ РИСК: ЧТО ЕСЛИ ЦЕНА НЕ ДОШЛА ДО ДИАПАЗОНА.
//
// Идея range order работает ТОЛЬКО если цена дойдёт до нижней границы
// диапазона. Если не дойдёт — деньги лежат в Pancake в WBNB, не принося
// комиссий, а наш пул остаётся пустым.
//
// Считаю по замерам волатильности, сделанным ранее:
//   σ за 33 с (интервал оракула) = 0.0236%
//   σ дневная = 1.21%
//   σ годовая ≈ 23% (заниженная оценка, реально 50-80%)
//
// Модель: геометрическое броуновское движение без дрейфа.
// Вопрос: какова вероятность, что цена вырастет на X% в течение T?
//
// Для GBM вероятность ДОСТИЖЕНИЯ верхней границы выше начальной:
//   P(hit) = 2 × Φ(-a / (σ√T))   где a = ln(1+X)
// Это стандартный результат для броуновского движения с барьером.
const SIGMA_DAY = 0.0121
const SIGMA_YEAR = 0.50 // реалистичная, не заниженная

function normCdf(x) {
  // аппроксимация через функцию ошибок (Abramowitz-Stegun)
  const t = 1 / (1 + 0.2316419 * Math.abs(x))
  const d = 0.3989423 * Math.exp((-x * x) / 2)
  const p =
    d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))))
  return x > 0 ? 1 - p : p
}

// Вероятность достичь уровня +a (в лог-масштабе) за время T
function probHitBarrier(a, sigma, T) {
  if (a <= 0) return 1
  return Math.min(1, 2 * (1 - normCdf(a / (sigma * Math.sqrt(T)))))
}

console.log('=== ВЕРОЯТНОСТЬ, ЧТО ЦЕНА ДОЙДЁТ ДО ДИАПАЗОНА ===')
console.log('')
console.log('  Модель GBM без дрейфа. σ дневная = 1.21%, σ годовая = 50%.')
console.log('')
console.log('  подъём   за 1 день   за 3 дня   за 7 дней   за 30 дней')
for (const pct of [0.005, 0.01, 0.017, 0.03, 0.05, 0.1]) {
  const a = Math.log(1 + pct)
  const row = [1, 3, 7, 30].map((d) => {
    const p = probHitBarrier(a, SIGMA_DAY, d)
    return `${(p * 100).toFixed(1)}%`.padStart(6)
  })
  console.log(`  ${(pct * 100).toFixed(1).padStart(5)}%   ${row.join('      ')}`)
}
console.log('')

console.log('  ЧИТАЕМ ТАБЛИЦУ:')
console.log('  Автор предлагает диапазон $581-$590 при цене $580.')
console.log('  Это подъём на 0.17% до нижней границы и 1.72% до верхней.')
console.log('')
const p017_1d = probHitBarrier(Math.log(1.0017), SIGMA_DAY, 1)
const p017_7d = probHitBarrier(Math.log(1.0017), SIGMA_DAY, 7)
const p172_7d = probHitBarrier(Math.log(1.0172), SIGMA_DAY, 7)
const p172_30d = probHitBarrier(Math.log(1.0172), SIGMA_DAY, 30)
console.log(`  дойти до НИЖНЕЙ границы (+0.17%) за день:  ${(p017_1d * 100).toFixed(1)}%`)
console.log(`  дойти до НИЖНЕЙ границы (+0.17%) за 7 дней: ${(p017_7d * 100).toFixed(1)}%`)
console.log(`  дойти до ВЕРХНЕЙ границы (+1.72%) за 7 дней: ${(p172_7d * 100).toFixed(1)}%`)
console.log(`  дойти до ВЕРХНЕЙ границы (+1.72%) за 30 дней: ${(p172_30d * 100).toFixed(1)}%`)
console.log('')
console.log('  ВАЖНО: дойти до нижней границы легко. А вот ПРОЙТИ ВЕСЬ')
console.log('  диапазон до верхней (чтобы позиция стала USDT) — уже нет.')
console.log('  А если цена вошла в диапазон и развернулась, наш WBNB')
console.log('  останется в WBNB, только частично проданным по чуть лучшей цене.')

console.log('')
console.log('=== СКОЛЬКО ВРЕМЕНИ ЦЕНА ПРОВОДИТ В УЗКОМ ДИАПАЗОНЕ ===')
console.log('')
// Ожидаемое время выхода из полосы шириной ±w при GBM
// Для полосы шириной 2w ожидаемое время первого выхода ~ w²/σ²
for (const widthPct of [0.0036, 0.01, 0.02, 0.05]) {
  const w = Math.log(1 + widthPct / 2)
  const expectedDays = (w * w) / (SIGMA_DAY * SIGMA_DAY)
  const hours = expectedDays * 24
  console.log(`  полоса ±${(widthPct / 2 * 100).toFixed(2)}% (ширина ${(widthPct * 100).toFixed(2)}%)`)
  console.log(`     ожидаемое время до выхода: ${hours.toFixed(1)} ч (${expectedDays.toFixed(2)} дн)`)
}
console.log('')
console.log('  Наш пример: диапазон 0.36% ширины. Ожидаемо цена проведёт')
console.log('  в нём около 0.2 часа = 12 минут, потом выйдет.')
console.log('')
console.log('  ЗНАЧИТ: комиссии начисляются примерно за 12 минут из каждых')
console.log('  нескольких дней ожидания. Это и есть настоящая доходность.')

console.log('')
console.log('=== РАСЧЁТ ДОХОДНОСТИ С УЧЁТОМ ВРЕМЕНИ В ДИАПАЗОНЕ ===')
console.log('')
const APR_POOL = 0.0117 // измеренный APR пула 0.05% (для всей ликвидности)
const OUR_CAPITAL = 636
const RANGE_WIDTH = 0.0036
// Наша узкая позиция при попадании получает комиссии пропорционально
// концентрации. Концентрация = ширина "эффективного" диапазона пула /
// наша ширина. Оценим эффективную ширину пула по TVL и ликвидности.
// Приближение: если бы вся ликвидность была в полосе 1%, концентрация ~100x.
// Наша полоса 0.36% => концентрация ~2.8x относительно полосы 1%.
const CONCENTRATION = 0.01 / RANGE_WIDTH // ~2.8x

const aprWhileInside = APR_POOL * CONCENTRATION
// Доля времени в диапазоне: 12 минут из ~1 дня (пока цена не ушла на 1.7%)
const minutesInside = 12
const cycleDays = 3 // среднее время до возврата цены
const timeFraction = minutesInside / 60 / 24 / cycleDays

const effectiveApr = aprWhileInside * timeFraction
const monthly = (OUR_CAPITAL * effectiveApr) / 12

console.log(`  APR пула (вся ликвидность): ${(APR_POOL * 100).toFixed(2)}%`)
console.log(`  концентрация нашей позиции: ${CONCENTRATION.toFixed(1)}x`)
console.log(`  APR пока цена ВНУТРИ: ${(aprWhileInside * 100).toFixed(2)}%`)
console.log(`  время внутри: ${minutesInside} мин за цикл ${cycleDays} дн`)
console.log(`     доля времени: ${(timeFraction * 100).toFixed(3)}%`)
console.log(`  ЭФФЕКТИВНЫЙ APR: ${(effectiveApr * 100).toFixed(2)}%`)
console.log(`  доход на $${OUR_CAPITAL}: $${monthly.toFixed(4)}/мес`)
console.log('')
console.log('  Газ цикла (замерено): 609 159 газа = $0.01676')
console.log(`  циклов, которые окупает месячный доход: ${(monthly / 0.01676).toFixed(1)}`)
console.log('')
if (monthly < 0.01676) {
  console.log('  ВЫВОД: доход за месяц МЕНЬШЕ стоимости одного цикла.')
  console.log('  Схема убыточна: чтобы вернуть деньги, нужно заплатить больше,')
  console.log('  чем заработано.')
} else {
  console.log('  Доход превышает один цикл, но едва.')
}

console.log('')
console.log('=== А ЕСЛИ ЦЕНА НЕ ВЕРНУЛАСЬ ВООБЩЕ ===')
console.log('')
console.log('  Тогда деньги остаются в Pancake в виде WBNB:')
console.log('   • наш пул пуст, LP не могут получить свои средства;')
console.log('   • комиссии не начисляются (цена вне диапазона);')
console.log('   • чтобы вернуть, нужен decreaseLiquidity + collect = газ;')
console.log('   • вернётся WBNB, то есть состав пула восстановится, но')
console.log('     всё это время LP были заблокированы.')
console.log('')
console.log('  Это не потеря денег, а ПОТЕРЯ ДОСТУПА.')
console.log('  Для LP это неотличимо от «мои деньги застряли».')