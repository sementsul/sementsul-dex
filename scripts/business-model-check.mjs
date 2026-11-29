// ГЛАВНОЕ: есть ли у нашего DEX вообще бизнес-модель?
//
// Проверил контракт:
//   • поле `feeProtocol` объявлено в структуре Slot0 (строка 325),
//     но НИГДЕ не используется;
//   • функции collectProtocol НЕТ в списке функций пула;
//   • в swap() комиссия целиком уходит в feeGrowthGlobal, то есть LP.
//
// Значит владелец DEX получает НОЛЬ с чужой ликвидности.
// Проверяю, что это значит в деньгах.
const CAP = 700

console.log('=== 1. КУДА ИДЁТ КОМИССИЯ ===')
console.log('')
console.log('  В swap() строка 674:')
console.log('     feeGrowthGlobalX128 += feeAmount × 2^128 / liquidity')
console.log('')
console.log('  100% комиссии распределяется между LP этого пула.')
console.log('  Владельцу DEX — НОЛЬ.')
console.log('')
console.log('  Подтверждение:')
console.log('     • feeProtocol объявлено (стр. 325) — но не читается нигде;')
console.log('     • collectProtocol() ОТСУТСТВУЕТ в контракте;')
console.log('     • в фабрике нет setProtocolFee.')

console.log('')
console.log('=== 2. СЦЕНАРИЙ: ЧУЖОЙ ОБОРОТ ПРОШЁЛ ЧЕРЕЗ DEX ===')
console.log('')
console.log('  Допустим (недостижимо, но для понимания масштаба):')
console.log('     оборот $1 000 000/день, комиссия 0.05%')
console.log('')
const vol = 1_000_000
const fee = 0.0005
const lpIncome = vol * fee * 365
console.log(`  комиссий собрано: $${lpIncome.toLocaleString()}/год`)
console.log(`  из них LP:         $${lpIncome.toLocaleString()}/год (100%)`)
console.log(`  из них ВАМ:        $0/год`)
console.log('')
console.log('  >>> ВЫ ЗАРАБОТАЕТЕ НОЛЬ, даже если через DEX пойдут миллионы.')
console.log('  >>> Единственный способ вам заработать — самому быть LP.')
console.log('  >>> А LP на узком диапазоне проигрывает LVR. Это тупик.')

console.log('')
console.log('=== 3. СКОЛЬКО ДАЛ БЫ ПРОТОКОЛЬНЫЙ СБОР ===')
console.log('')
console.log('  Uniswap V3 берёт protocolFee до 1/6 от комиссии LP.')
console.log('  При обороте $1M/день и fee 0.05%:')
for (const share of [1 / 6, 1 / 10, 1 / 4, 1 / 2]) {
  const collected = lpIncome * share
  console.log(
    `     доля протоколу 1/${Math.round(1 / share)}: $${Math.round(lpIncome * share).toLocaleString()}/год ($${Math.round(lpIncome * share / 12).toLocaleString()}/мес)`
  )
}
console.log('')
console.log('  >>> ВОТ ГДЕ БИЗНЕС-МОДЕЛЬ. Но её в контракте НЕТ.')
console.log('  >>> Это не «настройка», это отсутствующая функция.')
console.log('  >>> Нужен новый контракт пула + новый деплой фабрики.')

console.log('')
console.log('=== 4. ПОЧЕМУ ЭТО НЕ ПРОСТО «ДОБАВИТЬ ФУНКЦИЮ» ===')
console.log('')
console.log('  Сейчас LP получают 100% комиссии. Это ОБЕЩАНИЕ, данное')
console.log('  тем, кто уже добавил ликвидность (включая вас).')
console.log('')
console.log('  Добавить protocolFee в новый пул — законно, но:')
console.log('     • новый пул будет МЕНЕЕ привлекателен для LP (0.05% минус сбор);')
console.log('     • старый пул нельзя обновить (admin в конструкторе);')
console.log('     • придётся объяснять, почему условия изменились.')
console.log('')
console.log('  Честный путь: новый пул с явно объявленным protocolFee,')
console.log('  например 1/6. Тогда при $1M/день это $30 417/год вам.')

console.log('')
console.log('=== 5. СРАВНЕНИЕ: ЧТО РЕАЛЬНО СТОИТ ДЕЛАТЬ ===')
console.log('')
console.log('  вариант                                    ваш доход/год   работа')
console.log(`  держать $700 в vFDUSD                      $${(CAP * 0.1304).toFixed(0)}            25 минут`)
console.log(`  держать $700 в своём пуле (нет оборота)    $0            0`)
console.log(`  свой пул + $10M/день оборота, БЕЗ протокола $0            дни`)
console.log(`  свой пул + $10M/день, С протоколом 1/6     $${Math.round(10_000_000 * 0.0005 * 365 / 6).toLocaleString()}          дни + аудит`)
console.log('')
console.log('  >>> Разница между строкой 3 и 4 — вся суть. Без протокольного')
console.log('  >>> сбора DEX не приносит вам ничего, сколько бы ни работал.')
console.log('')
console.log('  >>> Но строка 4 требует $10M/день чужого оборота.')
console.log('  >>> Это конкуренция с Pancake ($10.9M/день на USDT/USDC).')
console.log('  >>> Реалистичность: низкая в обозримом будущем.')

console.log('')
console.log('=== 6. ВЫВОД ===')
console.log('')
console.log('  Вы правы: $73/год — это фигня. И я должен был сказать раньше,')
console.log('  что это не «пока мало», а ПОТОЛОК при таком капитале.')
console.log('')
console.log('  Но есть проблема глубже:')
console.log('     1. $700 в LP не даст больше $100/год ни при каких настройках;')
console.log('     2. наш DEX юридически не может заплатить вам с чужой ликвидности;')
console.log('     3. агрегаторы физически не подключатся (slot0 на 5 полей);')
console.log('     4. значит цепочка «пул -> агрегатор -> оборот -> доход»')
console.log('        не работает ни на одном шаге.')
console.log('')
console.log('  Что имеет смысл:')
console.log('     • $700 -> vFDUSD, $73-91/год, и закрыть тему;')
console.log('     • DEX оставить как готовую инфраструктуру/портфолио,')
console.log('       не ожидая от него дохода;')
console.log('     • если хотите доход с DEX — нужен новый контракт с')
console.log('       protocolFee, и это отдельный проект с отдельным бюджетом.')