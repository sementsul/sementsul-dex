// Экономика: что реально даст flash-заём на нашем пуле.
//
// ИЗМЕРЕННЫЕ ФАКТЫ (форк BSC, не догадки):
//   • покупка WBNB (цена вниз):        120 310 газа
//   • продажа WBNB (цена вверх):     3 689 364 газа  ← в 30 раз дороже
//   • flash-механика уже работает: пул отдаёт токены ДО оплаты
//   • в пуле: $0.07 USDT и 1.136 WBNB ($636)
//
// Теперь считаем деньги. Главный вопрос не «можно ли», а «сколько даст».
const GAS_BUY = 120_310
const GAS_SELL = 3_689_364
const GAS_FLASH_EXTRA = 50_000 // callback заёмщика

// BSC: 0.05 gwei, BNB ~$560
const GWEI = 0.05
const BNB_USD = 560
const gasCostUsd = (units) => (units * GWEI * 1e-9) * BNB_USD

const USDT_IN_POOL = 0.06573502
const WBNB_IN_POOL = 1.13601899
const FEE = 0.0005 // 0.05%

console.log('=== СТОИМОСТЬ ГАЗА ===')
console.log(`  покупка WBNB  (${GAS_BUY.toLocaleString()} газа): $${gasCostUsd(GAS_BUY).toFixed(8)}`)
console.log(`  продажа WBNB  (${GAS_SELL.toLocaleString()} газа): $${gasCostUsd(GAS_SELL).toFixed(8)}`)
console.log(`  туда-обратно: $${gasCostUsd(GAS_BUY + GAS_SELL).toFixed(8)}`)
console.log('')
console.log('  (газ на BSC почти бесплатный, это не проблема сама по себе)')
console.log('')

console.log('=== СКОЛЬКО МОЖНО ЗАНЯТЬ ===')
console.log(`  WBNB в пуле: ${WBNB_IN_POOL.toFixed(4)} шт = $${(WBNB_IN_POOL * 560).toFixed(2)}`)
console.log(`  USDT в пуле: $${USDT_IN_POOL.toFixed(2)}  ← практически ноль`)
console.log('')
console.log('  Значит занять можно ТОЛЬКО WBNB, и только 1.136 шт.')
console.log('  Занять USDT нельзя — их в пуле нет.')
console.log('')

console.log('=== СКОЛЬКО ЗАРАБОТАЕТ ПУЛ НА ОДНОМ FLASH-ЗАЁМЕ ===')
console.log('  Комиссия берётся с оборота займа, по ставке пула 0.05%:')
console.log('')
console.log('  заём, WBNB   заём, $   комиссия пула, $   комиссия, ₽')
for (const w of [0.1, 0.5, 1.0, 1.136]) {
  const usd = w * 560
  const fee = usd * FEE
  console.log(`  ${w.toFixed(3).padStart(9)}   ${usd.toFixed(2).padStart(7)}   ${fee.toFixed(8).padStart(16)}   ${(fee * 92).toFixed(6).padStart(12)}`)
}

console.log('')
console.log('=== СКОЛЬКО НУЖНО ЗАЁМОВ ДЛЯ ОСМЫСЛЕННОГО ДОХОДА ===')
const maxBorrowUsd = WBNB_IN_POOL * 560
const maxFeePerFlash = maxBorrowUsd * FEE
console.log(`  максимальный заём: $${maxBorrowUsd.toFixed(2)}`)
console.log(`  комиссия с него:   $${maxFeePerFlash.toFixed(6)}`)
console.log('')
for (const target of [1, 5, 20, 100]) {
  const n = target / maxFeePerFlash
  console.log(`  $${target.toString().padStart(3)}/мес → ${n.toFixed(0).padStart(7)} займов/мес = ${(n / 30).toFixed(0).padStart(6)}/день`)
}
console.log('')
console.log('  Для сравнения: 1000 займов в день — это заём каждые 86 секунд')
console.log('  круглосуточно, всегда на полную сумму. Нереально.')

console.log('')
console.log('=== ПОЧЕМУ АРБИТРАЖНИК НЕ ПРИДЁТ ===')
console.log('')
console.log('  1. ЁМКОСТЬ. Даже весь пул ($636) — это меньше, чем средняя')
console.log('     арбитражная сделка на BSC. Прибыль с $636 при разнице цен')
console.log('     0.1% = $0.64, минус наши 0.05% ($0.32) = $0.32. Смешно.')
console.log('')
console.log('  2. РЯДОМ ЕСТЬ БОЛЬШЕ. Pancake V3 даёт сотни тысяч, Aave —')
console.log('     миллионы. Зачем занимать $636, если можно $600 000?')
console.log('     Комиссия та же 0.05%, а прибыль в 1000 раз больше.')
console.log('')
console.log('  3. НАПРАВЛЕНИЕ. Занять можно только WBNB. Чтобы вернуть заём,')
console.log('     его надо продать — а продажа в нашем пуле стоит 3.69M газа')
console.log('     и уводит цену на максимум (проверено). То есть заёмщик')
console.log('     обязан возвращать WBNB, а не USDT. Это сужает сценарии.')
console.log('')
console.log('  4. БЕССМЫСЛЕННОСТЬ. Арбитражнику вообще не нужен заём, чтобы')
console.log('     торговать у нас: оборот $100-500 покрывается любым ботом из')
console.log('     собственных средств. Flash нужен, когда не хватает денег на')
console.log('     СДЕЛКУ. У нас сделка микроскопическая.')

console.log('')
console.log('=== ГДЕ FLASH РЕАЛЬНО НУЖЕН ===')
console.log('  • ликвидации (нужно погасить долг, чтобы забрать залог);')
console.log('  • рефинансирование (закрыть один займ другим);')
console.log('  • арбитраж с большим объёмом, где своих денег не хватает.')
console.log('')
console.log('  На нашем пуле нет ни долгов, ни залогов, ни объёма.')
console.log('  Механизм правильный, но применять его не к чему.')

console.log('')
console.log('=== ВЫВОД ===')
const breakEvenFlashes = gasCostUsd(GAS_BUY + GAS_SELL) / maxFeePerFlash
console.log(`  Один flash-заём даёт пулу $${maxFeePerFlash.toFixed(6)}.`)
console.log(`  Газ на его обслуживание (если бы платил пул): $${gasCostUsd(GAS_BUY + GAS_SELL).toFixed(8)}.`)
console.log(`  Формально это в ${(maxFeePerFlash / gasCostUsd(GAS_BUY + GAS_SELL)).toFixed(0)} раз больше газа.`)
console.log('')
console.log('  Но газ платит заёмщик, а не пул. Для пула доход — чистые')
console.log(`  $${maxFeePerFlash.toFixed(6)} с займа. Проблема не в расходах, а в том,`)
console.log('  что займов не будет: нет причин занимать $636 при наличии')
console.log('  площадок с миллионами и при прибыли в центы.')