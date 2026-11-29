// Разбор: почему продажа WBNB не идёт, и насколько это критично.
//
// Данные:
//   тик -63281, шаг 10, ликвидность 4509276405385454871807
//   инициализированные тики: -63400, -63360, -63320, -63280
//   текущий тик ВНУТРИ диапазона (-63400 … -63280)
//
// Значит позиция не «вышла за границу» — наоборот, цена внутри. Тогда
// почему USDT в пуле всего $0.07?
//
// Потому что диапазон УЗКИЙ: от -63400 до -63280 это всего 120 тиков при
// шаге 10. В логарифмической шкале тика 120 шагов — это изменение цены на
// ~1.2%. Позиция покрывает 0.6% вниз и 0.6% вверх от входа.
//
// Внутри такого узкого диапазона количества токенов жёстко связаны
// ликвидностью. И тут возникает вопрос: соответствует ли фактический
// баланс пула теоретическому для этой L и этих границ?
//
// Если НЕ соответствует — в пуле дефицит USDT, и это уже другой разговор.
const Q96 = 2 ** 96
const MIN_SQRT = 4295128739n

// Точные формулы V3 в BigInt (как в контракте)
const mulDiv = (a, b, d) => (a * b) / d
const mulDivUp = (a, b, d) => {
  const p = a * b
  return p === 0n ? 0n : (p - 1n) / d + 1n
}
function getAmount0Delta(a, b, L, up) {
  if (a > b) [a, b] = [b, a]
  const n1 = L * (1n << 96n)
  const n2 = b - a
  return up ? mulDivUp(mulDivUp(n1, n2, b), 1n, a) : mulDiv(n1, n2, b) / a
}
function getAmount1Delta(a, b, L, up) {
  if (a > b) [a, b] = [b, a]
  return up ? mulDivUp(L, b - a, 1n << 96n) : mulDiv(L, b - a, 1n << 96n)
}

// sqrtP по тику: sqrt(1.0001^tick) * 2^96
function sqrtRatioAtTick(tick) {
  return BigInt(Math.floor(Math.pow(1.0001, tick / 2) * Q96))
}

const L = 4509276405385454871807n
const tickLower = -63400
const tickUpper = -63280
const sqrtLower = sqrtRatioAtTick(tickLower)
const sqrtUpper = sqrtRatioAtTick(tickUpper)
const sqrtCur = 3348424753209009520695330987n

console.log('=== ТЕОРЕТИЧЕСКИЕ РЕЗЕРВЫ ДЛЯ ЭТОЙ ПОЗИЦИИ ===')
console.log(`  L = ${L}`)
console.log(`  диапазон тиков: ${tickLower} … ${tickUpper} (шаг 10, всего ${(tickUpper - tickLower) / 10} шагов)`)
console.log(`  sqrtLower = ${sqrtLower}`)
console.log(`  sqrtUpper = ${sqrtUpper}`)
console.log(`  sqrtCur   = ${sqrtCur}`)
console.log('')

// Цена в человеческом виде
const pLower = (Number(sqrtLower) / Q96) ** 2
const pUpper = (Number(sqrtUpper) / Q96) ** 2
const pCur = (Number(sqrtCur) / Q96) ** 2
console.log(`  цена нижняя: ${(1 / pLower).toFixed(2)} USDT/WBNB`)
console.log(`  цена текущая: ${(1 / pCur).toFixed(2)} USDT/WBNB`)
console.log(`  цена верхняя: ${(1 / pUpper).toFixed(2)} USDT/WBNB`)
console.log('')
console.log(`  диапазон цены: ${(((1 / pLower) / (1 / pUpper)) - 1) * 100 > 0 ? '+' : ''}${(((1 / pLower) / (1 / pUpper)) - 1) * 100}% всего`)
console.log(`  ширина: от ${(1 / pUpper).toFixed(2)} до ${(1 / pLower).toFixed(2)} USDT`)

// Токены в позиции при текущей цене
function amountsAt(sqrtP) {
  if (sqrtP <= sqrtLower) {
    // цена ниже диапазона: только token1... но у нас token0=USDT!
    // Осторожно: token0 = USDT, token1 = WBNB. Цена = token1/token0.
    // При цене НИЖЕ диапазона в позиции только token0? Нет:
    // в V3 при цене ниже диапазона держится token0 (более "дорогой" по цене).
    // Проверим формулами ниже.
    return {
      amount0: getAmount0Delta(sqrtLower, sqrtUpper, L, false),
      amount1: 0n,
      where: 'ниже',
    }
  }
  if (sqrtP >= sqrtUpper) {
    return { amount0: 0n, amount1: getAmount1Delta(sqrtLower, sqrtUpper, L, false), where: 'выше' }
  }
  return {
    amount0: getAmount0Delta(sqrtP, sqrtUpper, L, false),
    amount1: getAmount1Delta(sqrtLower, sqrtP, L, false),
    where: 'внутри',
  }
}

const theo = amountsAt(sqrtCur)
console.log('')
console.log(`  где цена: ${theo.where}`)
console.log(`  ТЕОРЕТИЧЕСКИ должно быть:`)
console.log(`    token0 (USDT): ${Number(theo.amount0) / 1e18}`)
console.log(`    token1 (WBNB): ${Number(theo.amount1) / 1e18}`)
console.log('')
console.log('  ФАКТИЧЕСКИ в пуле:')
console.log('    token0 (USDT): 0.06573502')
console.log('    token1 (WBNB): 1.13601899')
console.log('')

const realUsdt = 0.06573502
const realWbnb = 1.13601899
const theoUsdt = Number(theo.amount0) / 1e18
const theoWbnb = Number(theo.amount1) / 1e18

console.log('=== СРАВНЕНИЕ ===')
console.log(`  USDT: факт ${realUsdt.toFixed(8)} против теории ${theoUsdt.toFixed(8)}`)
console.log(`  WBNB: факт ${realWbnb.toFixed(8)} против теории ${theoWbnb.toFixed(8)}`)
console.log('')

if (theoUsdt > 0 && Math.abs(realUsdt / theoUsdt - 1) < 0.05) {
  console.log('  USDT совпадает с теорией.')
} else if (theoUsdt === 0) {
  console.log('  По теории USDT в позиции быть НЕ ДОЛЖНО, а он есть —')
  console.log('  значит в пуле есть «лишние» токены (возможно, от неучтённых')
  console.log('  комиссий или от отдельной позиции).')
} else {
  console.log(`  USDT расходится в ${(realUsdt / theoUsdt).toFixed(2)} раз!`)
}

if (theoWbnb > 0 && Math.abs(realWbnb / theoWbnb - 1) < 0.05) {
  console.log('  WBNB совпадает с теорией.'
  )
} else if (theoWbnb === 0) {
  console.log('  По теории WBNB быть не должно, а он есть.')
} else {
  console.log(`  WBNB расходится в ${(realWbnb / theoWbnb).toFixed(2)} раз`)
}

console.log('')
console.log('=== ГЛАВНЫЙ ВОПРОС ===')
console.log('  Если фактические балансы СОВПАДАЮТ с теорией для этой L и этих')
console.log('  границ — значит пул в нормальном состоянии, просто диапазон')
console.log('  узкий (1.2%), и в нём мало USDT. Тогда «продать WBNB» можно,')
console.log('  но только на $0.07 — это не поломка, а математика узкой позиции.')
console.log('')
console.log('  Если НЕ совпадают — в пуле дефицит одного токена, и это уже')
console.log('  настоящая проблема, которую надо чинить добавлением ликвидности.')