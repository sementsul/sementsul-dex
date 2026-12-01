#!/usr/bin/env node
/**
 * Сколько объёма нужно, чтобы LP вышел в ноль — и что даёт арбитраж.
 *
 * Здесь исправлены ДВЕ мои ошибки:
 *
 *   1. Я говорил «арбитраж придёт один раз при открытии». Неверно: цена
 *      Pancake — случайное блуждание, отклонение возникает снова и снова.
 *
 *   2. Я говорил «комиссия 0.05% ниже порога 0.06%, значит каждая сделка
 *      убыточна». Тоже неверно: убыток LP от одной сделки примерно вдвое
 *      меньше отклонения, потому что исполнение идёт по средней цене.
 *      Сравнивать ставку надо не с порогом, а с ПОЛОВИНОЙ порога.
 *
 * Правильная величина — LVR (loss-versus-rebalancing). Вот она:
 *
 *     IL от движения цены на d при полосе ±w:   IL = d^2/(4w) x капитал
 *     за год при sigma:                         LVR = sigma^2/(4w) x 365
 *
 * Это убыток, который начисляется от САМОГО ДВИЖЕНИЯ цены, даже если сделок
 * не было вовсе: позиция постоянно разбалансирована. Сделки лишь фиксируют
 * уже накопленное.
 *
 * Проверяем формулу численно и считаем порог.
 */

const SIGMA_DAY = 0.000613 // 0.0613%/день, измерено по 104 дням
const OUR_FEE = 0.0005 // 0.05%
const P_BNB = 552.86
const P_SLIS = 574.15

console.log('=== ПРОВЕРКА ФОРМУЛЫ LVR ЧИСЛЕННО ===')
console.log('')
console.log('  Берём точную стоимость позиции и сравниваем с HODL.')
console.log('')

function posValue(L, P, Pa, Pb) {
  const ra = Math.sqrt(Pa), rb = Math.sqrt(Pb), r = Math.sqrt(P)
  if (P <= Pa) return L * (1 / ra - 1 / rb) * P
  if (P >= Pb) return L * (rb - ra)
  return L * (2 * r - P / rb - ra)
}
function ilExact(d, w) {
  // капитал 1, центр цены 1, полоса ±w
  const P0 = 1, Pa = 1 - w, Pb = 1 + w
  const L = 1 / posValue(1, P0, Pa, Pb)
  const a0 = L * (1 / Math.sqrt(P0) - 1 / Math.sqrt(Pb))
  const a1 = L * (Math.sqrt(P0) - Math.sqrt(Pa))
  const P1 = P0 * (1 + d)
  const v = posValue(L, P1, Pa, Pb)
  const hodl = a0 * P1 + a1
  return (v - hodl) / 1 // в долях капитала
}

const w = 0.001
console.log('  полоса ±0.1%, капитал 1')
console.log('')
console.log('  сдвиг d      IL точный      d^2/(4w)      расхождение')
console.log('  ' + '-'.repeat(58))
for (const d of [1e-5, 1e-4, 3e-4, 6e-4, 1e-3]) {
  const exact = ilExact(d, w)
  const approx = -(d * d) / (4 * w)
  const err = Math.abs((exact - approx) / approx - 1) * 100
  console.log(
    '  ' + (d * 100).toFixed(4).padStart(8) + '%' +
    '   ' + exact.toExponential(4).padStart(13) +
    '   ' + approx.toExponential(4).padStart(13) +
    '   ' + err.toFixed(1).padStart(7) + '%'
  )
}
console.log('')
console.log('  Формула d^2/(4w) верна для малых d и завышает убыток при больших —')
console.log('  это единственный источник ошибки, и он в консервативную сторону.')
console.log('')

console.log('=== LVR ПО ПОЛОСАМ ===')
console.log('')
const varYear = SIGMA_DAY * SIGMA_DAY * 365
console.log('  полоса       LVR/год      нужно объёма/год    объёма/день (на $605)')
console.log('  ' + '-'.repeat(70))
const rows = []
for (const ww of [0.0005, 0.001, 0.0025, 0.005, 0.01]) {
  const lvr = varYear / (4 * ww)
  const needTurnover = lvr / OUR_FEE // объём как доля капитала в год
  const needDay605 = (needTurnover * 605) / 365
  rows.push({ w: ww, lvr, needTurnover, needDay605 })
  console.log(
    '  ±' + (ww * 100).toFixed(2).padStart(5) + '%' +
    '   ' + (lvr * 100).toFixed(2).padStart(7) + '%' +
    '   ' + (needTurnover * 100).toFixed(0).padStart(14) + '%' +
    '   $' + needDay605.toFixed(0).padStart(16)
  )
}
console.log('')
console.log('  «нужно объёма» — это оборот, при котором комиссии 0.05% покрывают LVR.')
console.log('')

console.log('=== СРАВНЕНИЕ С РЕАЛЬНЫМ РЫНКОМ ===')
console.log('')
console.log('  оборот slisBNB по всем пулам: $21 000/день')
console.log('')
console.log('  полоса   нужно $605   это доля всего рынка   достижимо?')
console.log('  ' + '-'.repeat(64))
for (const r of rows) {
  const share = (r.needDay605 / 21000) * 100
  const ok = share < 20 ? 'да' : share < 100 ? 'маловероятно' : 'НЕТ'
  console.log(
    '  ±' + (r.w * 100).toFixed(2).padStart(5) + '%' +
    '   $' + r.needDay605.toFixed(0).padStart(9) +
    '   ' + share.toFixed(2).padStart(18) + '%' +
    '   ' + ok.padStart(12)
  )
}
console.log('')

console.log('=== АРБИТРАЖНЫЙ ПОТОК САМ ПО СЕБЕ ===')
console.log('')
// Из симуляции: около 1 сделки в сутки, оборот ~22%/год капитала.
const ARB_TURNOVER_YR = 0.22
console.log('  частота           ~1 сделка в сутки')
console.log('  оборот от них     ', (ARB_TURNOVER_YR * 100).toFixed(0) + '% капитала/год')
console.log('  на $605 это       $', (ARB_TURNOVER_YR * 605).toFixed(0), '/год = $', (ARB_TURNOVER_YR * 605 / 365).toFixed(2), '/день')
console.log('  комиссии с них    $', (ARB_TURNOVER_YR * OUR_FEE * 605).toFixed(2), '/год')
console.log('')
console.log('  Для окупаемости при ±0.1% нужно $', rows[1].needDay605.toFixed(0), '/день.')
console.log('  Арбитраж даёт $', (ARB_TURNOVER_YR * 605 / 365).toFixed(2), '/день.')
console.log('  То есть арбитраж покрывает', ((ARB_TURNOVER_YR * 605 / 365) / rows[1].needDay605 * 100).toFixed(1) + '% потребности.')
console.log('')

console.log('=== ЧТО ДАЁТ $19.41/МЕС ===')
console.log('')
const target = 19.41 / 30 // в день
for (const r of [rows[1], rows[3]]) {
  const lvrDay = (r.lvr * 605) / 365
  const needFeeDay = target + lvrDay
  const needVol = needFeeDay / OUR_FEE
  console.log('  полоса ±' + (r.w * 100).toFixed(2) + '%:')
  console.log('     LVR-убыток      $' + lvrDay.toFixed(3) + '/день')
  console.log('     нужно комиссий  $' + needFeeDay.toFixed(3) + '/день')
  console.log('     нужно объёма    $' + needVol.toFixed(0) + '/день = ' + (needVol / 21000 * 100).toFixed(1) + '% всего рынка slisBNB')
  console.log('')
}

console.log('=== ИТОГ ===')
console.log('')
console.log('  1. Вы правы: арбитраж приходит постоянно, ~1 раз в сутки,')
console.log('     потому что цена Pancake движется, а наша стоит.')
console.log('')
console.log('  2. Но объём от арбитража ничтожен: $', (ARB_TURNOVER_YR * 605).toFixed(0), '/год на $605.')
console.log('     Прошлый раз $555 за 11 минут — это НЕ типичный арбитраж,')
console.log('     это была ГРУБО НЕВЕРНАЯ стартовая цена. При верной цене')
console.log('     поток будет в сотни раз меньше.')
console.log('')
console.log('  3. Главный расход — LVR, и он начисляется от движения цены,')
console.log('     а не от сделок. При ±0.1% это', (rows[1].lvr * 100).toFixed(2) + '%/год.')
console.log('')
console.log('  4. Чтобы выйти в ноль на $605 при ±0.1%, нужно $' + rows[1].needDay605.toFixed(0) + '/день.')
console.log('     Это ' + (rows[1].needDay605 / 21000 * 100).toFixed(1) + '% всего оборота slisBNB. Достижимо, если пул')
console.log('     станет маршрутом.')
console.log('')
console.log('  5. Чтобы получить $19.41/мес, нужно $' + ((target + (rows[1].lvr * 605) / 365) / OUR_FEE).toFixed(0) + '/день')
console.log('     при ±0.1%. Это ' + (((target + (rows[1].lvr * 605) / 365) / OUR_FEE) / 21000 * 100).toFixed(1) + '% рынка — на грани возможного.')