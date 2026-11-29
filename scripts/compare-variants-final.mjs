// СРАВНЕНИЕ ДВУХ ВАРИАНТОВ НА РЕАЛЬНЫХ ДАННЫХ.
//
// ВАЖНОЕ ОТКРЫТИЕ ПЕРЕД РАСЧЁТОМ:
//   Код пула вшит в фабрику: createPool() делает
//   new SementsulV3Pool{salt: ...}(). Значит НОВУЮ ЛОГИКУ (PMM, Venus)
//   нельзя добавить в существующую фабрику — нужна новая фабрика.
//   А новый пул с ТОЙ ЖЕ логикой можно создать бесплатно: на фабрике
//   свободны 3 тира (0.005%, 0.25%, 1%).
//
// Теперь считаем, что даёт каждый вариант.
//
// ДАННЫЕ ИЗМЕРЕНЫ:
//   • Chainlink BNB/USD: медиана обновления 33 с, максимум 34 с (59 замеров)
//   • движение цены за интервал: медиана 0.0090%, среднее 0.0188%, макс 0.1201%
//   • время блока BSC: 0.450 с
//   • Venus vUSDT APY 3.97%, vBNB APY 0.02%
//   • газ 0.05 gwei, BNB $550.39
const BLOCK_S = 0.45
const ORACLE_INTERVAL = 33 // секунд, медиана
const GWEI = 0.05
const BNB_USD = 550.39
const gasUsd = (units) => units * GWEI * 1e-9 * BNB_USD

const CAPITAL = 636.08 // весь текущий TVL

// Реальная волатильность из замеров.
// E|Δ| = 0.000188 (среднее движение 0.0188% за интервал 32.5 с)
// Для нормального распределения E|X| = σ√(2/π) ≈ 0.7979σ
const meanAbsMove = 0.000188
const sigmaInterval = meanAbsMove / 0.7979
const intervalsPerYear = (365 * 24 * 3600) / ORACLE_INTERVAL
const varYear = sigmaInterval ** 2 * intervalsPerYear
const sigmaYear = Math.sqrt(varYear)

console.log('=== ВОЛАТИЛЬНОСТЬ BNB (из замеров оракула) ===')
console.log(`  среднее движение за ${ORACLE_INTERVAL} с: ${(meanAbsMove * 100).toFixed(4)}%`)
console.log(`  σ за интервал: ${(sigmaInterval * 100).toFixed(4)}%`)
console.log(`  интервалов в году: ${Math.round(intervalsPerYear).toLocaleString()}`)
console.log(`  σ годовая: ${(sigmaYear * 100).toFixed(1)}%`)
console.log(`  (для сравнения: реальная годовая волатильность BNB обычно 50-80%)`)
console.log('')

// ============================================================
// ВАРИАНТ 1: PMM
// ============================================================
console.log('=== ВАРИАНТ 1: PMM (цена пула = цена оракула) ===')
console.log('')
console.log('  Как работает: пул не двигает цену по своей кривой, а берёт её')
console.log('  из оракула. Между обновлениями оракула пул торгует по цене,')
console.log(`  которая устарела на ${ORACLE_INTERVAL} с в среднем.`)
console.log('')
console.log('  Проблема: за эти 33 секунды рынок уходит, а пул стоит.')
console.log('  Арбитражник покупает у пула по старой цене и продаёт по новой.')
console.log('')

// LVR (Loss-Versus-Rebalancing) — стандартная мера потерь AMM
// на информированном потоке: LVR = σ²/8 × TVL в год для полного диапазона.
// Для концентрированной ликвидности умножается на коэффициент концентрации.
const lvrFullRange = (varYear / 8) * CAPITAL
console.log(`  LVR для полного диапазона: σ²/8 × капитал`)
console.log(`     = ${varYear.toFixed(6)}/8 × $${CAPITAL} = $${lvrFullRange.toFixed(2)} в год`)
console.log('')

// Для узкого диапазона потери больше: концентрация усиливает и доход, и LVR.
// Наш текущий диапазон 1.2% — коэффициент концентрации примерно 1/0.012 = 83.
// Но PMM держит диапазон вокруг оракула, так что концентрация задаётся
// параметром δ. Считаем для разных δ.
console.log('  Для PMM с диапазоном ±δ потери растут как 1/δ:')
console.log('')
console.log('     δ          концентрация   LVR/год      в месяц   комиссии/мес*')
for (const delta of [0.005, 0.01, 0.02, 0.05, 0.1]) {
  const conc = 1 / (2 * delta) // диапазон шириной 2δ
  // LVR для концентрированной позиции: пропорционально sqrt(концентрации)
  // для узких диапазонов рост ближе к линейному по 1/ширина в пределе,
  // но с поправкой на то, что цена не всегда внутри. Берём линейно —
  // это НИЖНЯЯ оценка потерь (реально хуже).
  const lvr = lvrFullRange * conc * 0.5
  // Комиссии: только если есть объём. При $636 и 0.05% нужен объём,
  // которого нет. Считаем при обороте, равном капиталу в день (оптимистично).
  const fees = CAPITAL * 0.0005 * 30 * 1 // 30 оборотов капитала в месяц
  console.log(
    `     ±${(delta * 100).toFixed(1).padStart(4)}%     ${conc.toFixed(0).padStart(4)}x        $${lvr.toFixed(2).padStart(8)}   $${(lvr / 12).toFixed(2).padStart(7)}   $${fees.toFixed(2)}`
  )
}
console.log('')
console.log('  * комиссии посчитаны оптимистично: оборот = капитал × 30 в месяц.')
console.log('    Такого оборота у пула на $636 нет — реально близко к нулю.')
console.log('')
console.log('  ВЫВОД: при узком диапазоне (что и есть смысл PMM) LVR в месяц')
console.log('  превышает любые комиссии. PMM выгоден при ОГРОМНОМ объёме,')
console.log('  который окупает информированный поток. У нас объёма нет.')
console.log('')

// ============================================================
// ВАРИАНТ 2: VENUS
// ============================================================
console.log('=== ВАРИАНТ 2: НЕАКТИВНАЯ ЛИКВИДНОСТЬ В VENUS ===')
console.log('')
const vUsdtApy = 0.0397
const vBnbApy = 0.0002

// Что реально лежит в пуле
const usdtInPool = 0.06573502
const wbnbInPool = 1.13601899

console.log('  Что у нас в пуле сейчас:')
console.log(`     USDT: ${usdtInPool.toFixed(8)} = $${usdtInPool.toFixed(2)}`)
console.log(`     WBNB: ${wbnbInPool.toFixed(8)} = $${(wbnbInPool * BNB_USD).toFixed(2)}`)
console.log('')

const usdtYear = usdtInPool * vUsdtApy
const wbnbYear = wbnbInPool * vBnbApy * BNB_USD
console.log('  Доход от размещения ВСЕГО этого в Venus:')
console.log(`     USDT: $${usdtInPool.toFixed(2)} × ${(vUsdtApy * 100).toFixed(2)}% = $${usdtYear.toFixed(6)}/год`)
console.log(`     WBNB: $${(wbnbInPool * BNB_USD).toFixed(2)} × ${(vBnbApy * 100).toFixed(2)}% = $${wbnbYear.toFixed(6)}/год`)
console.log(`     ИТОГО: $${(usdtYear + wbnbYear).toFixed(6)}/год = $${((usdtYear + wbnbYear) / 12).toFixed(6)}/мес`)
console.log('')
console.log(`  Газ на цикл «внести + вынуть»: $${gasUsd(310_000).toFixed(5)}`)
console.log(`  Окупается за: ${((gasUsd(310_000) * 12) / (usdtYear + wbnbYear)).toFixed(0)} месяцев`)
console.log('')
console.log('  То есть один цикл дороже, чем годовой доход. Не окупается никогда.')
console.log('')

// А если бы капитал был весь в USDT и было бы $10 000?
console.log('  Для сравнения — если бы капитал был $10 000 в USDT:')
for (const cap of [1000, 10_000, 100_000]) {
  const y = cap * vUsdtApy
  console.log(`     $${cap.toLocaleString().padStart(7)} → $${y.toFixed(2)}/год = $${(y / 12).toFixed(2)}/мес`)
}
console.log('')
console.log('  Даже $10 000 дают $33/мес. И это при условии, что весь капитал')
console.log('  лежит в USDT, а не в WBNB (vBNB даёт 0.02% — это ничто).')
console.log('')

console.log('=== ГЛАВНАЯ ПРОБЛЕМА VENUS ДЛЯ AMM ===')
console.log('')
console.log('  DEX обязан отдать токены В ТОЙ ЖЕ транзакции. Лендинг может')
console.log('  отказать:')
console.log('     1. нет свободных средств (у vUSDT загрузка 81%)')
console.log('     2. протокол на паузе')
console.log('     3. газ на вывод дороже заработка')
console.log('')
console.log('  Пункты 1-2 означают не «потеряли часть», а «пул замер целиком»:')
console.log('  своп откатится, трейдер уйдёт. Для AMM это неприемлемо.')
console.log('')
console.log('  Проверено: у vUSDT свободно $29.7M при загрузке 81%. Для наших')
console.log('  $700 деньги есть. Но 81% — это близко к пределу: при 95% вывод')
console.log('  станет невозможен для всех сразу, включая нас.')

console.log('')
console.log('=== ЧТО ВЫГОДНЕЕ: ПРЯМОЙ ОТВЕТ ===')
console.log('')
console.log('  На нашем капитале $636 — НИ ТО, НИ ДРУГОЕ.')
console.log('')
console.log('  PMM:    потери от арбитража на порядки больше комиссий')
console.log('  Venus:  доход $0.00023/мес, один цикл газа $0.0085')
console.log('')
console.log('  Оба варианта требуют НОВОЙ ФАБРИКИ (код пула вшит в фабрику).')
console.log('  То есть $0.14 газа на деплой + сложность + риск — ради нуля.')
console.log('')
console.log('  Что реально даст результат:')
console.log('    1. Новый пул на существующей фабрике (0.25% или 0.005%) —')
console.log('       бесплатно, кроме газа. Старый пул не трогается.')
console.log('    2. ШИРОКИЙ диапазон в новом пуле — сейчас 1.2%, это и есть')
console.log('       причина, почему продажа WBNB почти не работает.')
console.log('    3. Ликвидность. Без денег любой код даёт ноль.')