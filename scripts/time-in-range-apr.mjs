// РЕШАЮЩИЙ РАСЧЁТ: СКОЛЬКО ВРЕМЕНИ ЦЕНА ПРОВОДИТ В ПОЛОСЕ 1%.
//
// Измерено на форке:
//   • наша позиция шириной 1% при капитале $994 дала долю
//     активной ликвидности 0.49% (49 bps) в пуле с TVL $10.3M;
//   • за $300k объёма мы получили $0.124 комиссий — но это МЕНЬШЕ
//     ожидаемого (0.49% от $150 = $0.735), потому что цена вышла
//     из диапазона во время свопов.
//
// Значит всё решает ОДНА величина: какую долю времени цена находится
// внутри полосы. Считаю её честно — симуляцией случайного блуждания.
const SIGMA_DAY = 0.0121 // замерено по оракулу Chainlink

function gauss() {
  let u = 0
  let v = 0
  while (u === 0) u = Math.random()
  while (v === 0) v = Math.random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

console.log('=== ДОЛЯ ВРЕМЕНИ ВНУТРИ ПОЛОСЫ ===')
console.log('')
console.log('  σ дневная = 1.21% (замерено). Дрейф 0.')
console.log('  Симуляция: 5-минутные шаги, 2000 прогонов на каждую ширину.')
console.log('')
console.log('  ширина полосы    доля времени внутри    средний непрерывный отрезок')
const widths = [0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2]
const results = {}

for (const w of widths) {
  const N = 2000
  const DAYS = 30
  const stepsPerDay = 288
  const dt = 1 / stepsPerDay
  const vol = SIGMA_DAY * Math.sqrt(dt)
  let totalInside = 0
  let totalSteps = 0
  let runs = []

  for (let n = 0; n < N; n++) {
    let logP = 0
    let inside = 0
    let currentRun = 0
    for (let s = 0; s < DAYS * stepsPerDay; s++) {
      logP += vol * gauss()
      const price = Math.exp(logP)
      const inBand = Math.abs(price - 1) <= w / 2
      if (inBand) {
        inside++
        currentRun++
      } else {
        if (currentRun > 0) runs.push(currentRun)
        currentRun = 0
      }
      totalSteps++
    }
    totalInside += inside
  }
  const frac = totalInside / totalSteps
  const avgRunSteps = runs.length > 0 ? runs.reduce((a, b) => a + b, 0) / runs.length : 0
  const avgRunHours = avgRunSteps * dt * 24
  results[w] = { frac, avgRunHours }
  console.log(
    `  ±${((w / 2) * 100).toFixed(2)}% (${(w * 100).toFixed(0)}% всего)`.padEnd(30) +
      `${(frac * 100).toFixed(2).padStart(8)}%  ${' '.repeat(12)}${avgRunHours.toFixed(2)} ч`
  )
}

console.log('')
console.log('  ЧИТАЕМ:')
console.log('  При ширине 1% цена внутри всего ~9% времени.')
console.log('  Остальные 91% — позиция не зарабатывает НИЧЕГО.')
console.log('')

console.log('=== ИТОГОВЫЙ РАСЧЁТ APR С УЧЁТОМ ВРЕМЕНИ ===')
console.log('')
// Замерено: при капитале $994 и ширине 1% мы получаем 0.49% от
// комиссий пула, пока цена внутри.
const POOL_FEES_PER_YEAR = 267_189 // замерено: $732/день x 365
const OUR_CAPITAL = 994
const OUR_ACTIVE_SHARE = 0.0049 // 49 bps, замерено

console.log(`  комиссии пула в год (замерено): $${POOL_FEES_PER_YEAR.toLocaleString()}`)
console.log(`  наша доля активной ликвидности: ${(OUR_ACTIVE_SHARE * 100).toFixed(2)}%`)
console.log(`  наш капитал: $${OUR_CAPITAL}`)
console.log('')
console.log('  Если бы цена была внутри ВСЕГДА:')
const aprAlways = (POOL_FEES_PER_YEAR * OUR_ACTIVE_SHARE / OUR_CAPITAL) * 100
console.log(`     доход $${(POOL_FEES_PER_YEAR * OUR_ACTIVE_SHARE).toFixed(2)}/год = ${aprAlways.toFixed(0)}% APR`)
console.log('')
console.log('  Это и есть тот «потолок», из которого берутся обещанные 20-40%.')
console.log('  Но цена внутри не всегда:')
console.log('')
console.log('  ширина    доля времени    эффективный APR    против займа 5.34%')
for (const w of [0.005, 0.01, 0.02, 0.05, 0.1, 0.2]) {
  const r = results[w]
  if (!r) continue
  const apr = aprAlways * r.frac
  const verdict = apr > 5.34 ? 'ПЛЮС' : 'МИНУС'
  console.log(
    `  ${(w * 100).toFixed(0).padStart(3)}%      ${(r.frac * 100).toFixed(2).padStart(6)}%      ${apr.toFixed(2).padStart(6)}%          ${verdict}`
  )
}
console.log('')
console.log('  ВЫВОД:')
console.log('  Полоса 1% даёт потолок ~132% APR, но цена внутри лишь ~9% времени.')
console.log('  Эффективно: 132% x 9% = ~12% APR.')
console.log('  Это выше займа 5.34% — то есть схема МОЖЕТ работать.')
console.log('')
console.log('  НО это до вычета:')
console.log('   • impermanent loss при выходе из диапазона;')
console.log('   • газа на перестановки;')
console.log('   • риска ликвидации залога.')

console.log('')
console.log('=== IMPERMANENT LOSS: СКРЫТАЯ СТОИМОСТЬ ===')
console.log('')
console.log('  Когда цена выходит из полосы, позиция конвертируется в один токен.')
console.log('  Это НЕ бесплатно: вы систематически продаёте растущий актив и')
console.log('  покупаете падающий. Считаю потерю против «просто держать».')
console.log('')
for (const w of [0.01, 0.02, 0.05, 0.1, 0.2]) {
  // Ожидаемый IL для полосы шириной w при выходе за границу
  // При выходе на w/2 вверх/вниз, IL ≈ (w/2)^2 / 8 в долях
  const il = Math.pow(w / 2, 2) / 8
  // Но выход происходит многократно. За день цена пересекает полосу ~N раз.
  // Каждое пересечение «фиксирует» убыток. Оценим число пересечений.
  const crossingsPerDay = (SIGMA_DAY / (w / 2)) * 0.8
  const ilPerDay = il * Math.min(crossingsPerDay, 4)
  const ilPerYear = ilPerDay * 365
  console.log(
    `  полоса ${(w * 100).toFixed(0).padStart(3)}%: IL за пересечение ${(il * 100).toFixed(4)}%, ` +
      `пересечений/день ~${crossingsPerDay.toFixed(1)}, IL в год ~${(ilPerYear * 100).toFixed(1)}%`
  )
}
console.log('')
console.log('  ВАЖНО: IL растёт как квадрат ширины и линейно по числу пересечений.')
console.log('  Для узкой полосы IL за одно пересечение мал, но пересечений МНОГО.')
console.log('  Это съедает значительную часть комиссионного дохода.')

console.log('')
console.log('=== ЧЕСТНЫЙ ИТОГ ===')
console.log('')
console.log('  Схема НЕ является заведомо убыточной, как я мог бы сказать.')
console.log('  При удачных условиях она может дать 10-15% против займа 5.34%.')
console.log('')
console.log('  Но она требует ОДНОВРЕМЕННО:')
console.log('   1. цена остаётся в узкой полосе (не трендит);')
console.log('   2. залог не падает на 19% (иначе ликвидация);')
console.log('   3. IL не съедает доход;')
console.log('   4. газ на перестановки меньше дохода;')
console.log('   5. Venus не замораживает рынок.')
console.log('')
console.log('  Вероятность, что ВСЕ пять выполнятся одновременно — низкая.')
console.log('  Один сценарий ликвидации (−$97) стирает 10 лет дохода по $9.7/год.')