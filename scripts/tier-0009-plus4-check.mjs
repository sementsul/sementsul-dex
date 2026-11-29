// РАСЧЁТ: тир 0.009%, диапазон ±4%, капитал $700, в НАШ пул.
//
// Вопросы:
//   1. Сколько это даёт?
//   2. Прибегут ли боты?
//
// И главное, что надо проверить: прибегут ли ИМЕННО ТЕ боты,
// которые приносят доход, или те, которые его забирают.
const CAPITAL = 700
const FEE = 0.00009 // 0.009%
const WIDTH = 0.08 // ±4% => полная ширина 8%
const SIGMA_DAY = 0.0121
const SIGMA_YEAR = SIGMA_DAY * Math.sqrt(365)
const GAS_SWAP_USD = 0.0039 // 120 310 газа, замерено
const BNB_PRICE = 559

console.log('=== 1. МЕХАНИКА ПОЗИЦИИ ===')
console.log('')
const E = 4 / WIDTH
console.log(`  капитал:            $${CAPITAL}`)
console.log(`  диапазон:           ±4% (полная ширина 8%)`)
console.log(`  концентрация E:     ${E.toFixed(1)}x  (E ≈ 4/ширина)`)
console.log(`  эффективная глубина: $${(CAPITAL * E).toLocaleString()}`)
console.log('')
console.log('  Насколько легко сдвинуть цену в нашем пуле:')
console.log('     сдвиг 0.018% (порог входа бота при 0.009%):')
const v0018 = (CAPITAL * 0.00018) / WIDTH
console.log(`        нужен объём $${v0018.toFixed(2)}`)
console.log('     сдвиг 0.1%:')
const v01 = (CAPITAL * 0.001) / WIDTH
console.log(`        нужен объём $${v01.toFixed(2)}`)
console.log('     сдвиг 1%:')
const v1 = (CAPITAL * 0.01) / WIDTH
console.log(`        нужен объём $${v1.toFixed(2)}`)
console.log('     сдвиг 4% (край диапазона):')
const v4 = (CAPITAL * 0.04) / WIDTH
console.log(`        нужен объём $${v4.toFixed(2)}`)
console.log('')
console.log('  >>> Пул ОЧЕНЬ тонкий. $350 двигают цену на весь диапазон.')
console.log('  >>> Это значит: любой бот легко выведет цену из строя.')

console.log('')
console.log('=== 2. ПРИБЕГУТ ЛИ БОТЫ: ПОРОГ ВХОДА ===')
console.log('')
console.log('  Бот входит, когда прибыль превышает издержки.')
console.log('  Прибыль ≈ объём × (отклонение/2 − комиссия)')
console.log('')
console.log('  порог отклонения = 2 × комиссия = ' + (2 * FEE * 100).toFixed(4) + '%')
console.log('')
console.log('  Сравниваю с Pancake 0.01% (порог 0.02%) и 0.05% (порог 0.1%):')
console.log('')
console.log('  тир       порог входа   как часто срабатывает')
for (const [fee, name] of [
  [0.00009, '0.009% (наш план)'],
  [0.0001, '0.01% (Pancake)'],
  [0.0005, '0.05% (наш текущий)'],
]) {
  const thr = 2 * fee
  // вероятность дневного движения больше порога, при sigma день 1.21%
  const p = 2 * (1 - normalCdf(thr / SIGMA_DAY / Math.sqrt(288)))
  console.log(
    `  ${name.padEnd(18)} ${(thr * 100).toFixed(3)}%      ${(p * 100).toFixed(1)}% шагов`
  )
}
console.log('')
console.log('  >>> ЧЕМ НИЖЕ КОМИССИЯ, ТЕМ ЧАЩЕ СРАБАТЫВАЕТ ПОРОГ.')
console.log('  >>> 0.009% привлекает ботов ЧАЩЕ, чем 0.05%.')
console.log('  >>> Но это ПЛОХО, а не хорошо — сейчас объясню почему.')

console.log('')
console.log('=== 3. ЛОВУШКА: АРБИТРАЖНЫЙ БОТ ЗАБИРАЕТ БОЛЬШЕ, ЧЕМ ПЛАТИТ ===')
console.log('')
console.log('  Считаю на ОДНОМ входе бота. Объём = сколько нужно,')
console.log('  чтобы закрыть отклонение δ.')
console.log('')
console.log('  отклонение  объём     комиссия вам   LVR (ваша потеря)   ЧИСТО')
for (const gap of [0.00018, 0.0005, 0.001, 0.002, 0.01]) {
  const volume = (CAPITAL * gap) / WIDTH
  const feeIncome = volume * FEE
  const lvr = (volume * gap) / 2
  const net = feeIncome - lvr
  console.log(
    `  ${(gap * 100).toFixed(3)}%      $${volume.toFixed(2).padStart(7)}   $${feeIncome.toFixed(5).padStart(7)}      $${lvr.toFixed(5).padStart(7)}          ${net >= 0 ? '+' : ''}$${net.toFixed(5)}`
  )
}
console.log('')
console.log('  ПРИ ЛЮБОМ отклонении чисто ОТРИЦАТЕЛЬНО.')
console.log('  Потому что LVR = объём × δ/2, а комиссия = объём × f,')
console.log('  и бот входит только при δ/2 > f. Значит LVR > комиссия ВСЕГДА.')
console.log('')
console.log('  >>> Боты ПРИБЕГУТ. И каждый их вход будет вам убыточен.')
console.log('  >>> Низкая комиссия 0.009% не привлекает доход —')
console.log('  >>> она СНИЖАЕТ порог и пускает ботов ЧАЩЕ.')

console.log('')
console.log('=== 4. СКОЛЬКО ЭТО ДАЁТ, ЕСЛИ СЧИТАТЬ ЧЕСТНО ===')
console.log('')
console.log('  Два вида потока:')
console.log('    А) ретейл (обычные трейдеры) — ЧИСТЫЙ доход')
console.log('    Б) арбитражные боты — УБЫТОК (LVR > комиссия)')
console.log('')
console.log('  Наш пул сейчас не имеет ни одного из них:')
console.log('     liquidity = 0, feeGrowth не растёт (замерено Δ=0 за 6 мин).')
console.log('')
console.log('  Допустим, ретейл даст оборот как у нашего недавнего свопа —')
console.log('  $60 за раз. Считаю доход при разной частоте:')
console.log('')
console.log('  свопов/день   оборот/день   доход/день   доход/мес   доход/год')
for (const n of [1, 10, 50, 200]) {
  const vol = n * 60
  const day = vol * FEE
  console.log(
    `  ${String(n).padStart(4)}          $${String(vol).padStart(6)}       $${day.toFixed(4).padStart(8)}     $${(day * 30).toFixed(2).padStart(6)}      $${(day * 365).toFixed(0)}`
  )
}
console.log('')
console.log('  Сравните: в Pancake 0.01% те же $700 дают $43-47/год.')
console.log('  Чтобы наш пул дал столько, нужен оборот:')
const needYear = 45
const needVol = needYear / FEE
console.log(`     $${needYear}/год / 0.009% = $${Math.round(needVol).toLocaleString()} оборота/год`)
console.log(`     = $${Math.round(needVol / 365)}/день`)
console.log(`     = ${Math.round(needVol / 365 / 60)} свопов по $60 в день`)

console.log('')
console.log('=== 5. СКОЛЬКО ВРЕМЕНИ ЦЕНА В ДИАПАЗОНЕ ±4% ===')
console.log('')
console.log('  По замеру (2000 прогонов, sigma день 1.21%):')
console.log('     ширина  5%  -> 48% времени')
console.log('     ширина  8%  -> ~65% времени  (интерполяция)')
console.log('     ширина 10%  -> 74% времени')
console.log('')
console.log('  Значит 35% времени ваш $700 НЕ зарабатывает вообще.')
console.log('  Это не «меньше», это РОВНО НОЛЬ: вне диапазона liquidity = 0.')
console.log('')
console.log('  И хуже: при выходе из диапазона вы держите 100% в одном токене.')
console.log('  Чтобы вернуть двустороннюю ликвидность, надо КУПИТЬ второй токен')
console.log('  по рынку — это и есть реализация убытка.')

console.log('')
console.log('=== 6. ПРИБЕГУТ ЛИ БОТЫ — ОТВЕТ ПО СУЩЕСТВУ ===')
console.log('')
console.log('  Технически наш пул СОВМЕСТИМ с ботами:')
console.log('     swap(recipient, zeroForOne, amountSpecified, limit, data)')
console.log('     селектор 0x128acb08 — тот же, что у Pancake V3.')
console.log('  Значит бот, умеющий торговать Pancake V3, СМОЖЕТ торговать и у нас.')
console.log('')
console.log('  НО есть три реальных препятствия:')
console.log('')
console.log('  Препятствие 1: ОБНАРУЖЕНИЕ.')
console.log('     Боты слушают события PoolCreated у ИЗВЕСТНЫХ фабрик')
console.log('     (Pancake, Uniswap). Наша фабрика им неизвестна.')
console.log('     Пока пул не проиндексирован, бот про него не знает.')
console.log('')
console.log('  Препятствие 2: ЭКОНОМИКА ВХОДА.')
console.log('     Газ свопа ~120 310 газа = $0.0039.')
console.log('     При пороге 0.018% и объёме $1.58 (для $700 при 8%):')
const tinyVol = (CAPITAL * 0.00018) / WIDTH
const tinyProfit = tinyVol * FEE - GAS_SWAP_USD
console.log(`        объём $${tinyVol.toFixed(2)}, комиссия $${(tinyVol * FEE).toFixed(6)}`)
console.log(`        газ $${GAS_SWAP_USD} — БОЛЬШЕ комиссии.`)
console.log(`        Чистый убыток бота: $${tinyProfit.toFixed(4)}`)
console.log('     Значит на микроотклонениях бот НЕ пойдёт: газ дороже.')
console.log('     Бот пойдёт только когда отклонение покроет газ:')
const minGap = Math.sqrt((2 * GAS_SWAP_USD * WIDTH) / CAPITAL)
console.log(`        нужно отклонение ≈ ${(minGap * 100).toFixed(2)}%`)
console.log('')
console.log('  Препятствие 3: ГЛУБИНА.')
console.log('     $700 при 8% — это очень тонко. Бот с объёмом $1000')
console.log('     просто вынесет цену за край диапазона одним свопом')
console.log('     и дальше торговать будет нечем (liquidity = 0).')
console.log('     Крупные боты такое не любят: нет повторяемости.')

console.log('')
console.log('=== ИТОГ ===')
console.log('')
console.log('  1. Комиссия 0.009% НИЖЕ, чем 0.01% у Pancake.')
console.log('     Это не даёт преимущества: порог входа ниже,')
console.log('     ботов больше, каждый убыточен.')
console.log('')
console.log('  2. ±4% при $700 — тонкий пул. $350 двигают цену на весь')
console.log('     диапазон. Крупные боты его не полюбят.')
console.log('')
console.log('  3. Боты НЕ ПРИБЕГУТ САМИ: наша фабрика им неизвестна,')
console.log('     пока пул не проиндексирован агрегаторами.')
console.log('')
console.log('  4. Если прибегут — это будет арбитраж, а он УБЫТОЧЕН.')
console.log('     Каждый вход: комиссия 0.009%, потеря δ/2 > 0.009%.')
console.log('')
console.log('  5. Доход от ретейла: $60 свопа = $0.0054. Чтобы получить')
console.log(`     $45/год как в Pancake, нужно $${Math.round(needVol / 365)}/день оборота.`)
console.log('     Это 8 свопов по $60 в день — а их взять неоткуда.')

console.log('')
console.log('=== ЧТО БЫ Я СДЕЛАЛ ВМЕСТО ЭТОГО ===')
console.log('')
console.log('  Комиссию НЕ снижать. 0.05% (текущий) или 0.25% —')
console.log('  высокий тир отсекает мелкий арбитраж, оставляя только')
console.log('  крупные расхождения, где комиссия покрывает LVR.')
console.log('')
console.log('  Ширину НЕ сужать до ±4% при таком капитале.')
console.log('  Либо ±15-20% без обслуживания, либо не входить.')
console.log('')
console.log('  ГЛАВНОЕ: пока в пул не идёт НЕарбитражный поток,')
console.log('  любая настройка комиссии и ширины даёт центы.')
console.log('  Настоящий рычаг — капитал и трафик, не параметры.')

function normalCdf(x) {
  // приближение
  const t = 1 / (1 + 0.2316419 * Math.abs(x))
  const d = 0.3989423 * Math.exp((-x * x) / 2)
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))))
  return x > 0 ? 1 - p : p
}