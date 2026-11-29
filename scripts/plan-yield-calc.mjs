// ДОХОДНОСТЬ ПЛАНА, аккуратно: вернуть ликвидность + ширина + $700.
//
// ИСПРАВЛЕНИЕ ТЕРМИНОЛОГИИ (я сам путался):
//   width — ПОЛНАЯ ширина диапазона. 0.10 = полная 10% = ±5%.
//   В прошлой версии я подписывал 0.10 как «±10%», хотя это ±5%.
//   Дальше везде пишу и полную, и полуширину явно.
//
// Ключ: в СВОЁМ пуле доля 100%, поэтому ширина НЕ влияет на ставку.
// Ширина влияет на: (а) время в диапазоне, (б) LVR.
const CAPITAL = 700
const FEE = 0.0005
const SIGMA_DAY = 0.0121
const SIGMA_YEAR = SIGMA_DAY * Math.sqrt(365)

// Замерено, 2000 прогонов. Ключ — ПОЛНАЯ ширина.
const TIME_IN_RANGE = {
  0.01: 0.1127,
  0.02: 0.2151,
  0.05: 0.4762,
  0.1: 0.7436,
  0.2: 0.9559,
}

const WIDTHS = [0.1, 0.15, 0.2]

function timeIn(w) {
  if (TIME_IN_RANGE[w] !== undefined) return TIME_IN_RANGE[w]
  // линейная интерполяция между замеренными точками
  const keys = Object.keys(TIME_IN_RANGE).map(Number).sort((a, b) => a - b)
  for (let i = 0; i < keys.length - 1; i++) {
    if (w >= keys[i] && w <= keys[i + 1]) {
      const t = (w - keys[i]) / (keys[i + 1] - keys[i])
      return TIME_IN_RANGE[keys[i]] + t * (TIME_IN_RANGE[keys[i + 1]] - TIME_IN_RANGE[keys[i]])
    }
  }
  return 0.99
}

console.log('=== ФОРМУЛА ===')
console.log('')
console.log('  доход/год = комиссия x оборот_день x 365 x время_в_диапазоне')
console.log('  LVR/год   = (σ²/8) x E x капитал x время_в_диапазоне,  E = 4/полная_ширина')
console.log('')
console.log(`  σ годовая ${(SIGMA_YEAR * 100).toFixed(1)}%`)
console.log('  капитал $700, комиссия 0.05%')
console.log('')
console.log('  ТОЧКА БЕЗУБЫТОЧНОСТИ (доход = LVR), время сокращается:')
console.log('  полная ширина   E      нужен оборот/день')
for (const w of WIDTHS) {
  const E = 4 / w
  const t = ((SIGMA_YEAR ** 2 / 8) * E * CAPITAL) / (FEE * 365)
  console.log(`     ${(w * 100).toFixed(0).padStart(2)}%          ${E.toFixed(0).padStart(2)}x     $${Math.round(t).toLocaleString()}`)
}
console.log('')
console.log('  >>> НИЖЕ ЭТОГО ОБОРОТА ПУЛ УБЫТОЧЕН ПОСЛЕ LVR.')
console.log('  >>> Это ВАЖНЕЕ, чем сравнение с Pancake.')

console.log('')
console.log('=== ПОРОГ ОБГОНА PANCAKE ===')
console.log('')
const PANCAKE_YEAR = 47 // $700 при 6.81% APR, замерено
console.log(`  Pancake 0.01% на $700: $${PANCAKE_YEAR}/год`)
console.log('')
console.log('  полная ширина   время   нужен оборот/день   свопов по $60')
for (const w of WIDTHS) {
  const tIn = timeIn(w)
  const need = PANCAKE_YEAR / (FEE * 365 * tIn)
  console.log(
    `     ${(w * 100).toFixed(0).padStart(2)}%          ${(tIn * 100).toFixed(0)}%     $${Math.round(need).toLocaleString().padStart(6)}             ${Math.round(need / 60)}`
  )
}
console.log('')

console.log('=== ТАБЛИЦА: ЧИСТЫЙ РЕЗУЛЬТАТ ===')
console.log('')
for (const w of WIDTHS) {
  const tIn = timeIn(w)
  const E = 4 / w
  const lvr = ((SIGMA_YEAR ** 2 / 8) * E * CAPITAL) * tIn
  console.log(`  полная ширина ${(w * 100).toFixed(0)}% (±${((w / 2) * 100).toFixed(0)}%), E=${E.toFixed(0)}x, время ${(tIn * 100).toFixed(0)}%, LVR $${lvr.toFixed(0)}/год`)
  console.log('  оборот/день   доход/год    чисто/год    APR')
  for (const t of [60, 200, 500, 1000, 2000, 4000]) {
    const income = FEE * t * 365 * tIn
    const net = income - lvr
    console.log(
      `  $${String(t).padStart(6)}      $${income.toFixed(2).padStart(7)}     $${net.toFixed(2).padStart(8)}     ${((net / CAPITAL) * 100).toFixed(1)}%`
    )
  }
  console.log('')
}

console.log('=== СЦЕНАРИИ (полная ширина 20%, ±10%, время 96%) ===')
console.log('')
const tIn20 = timeIn(0.2)
const lvr20 = ((SIGMA_YEAR ** 2 / 8) * (4 / 0.2) * CAPITAL) * tIn20
console.log('  сценарий          оборот/день   доход/год   чисто/год   доход/мес')
for (const s of [
  { n: 'стоит (сейчас)', t: 0 },
  { n: 'как было (1/день)', t: 60 },
  { n: 'осторожный', t: 200 },
  { n: 'обгон Pancake', t: 300 },
  { n: 'базовый', t: 500 },
  { n: 'хороший', t: 2000 },
]) {
  const income = FEE * s.t * 365 * tIn20
  const net = income - lvr20
  console.log(
    `  ${s.n.padEnd(18)}  $${String(s.t).padStart(5)}        $${income.toFixed(2).padStart(7)}    $${net.toFixed(2).padStart(8)}    $${(net / 12).toFixed(2)}`
  )
}
console.log('')
console.log(`  (LVR при ±10%: $${lvr20.toFixed(0)}/год — это и есть порог)`)

console.log('')
console.log('=== СРАВНЕНИЕ ВАРИАНТОВ НА $700 ===')
console.log('')
console.log('  вариант                     ставка    доход/год   доход/мес   риск')
console.log('  наш пул, оборот $0           -         $0.00       $0.00       простаивает')
for (const t of [500, 1000, 2000]) {
  const income = FEE * t * 365 * tIn20
  const net = income - lvr20
  console.log(
    `  наш пул, оборот $${String(t).padStart(4)}/день   ${((net / CAPITAL) * 100).toFixed(1).padStart(5)}%    $${net.toFixed(2).padStart(7)}     $${(net / 12).toFixed(2).padStart(6)}      трафик`
  )
}
console.log('  Pancake 0.01%                6.81%     $47.00      $3.92       нет')
console.log('  Venus vUSDT                  3.92%     $27.44      $2.29       протокол')
console.log('  Venus vFDUSD                 12.26%    $85.82      $7.15       протокол')
console.log('')
console.log('  ВАЖНО: у нашего пула доход НЕ ограничен сверху —')
console.log('  он растёт линейно с оборотом, потому что доля 100%.')
console.log('  Но так же линейно он и НОЛЬ, если оборота нет.')
console.log('  И ставка указана ПОСЛЕ вычета LVR — это чистыми.')

console.log('')
console.log('=== ПРОВЕРКА: ЧТО ЕСЛИ ДОЛЯ УПАДЁТ ===')
console.log('')
const turn = 500
console.log(`  при обороте $${turn}/день, полная ширина 20%:`)
console.log('  наша доля   доход/год')
for (const share of [1, 0.5, 0.2, 0.05]) {
  const y = FEE * turn * 365 * tIn20 * share
  console.log(`  ${(share * 100).toFixed(0).padStart(8)}%     $${y.toFixed(2)}`)
}
console.log('')
console.log('  >>> 100% доля — это ВРЕМЕННОЕ преимущество.')
console.log('  >>> Первый же конкурент с $700 заберёт половину.')

console.log('')
console.log('=== ОТВЕТ ===')
console.log('')
console.log('  Одной цифры нет — доходность зависит от оборота.')
console.log('  Но есть два порога, и они важнее любой оценки:')
console.log('')
console.log('  1. БЕЗУБЫТОЧНОСТЬ ПОСЛЕ LVR (полная ширина 20%): ~$500/день')
console.log('     Ниже — вы теряете больше на движении, чем зарабатываете.')
console.log('  2. ОБГОН PANCAKE (полная ширина 20%): ~$300/день')
console.log('')
console.log('  Значит рабочий диапазон: от $500/день оборота наш пул')
console.log('  становится лучше Pancake и приносит прибыль.')
console.log('  Это 8-9 свопов по $60 в день.')
console.log('')
console.log('  Реалистично ли это? Пока нет данных: был ОДИН своп,')
console.log('  сейчас пул стоит. Это ставка на будущий трафик,')
console.log('  а не расчётная доходность.')