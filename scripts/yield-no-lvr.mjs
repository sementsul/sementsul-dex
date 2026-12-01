#!/usr/bin/env node
/**
 * Доход LP по правилам CALC-RULES.md: без LVR.
 *
 * Здесь НЕТ и не должно быть:
 *   - LVR, σ²/8, σ²/(4w) — это упущенная выгода, не расход;
 *   - вычитания «impermanent loss» из дохода — при возврате цены он исчезает;
 *   - любых оценок риска через волатильность.
 *
 * Есть только:
 *   доход = объём через пул × ставка комиссии
 *   расход = газ на ре-центры
 *
 * Капитал на доход не влияет. Влияет объём.
 */
const P_BNB = 552.86
const P_SLIS = 574.15
const GAS_RECENTER = 320_000 // 3 tx: burn + mint + collect
const GWEI = 0.05
const GAS_USD = GAS_RECENTER * GWEI * 1e-9 * P_BNB
const SIGMA_DAY = 0.000613 // только для оценки частоты ре-центров

console.log('=== ДОХОД БЕЗ LVR (правило CALC-RULES.md) ===')
console.log('')
console.log('  доход = объём × ставка комиссии')
console.log('  расход = газ на ре-центры')
console.log('  больше ничего не вычитается')
console.log('')

// ---------- 1. ставка ----------
console.log('=== СТАВКА В ТИРАХ ===')
console.log('')
for (const [name, fee] of [['0.005%', 50], ['0.05%', 500], ['0.25%', 2500], ['1%', 10000]]) {
  console.log(`  тир ${name.padEnd(7)} = ${(fee / 10000).toFixed(3)}% с оборота`)
}
console.log('')

// ---------- 2. доход от объёма ----------
console.log('=== ДОХОД ОТ ОБЪЁМА (тир 0.05%) ===')
console.log('')
console.log('  объём/день    комиссии/день   /мес      /год      APR на $605')
console.log('  ' + '-'.repeat(66))
for (const v of [0, 10, 50, 100, 250, 500, 1000, 1500, 21000]) {
  const d = v * 0.0005
  console.log(
    '  $' + String(v).padStart(9) +
    '   $' + d.toFixed(3).padStart(11) +
    '   $' + (d * 30).toFixed(2).padStart(7) +
    '   $' + (d * 365).toFixed(0).padStart(6) +
    '   ' + ((d * 365) / 605 * 100).toFixed(1).padStart(9) + '%'
  )
}
console.log('')

// ---------- 3. сколько нужно для $19.41 ----------
console.log('=== СКОЛЬКО НУЖНО ДЛЯ $19.41/МЕС ===')
console.log('')
// Ставка хранится в единицах 1e-6: 500 = 0.0005 = 0.05%.
// Раньше здесь стояло fee/10000, то есть 500/10000 = 0.05 — это 5%, а не
// 0.05%. Ошибка в 100 раз занижала нужный объём. Правильный делитель — 1e6.
const RATE = (fee) => fee / 1_000_000
for (const [name, fee] of [['0.005%', 50], ['0.05%', 500], ['0.25%', 2500]]) {
  const need = (19.41 / 30) / RATE(fee)
  console.log(`  тир ${name.padEnd(7)} ставка ${(RATE(fee) * 100).toFixed(3)}%  нужно объёма $${need.toFixed(0).padStart(6)}/день`)
}
console.log('')
console.log('  Весь оборот slisBNB по всем пулам: $21 000/день')
console.log('')
for (const [name, fee] of [['0.005%', 50], ['0.05%', 500], ['0.25%', 2500]]) {
  const need = (19.41 / 30) / RATE(fee)
  console.log(`  тир ${name.padEnd(7)} = ${(need / 21000 * 100).toFixed(2)}% всего рынка`)
}
console.log('')

// ---------- 4. газ на ре-центры ----------
console.log('=== РАСХОД: ГАЗ НА РЕ-ЦЕНТРЫ ===')
console.log('')
console.log('  один ре-центр (burn + mint + collect) =', GAS_RECENTER, 'газ = $' + GAS_USD.toFixed(4))
console.log('')
console.log('  E[время до выхода из полосы] = (w/σ)²  (σ = 0.0613%/день)')
console.log('')
console.log('  полоса    E[t]         ре-ц/мес   газ/мес    объём для окупаемости газа')
console.log('  ' + '-'.repeat(76))
for (const w of [0.0005, 0.001, 0.0025, 0.005, 0.01]) {
  const eDays = (w * w) / (SIGMA_DAY * SIGMA_DAY)
  const perMonth = 30 / eDays
  const gasMonth = perMonth * GAS_USD
  const volForGas = gasMonth / 30 / 0.0005
  console.log(
    '  ±' + (w * 100).toFixed(2).padStart(5) + '%' +
    '   ' + (eDays > 999 ? '999+' : eDays.toFixed(1)).padStart(7) + ' дн' +
    '   ' + perMonth.toFixed(2).padStart(8) +
    '   $' + gasMonth.toFixed(4).padStart(8) +
    '   $' + volForGas.toFixed(2).padStart(8) + '/день'
  )
}
console.log('')

// ---------- 5. итог ----------
console.log('=== ИТОГ: ЧИСТЫЙ ДОХОД ===')
console.log('')
console.log('  капитал $605, тир 0.05%, полоса ±0.10%')
console.log('  ре-центров/мес 2.85, газ $0.025/мес')
console.log('')
console.log('  объём/день    комиссии/мес   газ/мес    ЧИСТО/мес')
console.log('  ' + '-'.repeat(56))
for (const v of [0, 50, 114, 250, 500, 1410]) {
  const feeMonth = v * 0.0005 * 30
  const gasMonth = (30 / ((0.001 * 0.001) / (SIGMA_DAY * SIGMA_DAY))) * GAS_USD
  const net = feeMonth - gasMonth
  console.log(
    '  $' + String(v).padStart(9) +
    '   $' + feeMonth.toFixed(2).padStart(9) +
    '   $' + gasMonth.toFixed(3).padStart(7) +
    '   $' + net.toFixed(2).padStart(9)
  )
}
console.log('')
console.log('  $19.41/мес достигается при объёме ~$1 294/день (газ почти не влияет).')
console.log('')

console.log('=== ЧТО ОСТАЛОСЬ НЕИЗВЕСТНЫМ ===')
console.log('')
console.log('  Единственная настоящая неопределённость — ОБЪЁМ.')
console.log('  Он зависит не от капитала и не от ширины полосы,')
console.log('  а от того, попадёт ли пул в маршрут обмена.')
console.log('')
console.log('  Измерено по старым данным:')
console.log('    оборот slisBNB по всем пулам   $21 000/день')
console.log('    оборот нашей пары при открытии  $555 за 11 минут (разово)')
console.log('    типичный поток после сшивки     ~0')
console.log('')
console.log('  Значит вопрос не «сколько заработаем на $605»,')
console.log('  а «как сделать так, чтобы через пул шёл объём».')
console.log('  Пока он не в маршруте — доход ровно ноль при любом капитале.')