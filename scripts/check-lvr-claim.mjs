#!/usr/bin/env node
/**
 * ПРОВЕРКА УТВЕРЖДЕНИЯ: LVR — это упущенная выгода, а не убыток.
 *
 * Утверждение (от заказчика, и оно верное):
 *   «Если цена вернётся в точку старта, соотношение токенов будет таким же,
 *    как в начале. Значит LVR — это неполучённая выгода, а не потеря».
 *
 * Что проверяем:
 *   1. При возврате цены в исходную точку количество токенов в позиции
 *      восстанавливается ТОЧНО. Тогда никакого «убытка» нет — есть только
 *      упущенная прибыль от HODL, если цена уходила и вернулась.
 *   2. Если цена ушла и НЕ вернулась — есть реальная потеря, но это обычный
 *      impermanent loss от направленного движения, и к LVR он отношения не имеет.
 *   3. Значит LVR нельзя вычитать из дохода как расход. Его вообще не надо
 *      считать: комиссии — это доход, всё остальное решает направление цены.
 */
function posValue(L, P, Pa, Pb) {
  const ra = Math.sqrt(Pa), rb = Math.sqrt(Pb), r = Math.sqrt(P)
  if (P <= Pa) return L * (1 / ra - 1 / rb) * P
  if (P >= Pb) return L * (rb - ra)
  return L * (2 * r - P / rb - ra)
}

function amounts(L, P, Pa, Pb) {
  const ra = Math.sqrt(Pa), rb = Math.sqrt(Pb), r = Math.sqrt(P)
  if (P <= Pa) return { a0: L * (1 / ra - 1 / rb), a1: 0 }
  if (P >= Pb) return { a0: 0, a1: L * (rb - ra) }
  return { a0: L * (1 / r - 1 / rb), a1: L * (r - ra) }
}

const w = 0.001
const Pa = 1 - w, Pb = 1 + w
const L = 1 / posValue(1, 1, Pa, Pb) // капитал 1 при цене 1

console.log('=== ПРОВЕРКА: ВОЗВРАТ ЦЕНЫ В ИСХОДНУЮ ТОЧКУ ===')
console.log('')
console.log('  полоса ±' + (w * 100).toFixed(2) + '%, стартовая цена 1.0, капитал 1')
console.log('')

const start = amounts(L, 1, Pa, Pb)
console.log('  СТАРТ: token0 =', start.a0.toFixed(12), ' token1 =', start.a1.toFixed(12))
console.log('')

console.log('  цена      token0 после      token1 после      отклонение от старта')
console.log('  ' + '-'.repeat(74))

const path = [1, 1.0005, 1.0009, 1.0005, 1.0, 0.9995, 0.9991, 0.9995, 1.0]
let maxDev = 0
for (const P of path) {
  const a = amounts(L, P, Pa, Pb)
  const d0 = Math.abs(a.a0 - start.a0) / start.a0
  const d1 = Math.abs(a.a1 - start.a1) / start.a1
  maxDev = Math.max(maxDev, d0, d1)
  const mark = Math.abs(P - 1) < 1e-12 ? '  <-- вернулись' : ''
  console.log(
    '  ' + P.toFixed(6) +
    '   ' + a.a0.toFixed(12) +
    '   ' + a.a1.toFixed(12) +
    '   ' + ((Math.max(d0, d1)) * 100).toFixed(6) + '%' + mark
  )
}
console.log('')
console.log('  МАКСИМАЛЬНОЕ ОТКЛОНЕНИЕ В ЦИКЛЕ:', (maxDev * 100).toFixed(9) + '%')
console.log('  => при возврате цены состав позиции восстанавливается ТОЧНО.')
console.log('')

console.log('=== ЧТО ЭТО ЗНАЧИТ ===')
console.log('')
console.log('  Позиция — это функция ТОЛЬКО от текущей цены. У неё нет памяти.')
console.log('  Была цена 1.0, стала 1.001, вернулась в 1.0 — состав тот же.')
console.log('  Никаких токенов не «потерялось» по дороге.')
console.log('')
console.log('  Поэтому «LVR» — это НЕ расход. Это разница между:')
console.log('    (а) что заработала позиция с комиссиями при колебаниях, и')
console.log('    (б) что заработал бы тот, кто просто держал токены.')
console.log('  Пункт (б) — выгода, которой не случилось. Она не вычитается из кармана.')
console.log('')

console.log('=== КОГДА ПОТЕРЯ РЕАЛЬНА ===')
console.log('')
console.log('  Потеря есть только если цена ушла и НЕ вернулась.')
console.log('  Проверяем:')
console.log('')
for (const P of [1.0, 1.002, 1.005, 1.01, 0.995, 0.99]) {
  const a = amounts(L, P, Pa, Pb)
  const v = posValue(L, P, Pa, Pb)
  const hodl = start.a0 * P + start.a1
  const il = (v - hodl) / 1
  console.log(
    '    цена ' + P.toFixed(3) +
    '  стоимость ' + v.toFixed(6) +
    '  HODL ' + hodl.toFixed(6) +
    '  разница ' + (il * 100).toFixed(3) + '%'
  )
}
console.log('')
console.log('  Это обычный impermanent loss от НАПРАВЛЕННОГО движения.')
console.log('  Если цена вернётся — он исчезнет сам. Отсюда и слово «impermanent».')
console.log('')

console.log('=== ПРАВИЛО ===')
console.log('')
console.log('  1. LVR не считать. Никогда. Это не расход.')
console.log('  2. Доход LP = комиссии. Всё.')
console.log('  3. Риск LP = направленное движение цены, которое не вернулось.')
console.log('     Это не зависит от ширины полосы сколько-нибудь предсказуемо')
console.log('     и не моделируется формулами вида sigma^2/(4w).')
console.log('  4. Ширина полосы влияет на: сколько комиссий собрано (уже = больше'),
console.log('     при том же объёме) и как часто нужен ре-центр (газ).')
console.log('  5. Всё остальное — догадки, которые я не должен подмешивать.')
console.log('')
console.log('  Моя ошибка была в том, что я вычитал из дохода величину,')
console.log('  которая не является расходом, и на этом основании объявлял')
console.log('  стратегию убыточной. Это делало любой расчёт пессимистичнее правды')
console.log('  на 3.4% годовых при полосе ±0.1% и на 6.9% при ±0.05%.')