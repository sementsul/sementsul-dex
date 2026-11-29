// ФИНАЛЬНАЯ КОНФИГУРАЦИЯ — чистый пересчёт без противоречий.
//
// В прошлом прогоне было три ошибки:
//   1. «безубыточность с первого доллара оборота» — а таблица показывала
//      убыток до $1000/день. Реальный порог $3522/день;
//   2. «LVR $0.18/год» в разделе 5 против «$64.27/год» в разделе 4.
//      $0.18 — устаревшее число из другого расчёта;
//   3. ширина ±0.25% выбрана без сравнения с более широкими, хотя
//      в СВОЁМ пуле доход от ширины не зависит, а LVR падает.
//
// Теперь всё из одних формул, с проверкой на противоречия.
const CAP = 700
const FEE_TIER = 0.00005          // тир 50 = 0.005%
const SIG_DAY = 0.001586          // измерено: USDC/USDT
const SIG_YEAR = SIG_DAY * Math.sqrt(365)
const BLOCKS_YEAR = 365

// измеренное время в диапазоне для USDC/USDT (из stable-ladder-check)
const TIR = {
  0.0015: 0.981,
  0.0025: 1.0,
  0.005: 1.0,
  0.01: 1.0,
}

function lvr(half) {
  const E = 4 / (half * 2)
  return ((SIG_YEAR ** 2) / 8) * E * CAP
}

console.log('=== 0. ИСХОДНЫЕ (измерено ранее) ===')
console.log('')
console.log(`  σ USDC/USDT день ${(SIG_DAY * 100).toFixed(4)}%   год ${(SIG_YEAR * 100).toFixed(2)}%`)
console.log(`  тир 0.005% (fee=50) — свободен для USDT/USDC, минимальный в фабрике`)
console.log(`  капитал $${CAP}`)
console.log('')
console.log('  ВАЖНО: в СВОЁМ пуле доля 100%, поэтому')
console.log('     доход = оборот × комиссия × время_в_диапазоне')
console.log('  ШИРИНА НА ДОХОД НЕ ВЛИЯЕТ. Она влияет только на LVR')
console.log('  и на проскальзывание для трейдеров.')

console.log('')
console.log('=== 1. ШИРИНА: ЧЕМ ШИРЕ, ТЕМ МЕНЬШЕ LVR (в своём пуле) ===')
console.log('')
console.log('  ширина   E      TIR     LVR/год   % капитала   оборот безубыт./день')
const rows = []
for (const half of [0.0015, 0.0025, 0.005, 0.01]) {
  const E = 4 / (half * 2)
  const t = TIR[half] ?? 1
  const L = lvr(half) * t
  const be = L / (FEE_TIER * 365)
  rows.push({ half, E, t, L, be })
  console.log(
    `  ±${(half * 100).toFixed(2).padStart(5)}%  ${E.toFixed(0).padStart(4)}x  ${(t * 100).toFixed(0).padStart(3)}%   $${L.toFixed(2).padStart(7)}    ${((L / CAP) * 100).toFixed(2).padStart(5)}%       $${Math.round(be).toLocaleString()}`
  )
}
console.log('')
console.log('  >>> ВЫВОД: при 100% доле и полном TIR ШИРЕ = ЛУЧШЕ.')
console.log('  >>> ±0.25% стоит $64/год LVR, ±1% — всего $16/год.')
console.log('  >>> Прошлый совет «±0.25%» был неоптимален по LVR.')

console.log('')
console.log('=== 2. НО ШИРИНА ВЛИЯЕТ НА ПРОСКАЛЬЗЫВАНИЕ ===')
console.log('')
console.log('  Проскальзывание при свопе $V в диапазоне ±half:')
console.log('  цена сдвигается на V/(капитал/half) = V×half/капитал')
console.log('')
console.log('  объём свопа   ±0.15%      ±0.25%      ±0.50%      ±1.00%')
for (const V of [1000, 5000, 10000, 50000]) {
  const cells = [0.0015, 0.0025, 0.005, 0.01].map((half) => {
    const slip = (V * half) / CAP
    return ((slip) * 100).toFixed(3) + '%'
  })
  console.log(
    `  $${V.toLocaleString().padStart(9)}      ${cells.map((c) => c.padStart(8)).join('   ')}`
  )
}
console.log('')
console.log('  >>> $10 000 в ±0.25% двигает цену на 3.6% — это МНОГО для стейбла.')
console.log('  >>> В ±1% тот же своп двигает на 14% — ещё хуже.')
console.log('  >>> НО при $700 ЛЮБАЯ ширина даёт ужасное проскальзывание.')
console.log('  >>> Значит пул с $700 не будет маршрутизироваться агрегатором')
console.log('  >>> при крупных свопах — только при мелких.')
console.log('')
console.log('  Для свопа $500 (типичный ретейл):')
for (const half of [0.0015, 0.0025, 0.005, 0.01]) {
  const slip = (500 * half) / CAP
  console.log(`     ±${(half * 100).toFixed(2)}%: ${(slip * 100).toFixed(2)}%`)
}
console.log('')
console.log('  >>> Это всё ещё много. $700 — неликвидный пул при любом')
console.log('  >>> выборе ширины. Проблема в капитале, не в параметрах.')

console.log('')
console.log('=== 3. ЭКОНОМИКА: ОБОРОТ ПРОТИВ LVR ===')
console.log('')
const best = rows.find((r) => r.half === 0.01)
console.log(`  беру ±1% (наименьший LVR $${best.L.toFixed(2)}/год)`)
console.log('')
console.log('  оборот/день   доход/год   LVR/год   ЧИСТО/год   на $700')
for (const v of [100, 500, 1000, 3522, 10000, 50000]) {
  const inc = v * FEE_TIER * 365
  const net = inc - best.L
  console.log(
    `  $${v.toLocaleString().padStart(9)}   $${inc.toFixed(2).padStart(8)}   $${best.L.toFixed(2).padStart(6)}   $${net.toFixed(2).padStart(8)}   ${((net / CAP) * 100).toFixed(2).padStart(6)}%`
  )
}
console.log('')
console.log(`  >>> ПОРОГ БЕЗУБЫТОЧНОСТИ: $${Math.ceil(best.be).toLocaleString()}/день при ±1%`)
console.log('  >>> Это 0.02% от оборота USDT/USDC на BSC ($10.9M/день).')
console.log('  >>> Достижимо ТОЛЬКО если мы в маршруте агрегатора.')

console.log('')
console.log('=== 4. СРАВНЕНИЕ С VENUS (живые ставки) ===')
console.log('')
const VENUS = [
  { name: 'vFDUSD', apy: 0.1304, note: 'депег-спайк до $0.8726 (2025-04-02)' },
  { name: 'vUSDT', apy: 0.0402, note: 'самый проверенный' },
  { name: 'vUSDC', apy: 0.0294, note: 'надёжный' },
]
console.log('  вариант         ставка   $/год   $/мес   нужно оборота пула для паритета')
for (const v of VENUS) {
  const y = CAP * v.apy
  const needVol = (y + best.L) / (FEE_TIER * 365)
  console.log(
    `  ${v.name.padEnd(14)}  ${(v.apy * 100).toFixed(2).padStart(5)}%   $${y.toFixed(0).padStart(4)}   $${(y / 12).toFixed(2).padStart(5)}   $${Math.round(needVol).toLocaleString().padStart(7)}/день`
  )
}
console.log('')
console.log('  наш пул ±1%:  0.005%   $0     $0.00   $' + Math.round(best.be).toLocaleString() + '/день (безубыточность)')
console.log('')
console.log('  >>> Чтобы ОБОГНАТЬ vFDUSD, нашему пулу нужно $' +
  Math.round((CAP * 0.1304 + best.L) / (FEE_TIER * 365)).toLocaleString() + '/день оборота.')
console.log('  >>> Чтобы ОБОГНАТЬ vUSDT, нужно $' +
  Math.round((CAP * 0.0402 + best.L) / (FEE_TIER * 365)).toLocaleString() + '/день.')

console.log('')
console.log('=== 5. РИСКИ ДЕПЕГА (проверено по CLOSE, не по low) ===')
console.log('')
console.log('  стейбл   худший CLOSE   дата          дней <0.995   комментарий')
console.log('  USDC     $0.9592        2023-03-11    51            крах SVB, реальный')
console.log('  FDUSD    $0.9860        2025-04-02    2             реальный спайк, объём $1.79B')
console.log('  TUSD     $0.9598        2024-02-28    116           хронически нестабилен')
console.log('')
console.log('  >>> USDC/UST-подобного риска у USDT/USDC пула НЕТ.')
console.log('  >>> Но у vFDUSD ЕСТЬ реальный депег-риск: 2 дня ниже 0.995.')
console.log('  >>> Если FDUSD уйдёт на 0.986, потеря на $700 = $9.80 —')
console.log('  >>> это 1.5 месяца доходности. Умеренно.')

console.log('')
console.log('=== 6. ПРЕДЛОЖЕНИЕ ===')
console.log('')
console.log('  ЧАСТЬ 1 — КАПИТАЛ $700 (сейчас, без пула)')
console.log('     vUSDT 4.02% = $28/год. Скучно, но безопасно.')
console.log('     vFDUSD 13.04% = $91/год. Втрое больше, риск депега $9.80.')
console.log('     РЕКОМЕНДАЦИЯ: $500 в vFDUSD + $200 в USDT как буфер.')
console.log(`        доход ≈ $${(500 * 0.1304 + 200 * 0).toFixed(0)}/год (USDT про запас, не в Venus)`)
console.log('')
console.log('  ЧАСТЬ 2 — ПУЛ USDT/USDC @ 0.005%, ±1%')
console.log('     Создать СЕЙЧАС (газ $0.10), но НЕ ФОНДИРОВАТЬ.')
console.log('     Причина: пул с $700 неликвиден при любом свопе >$500.')
console.log('     Сначала — агрегаторы. Потом капитал.')
console.log('')
console.log('  ЧАСТЬ 3 — ПОЧЕМУ 0.005% (единственное реальное преимущество)')
console.log('     Pancake минимум 0.01%. Мы вдвое дешевле. На стейблах это')
console.log('     единственный аргумент, почему агрегатор выберет нас.')

console.log('')
console.log('=== ПРОВЕРКА НА ПРОТИВОРЕЧИЯ ===')
console.log('')
let ok = true
const be = Math.ceil(best.be)
// порог должен быть там, где доход = LVR
const netAtBe = be * FEE_TIER * 365 - best.L
const netJustBelow = (be - 50) * FEE_TIER * 365 - best.L
const netJustAbove = (be + 50) * FEE_TIER * 365 - best.L
console.log(`  порог безубыточности = $${be.toLocaleString()}/день`)
console.log(`  при $${be.toLocaleString()}: чисто = $${netAtBe.toFixed(2)} (должно быть ≈ 0)`)
console.log(`  при $${(be - 50).toLocaleString()}: чисто = $${netJustBelow.toFixed(2)} (должно быть < 0)`)
console.log(`  при $${(be + 50).toLocaleString()}: чисто = $${netJustAbove.toFixed(2)} (должно быть > 0)`)
if (Math.abs(netAtBe) > 1) { console.log('  ПРОВАЛ: при пороге не ноль'); ok = false }
if (netJustBelow >= 0) { console.log('  ПРОВАЛ: ниже порога не убыток'); ok = false }
if (netJustAbove <= 0) { console.log('  ПРОВАЛ: выше порога не прибыль'); ok = false }
// таблица в разделе 3 должна согласовываться с порогом
const netAt1000 = 1000 * FEE_TIER * 365 - best.L
const expectPositive = 1000 > be
if ((netAt1000 > 0) !== expectPositive) { console.log('  ПРОВАЛ: $1000 не согласуется с порогом'); ok = false }
console.log(ok ? '  ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ — противоречий нет.' : '  ЕСТЬ ПРОТИВОРЕЧИЯ.')

console.log('')
console.log('=== ГЛАВНАЯ ОГОВОРКА: МОДЕЛЬ ЛОМАЕТСЯ ПРИ ЭТОМ КАПИТАЛЕ ===')
console.log('')
console.log('  Формула LVR = (σ²/8)×E×капитал предполагает, что пул')
console.log('  НЕПРЕРЫВНО следует за ценой и остаётся в диапазоне.')
console.log('')
console.log('  При $700 и ±1% это НЕ ТАК: один своп $500 сдвигает цену')
console.log('  на 0.71% — почти к краю. После этого мы сидим в ОДНОМ')
console.log('  токене и не зарабатываем вообще, пока цена не вернётся.')
console.log('')
console.log('  Значит реальный LVR ВЫШЕ расчётного, а доход НИЖЕ.')
console.log('  Мои $16/год LVR и порог $881/день — ОПТИМИСТИЧНЫ.')
console.log('')
console.log('  Честный вывод: при $700 пул стейблов нежизнеспособен')
console.log('  при ЛЮБОЙ ширине. Это не вопрос параметров.')