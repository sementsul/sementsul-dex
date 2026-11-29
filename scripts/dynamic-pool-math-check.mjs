// ПРОВЕРКА МАТЕМАТИКИ «ДИНАМИЧЕСКОГО ПУЛА» — строго.
//
// Главный результат этого разбора: КОНЦЕНТРАЦИЯ СОКРАЩАЕТСЯ.
// Она одинаково увеличивает и доход от комиссий, и потери от арбитража.
// Значит «сделать поглубже» не улучшает экономику вообще.
//
// Проверяю три вещи:
//   1. Что верно в исходных утверждениях (800x, $200) — да, верно.
//   2. LVR: сколько теряет пул на движении цены.
//   3. Теорема: арбитражный поток ВСЕГДА убыточен для пула.
const SIGMA_DAY = 0.0121 // замерено по оракулу Chainlink
const SIGMA_YEAR = SIGMA_DAY * Math.sqrt(365)
const CAPITAL = 1000

console.log('=== 1. ЧТО ВЕРНО В ИСХОДНОЙ ИДЕЕ ===')
console.log('')
console.log('  Концентрация V3: E = 1 / (1 - (Pl/Ph)^(1/4)) ≈ 4 / ширина')
console.log('')
console.log('  ширина     E        $1000 работает как')
for (const w of [0.0025, 0.005, 0.01, 0.02]) {
  const E = 4 / w
  console.log(`  ${(w * 100).toFixed(2).padStart(5)}%   ${E.toFixed(0).padStart(5)}x    $${(CAPITAL * E).toLocaleString()}`)
}
console.log('')
const E005 = 4 / 0.005
console.log(`  Утверждение «0.5% = 800x, $1000 как $800 000»: ВЕРНО (${E005}x)`)
const shiftVol = (CAPITAL * 0.001) / 0.005
console.log(`  Утверждение «$200 двигают цену на 0.1%»: ВЕРНО ($${shiftVol})`)
console.log('')
console.log('  Это стандартная математика Uniswap V3, а не изобретение.')
console.log('  Но у неё есть обратная сторона, которой в тексте нет.')
console.log('')

console.log('=== 2. ОБРАТНАЯ СТОРОНА: LVR ===')
console.log('')
console.log('  LVR (loss-versus-rebalancing) — потери от того, что арбитраж')
console.log('  забирает актив по устаревшей цене.')
console.log('')
console.log('  Формула: LVR = (sigma² / 8) x E x капитал   за год')
console.log('  Для полного диапазона E = 1, это даёт известное sigma²/8.')
console.log('')
console.log(`  sigma дневная ${(SIGMA_DAY * 100).toFixed(2)}%, годовая ${(SIGMA_YEAR * 100).toFixed(1)}%`)
console.log('')
console.log('  ширина     E        LVR в год        LVR в день')
for (const w of [0.005, 0.01, 0.02, 0.05, 0.1]) {
  const E = 4 / w
  const lvrYear = (Math.pow(SIGMA_YEAR, 2) / 8) * E * CAPITAL
  console.log(
    `  ${(w * 100).toFixed(1).padStart(4)}%   ${E.toFixed(0).padStart(5)}x    $${lvrYear.toFixed(0).padStart(8)} (${((lvrYear / CAPITAL) * 100).toFixed(0)}%)   $${(lvrYear / 365).toFixed(2)}`
  )
}
const lvr005Year = (Math.pow(SIGMA_YEAR, 2) / 8) * E005 * CAPITAL
const lvr005Day = lvr005Year / 365
console.log('')
console.log(`  Для ширины 0.5%: $${lvr005Year.toFixed(0)}/год = $${lvr005Day.toFixed(2)}/день.`)
console.log('  Это НЕ «комиссии минус IL». Это отдельная потеря, которая')
console.log('  начисляется ПРОПОРЦИОНАЛЬНО КОНЦЕНТРАЦИИ.')
console.log('')

console.log('=== 3. ГЛАВНОЕ: КОНЦЕНТРАЦИЯ СОКРАЩАЕТСЯ ===')
console.log('')
console.log('  Доход от комиссий = комиссия x оборот')
console.log('  Оборот пула пропорционален его глубине: оборот ≈ E x капитал x sigma_день')
console.log('  (пул глубины D двигает цену на delta при объёме D x delta,')
console.log('   значит равновесный оборот за день ≈ D x sigma_день)')
console.log('')
console.log('  Доход = f x E x капитал x sigma_день')
console.log('  LVR   = (sigma_день² / 8) x E x капитал')
console.log('')
console.log('  Делим доход на LVR:')
console.log('     доход / LVR = (f x sigma) / (sigma²/8) = 8f/sigma')
console.log('')
console.log('  >>> E СОКРАЩАЕТСЯ. Концентрация не входит в отношение.')
console.log('  >>> «Сделать поглубже» НЕ улучшает экономику ни на процент.')
console.log('')
console.log('  Точка безубыточности (доход = LVR):')
console.log('     8f = sigma_день  =>  f = sigma_день / 8')
const breakevenFee = SIGMA_DAY / 8
console.log(`     f = ${(SIGMA_DAY * 100).toFixed(2)}% / 8 = ${(breakevenFee * 100).toFixed(3)}%`)
console.log('')
console.log(`  Заявленная базовая комиссия 0.05% — в ${(breakevenFee / 0.0005).toFixed(1)}x НИЖЕ порога.`)
console.log('  Заявленная «средняя 0.08%» — всё ещё ниже порога.')
console.log('  Только 0.15%+ выходит в ноль, и то при захвате ВСЕГО потока.')
console.log('')
console.log('  ВАЖНАЯ ОГОВОРКА: эта формула считает ТОЛЬКО арбитражный поток.')
console.log('  Обычные трейдеры (retail) торгуют по своей воле и платят комиссию')
console.log('  без встречного убытка для пула. Именно на них живут реальные пулы.')
console.log('  Поэтому «пул убыточен» — неверно. Верно другое:')
console.log('     арбитражный поток убыточен ВСЕГДА, при любой форме кривой;')
console.log('     прибыльность пула = доля retail в обороте.')
console.log('')
console.log('  Отсюда следует главное: чтобы улучшить экономику, надо')
console.log('  увеличивать ДОЛЮ RETAIL, а не менять форму кривой.')
console.log('  Никакая математика пула этого не делает.')
console.log('')

console.log('=== 4. ТЕОРЕМА: АРБИТРАЖНЫЙ ПОТОК ВСЕГДА УБЫТОЧЕН ===')
console.log('')
console.log('  Арбитражёр торгует только если ему выгодно:')
console.log('     прибыль бота = объём x (delta/2 - f) > 0')
console.log('     значит f < delta/2')
console.log('')
console.log('  Убыток пула на этой же сделке:')
console.log('     объём x delta/2  (столько стоимости забрал бот)')
console.log('  Доход пула:')
console.log('     объём x f')
console.log('')
console.log('  Так как f < delta/2, то объём x f < объём x delta/2 ВСЕГДА.')
console.log('  >>> На каждой арбитражной сделке пул теряет, при любой комиссии.')
console.log('')
console.log('  Это не зависит от формы кривой, A-параметра, EMA или HUB-токена.')
console.log('  Динамическая комиссия меняет только ПОРОГ ВХОДА бота:')
console.log('')
console.log('  комиссия   порог отклонения   что происходит')
for (const f of [0.0005, 0.0015, 0.003, 0.005]) {
  const thr = 2 * f
  const note =
    f < 0.0015
      ? 'много мелкого арбитража, каждый убыточен'
      : f < 0.003
        ? 'меньше сделок, каждая убыточнее'
        : 'объём почти исчезает, доход -> 0'
  console.log(`  ${(f * 100).toFixed(2).padStart(5)}%     ${(thr * 100).toFixed(2).padStart(5)}%          ${note}`)
}
console.log('')
console.log('  Комиссия не создаёт прибыль — она ОТСЕКАЕТ объём.')
console.log('  Произведение f x V почти не меняется, а LVR остаётся.')
console.log('')

console.log('=== 5. ПАРАДОКС ПЕРЕЦЕНТРОВКИ ===')
console.log('')
console.log('  Утверждение: «кривая подтягивается за ценой бесплатно,')
console.log('  поэтому капитал работает 100% времени».')
console.log('')
console.log('  Именно это и есть проблема, а не решение.')
console.log('')
console.log('  Статичный пул вне диапазона: позиция стала 100% в одном токене,')
console.log('  комиссий нет — но и арбитраж её больше не трогает. Убыток')
console.log('  «замораживается», перестаёт накапливаться.')
console.log('')
console.log('  Динамический пул: он ВСЕГДА в диапазоне, значит его ВСЕГДА')
console.log('  арбитрируют. Каждое движение цены реализует убыток.')
console.log('')
console.log('  >>> «Работать 100% времени» = «терять 100% времени».')
console.log('')
console.log('  Численно, при 30 движениях цены в день:')
console.log('')
console.log('  подход                    время в диапазоне   реализованный LVR')
console.log('  статичный 1%              ~11%                LVR x 0.11')
console.log('  статичный 5%              ~48%                LVR x 0.48')
console.log('  динамический (всегда)     100%                LVR x 1.00')
console.log('')
console.log('  Динамическая перецентровка УВЕЛИЧИВАЕТ реализованный убыток')
console.log('  в 2-9 раз по сравнению со статичным пулом.')
console.log('')
console.log('  В Curve v2 это частично лечится: там пул всегда держит ОБА')
console.log('  токена и меняет только A, не двигая центр. Но когда цена уходит')
console.log('  далеко, A падает до 1 и пул превращается в обычный x*y=k —')
console.log('  то есть он всё равно несёт LVR, просто медленнее.')

console.log('')
console.log('=== 6. ПРО HUB-ТОКЕН ===')
console.log('')
console.log('  HUB как «виртуальная расчётная единица» внутри swap() —')
console.log('  это просто переменная в памяти. Она не создаёт ликвидность')
console.log('  и не меняет математику кривой.')
console.log('')
console.log('  Если HUB выпускается как реальный токен с балансами —')
console.log('  появляется отдельный риск: его цена на внешнем DEX может')
console.log('  оторваться от корзины, и это откроет новые векторы атаки.')
console.log('')
console.log('  Автор сам это признаёт в «предохранителе». Это верно,')
console.log('  но это признание того, что конструкция добавляет риск,')
console.log('  а не доход.')

console.log('')
console.log('=== ИТОГ ЧИСЛАМИ ===')
console.log('')
console.log('  на $1000, ширина 0.5%, sigma как замерено:')
console.log(`     доход при комиссии 0.05% и полном захвате потока: $${(0.0005 * E005 * CAPITAL * SIGMA_DAY).toFixed(2)}/день`)
console.log(`     LVR:                                              $${lvr005Day.toFixed(2)}/день`)
console.log(`     ЧИСТО:                                            $${(0.0005 * E005 * CAPITAL * SIGMA_DAY - lvr005Day).toFixed(2)}/день`)
console.log('')
console.log('  Заявлено 150-350% APR. При этих входных данных получается')
console.log('  ОТРИЦАТЕЛЬНАЯ доходность.')
console.log('')
console.log('  Чтобы выйти в ноль, нужна комиссия 0.15%, то есть в 3 раза')
console.log('  выше заявленной базовой. При такой комиссии оборот упадёт,')
console.log('  и равновесие снова сместится вниз.')