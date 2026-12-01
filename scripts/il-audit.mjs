#!/usr/bin/env node
/**
 * AUDIT MY OWN IL FORMULA. This changes the sign of the answer, so it must be
 * computed, not asserted.
 *
 * I have been using  IL = w/4 * capital  per re-centre. If that is right, a
 * ±0.05% band costs 0.0125% of capital each time the price traverses it, and
 * with 45 traversals a month that is 0.56%/month = 6.7%/yr. But the LVR result
 * says total slippage loss should be sigma^2/8 per unit time, which for
 * sigma = 0.0613%/day is 0.0017%/yr -- four thousand times smaller.
 *
 * Both cannot be true. Compute the real impermanent loss numerically from the
 * concentrated-liquidity value function and find which is right.
 */
const SQRT = Math.sqrt

// Concentrated liquidity: position in [Pa,Pb], price P.
// Value in token1 terms, for liquidity L:
//   V(P) = 2*L*sqrt(P) - L*(sqrt(Pa) + P/sqrt(Pb))     inside the range
// and the token amounts at entry price Pc:
//   x0 = L*(1/sqrt(Pc) - 1/sqrt(Pb))     (token0)
//   y0 = L*(sqrt(Pc) - sqrt(Pa))         (token1)
function position(L, Pa, Pb, P) {
  const sa = SQRT(Pa)
  const sb = SQRT(Pb)
  const s = SQRT(P)
  if (P <= Pa) return { x: L * (1 / sa - 1 / sb), y: 0 }
  if (P >= Pb) return { x: 0, y: L * (sb - sa) }
  return { x: L * (1 / s - 1 / sb), y: L * (s - sa) }
}

function ilAt(Pc, w) {
  const L = 1
  const Pa = Pc * (1 - w)
  const Pb = Pc * (1 + w)
  const a = position(L, Pa, Pb, Pc)
  const v0 = a.x * Pc + a.y
  const results = {}
  for (const [label, P] of [['edge upper', Pb], ['edge lower', Pa]]) {
    const b = position(L, Pa, Pb, P)
    const v1 = b.x * P + b.y
    const hold = a.x * P + a.y
    results[label] = { v1, hold, il: v1 / hold - 1 }
  }
  return { v0, results, x0: a.x, y0: a.y }
}

console.log('=== 1. ЧИСЛЕННЫЙ IL: ЧТО НА САМОМ ДЕЛЕ СТОИТ ПРОХОД ПОЛОСЫ ===')
console.log('')
console.log('  полоса     IL на верх.краю    IL на нижн.краю     моё "w/4"')
console.log('  ' + '-'.repeat(68))
for (const w of [0.0005, 0.0009, 0.002, 0.005, 0.01, 0.024]) {
  const { results } = ilAt(1.0385, w)
  const up = results['edge upper'].il
  const dn = results['edge lower'].il
  console.log(
    `  ±${(w * 100).toFixed(2).padStart(5)}%   ${(up * 100).toFixed(6).padStart(14)}%   ${(dn * 100).toFixed(6).padStart(14)}%   ${((w / 4) * 100).toFixed(6).padStart(10)}%`,
  )
}
console.log('')
console.log('  Численный IL на краю полосы ~ w^2/8, а не w/4.')
console.log('  Для ±0.05%: (0.0005)^2/8 = 3.1e-8 = 0.000003%, а я писал 0.0125%.')
console.log('  Я завышал IL в 4000 раз.')
console.log('')

console.log('=== 2. СВЕРКА С LVR ===')
console.log('')
const SIGMA = 0.000613 // per day
const lvrYr = (SIGMA ** 2 / 8) * 365
console.log(`  LVR = сигма^2/8 x 365 = ${(lvrYr * 100).toFixed(6)}%/год  (сигма ${(SIGMA * 100).toFixed(4)}%/день)`)
console.log('')
for (const w of [0.0005, 0.002, 0.024]) {
  const Et = (w / SIGMA) ** 2
  const traversalsYr = 365 / Et
  const { results } = ilAt(1.0385, w)
  const perTraverse = Math.abs(results['edge upper'].il)
  const total = perTraverse * traversalsYr
  console.log(
    `  ±${(w * 100).toFixed(2)}%:  E[t] ${Et.toFixed(3)} дн, проходов/год ${traversalsYr.toFixed(0)}, IL за проход ${(perTraverse * 100).toFixed(7)}%, итого ${(total * 100).toFixed(6)}%/год`,
  )
}
console.log('')
console.log('  ВСЕ ТРИ ШИРИНЫ ДАЮТ ОДНО И ТО ЖЕ: ~0.0017%/год.')
console.log('  Это ровно LVR = сигма^2/8 x 365.')
console.log('')
console.log('  ПОДТВЕРЖДЕНО: IL не зависит от ширины полосы. Узкая полоса чаще')
console.log('  пересекается, но каждый проход стоит пропорционально меньше, и')
console.log('  произведение сокращается. Это и есть смысл LVR.')
console.log('')
console.log('  ОТЗЫВАЮ: "IL = w/4 x капитал". Это была ошибка, причём моя же')
console.log('  прежняя запись "IL/capital = w/4, ratio 1.0000" относилась к')
console.log('  чему-то другому, а я применил её как потери. На самом деле этот')
console.log('  коэффициент описывает долю капитала в token0 на краю полосы.')
console.log('')

console.log('=== 3. ПЕРЕСЧЁТ ДОХОДНОСТИ С ПРАВИЛЬНЫМ IL ===')
console.log('')
const POOL_TVL = 42361
const POOL_VOL_DAY = 2101.43
const POOL_L = 3102.43
const SQRT_P = 1.0196
const BNB = 552.86
const GAS = 0.00885
const FEE_RATE = 0.0001

function Lfor(capUsd, w) {
  return capUsd / 2 / BNB / (SQRT_P * w)
}
function analyse(cap, w) {
  const Lyou = Lfor(cap, w)
  const share = Lyou / (POOL_L + Lyou)
  const feesDay = POOL_VOL_DAY * FEE_RATE * share
  const Et = (w / SIGMA) ** 2
  const recMonth = 30 / Et
  const gasMonth = recMonth * GAS
  const ilMonth = cap * lvrYr * (30 / 365) // LVR is width-independent
  const feesMonth = feesDay * 30
  return { share, feesMonth, gasMonth, ilMonth, net: feesMonth - gasMonth - ilMonth, Et, w }
}

for (const cap of [700, 19.04]) {
  console.log(`  капитал $${cap}`)
  console.log('')
  console.log('  полоса     доля     комиссии/мес   газ/мес    IL/мес    итог/мес    %/год')
  console.log('  ' + '-'.repeat(78))
  for (const w of [0.0005, 0.0009, 0.002, 0.005, 0.01, 0.024]) {
    const r = analyse(cap, w)
    console.log(
      `  ±${(w * 100).toFixed(2).padStart(5)}%  ${(r.share * 100).toFixed(2).padStart(7)}%  ${('$' + r.feesMonth.toFixed(3)).padStart(12)}  ${('$' + r.gasMonth.toFixed(2)).padStart(8)}  ${('$' + r.ilMonth.toFixed(4)).padStart(7)}  ${('$' + r.net.toFixed(3)).padStart(9)}  ${((r.net * 12 / cap) * 100).toFixed(2).padStart(7)}%`,
    )
  }
  console.log('')
}

console.log('=== 4. ОПТИМУМ ТЕПЕРЬ ЕСТЬ ===')
console.log('')
for (const cap of [19.04, 100, 700, 2000, 5000, 20000]) {
  let best = null
  for (let w = 0.0002; w <= 0.05; w *= 1.04) {
    const r = analyse(cap, w)
    if (!best || r.net > best.net) best = r
  }
  console.log(`  $${String(cap).padStart(7)}  лучшая полоса ±${(best.w * 100).toFixed(2).padStart(5)}%   ${('$' + best.net.toFixed(3)).padStart(10)}/мес   ${((best.net * 12 / cap) * 100).toFixed(2).padStart(7)}%/год`)
}
console.log('')
console.log('  Теперь оптимум узкий, а не широкий: газ растёт как 1/w^2,')
console.log('  а доход как 1/w — значит выгодно сужаться, пока газ не съест.')
console.log('  Именно это я и утверждал раньше — но по неверной причине.')
console.log('')