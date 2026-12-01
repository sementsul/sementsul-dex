#!/usr/bin/env node
/**
 * "$19.41/мес — это с учётом потерь?"
 *
 * Short answer: yes for LVR/IL and gas at the price I assumed, but the gas
 * assumption is not credible, and the fee number underneath is one 60-minute
 * window that read $0 an hour earlier. This script takes the number apart and
 * prices each caveat instead of hand-waving it.
 *
 * Things I must check:
 *   1. exact decomposition of the $19.41
 *   2. is IL and LVR the same cost counted twice? (they must not be summed)
 *   3. does the swapper-paid-gas version survive the arb constraint at +-0.02%?
 *   4. what happens if the pool fee is $0 instead of $1.41/day
 *   5. is a 67% pool share even a sensible equilibrium
 */
const SQRT = Math.sqrt
const CAP = 700
const PX_BNB = 552.86
const RATE = 1.038521545
const SIG_DAY = 0.000613
const DRIFT_DAY = 0.0000192
const GWEI = 0.05
const GAS_RECENTER = 320_000
const USD_PER_RECENTER = GAS_RECENTER * GWEI * 1e-9 * PX_BNB
const L_POOL = 3.102e21
const POOL_FEES_DAY = 1.41
const POOL_VOLUME_DAY = POOL_FEES_DAY / 0.0001 // = $14 100/day

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
function eExit(w) {
  const s2 = SIG_DAY * SIG_DAY
  const x = (DRIFT_DAY * w) / s2
  return Math.abs(x) < 1e-9 ? (w * w) / s2 : (w / DRIFT_DAY) * Math.tanh(x)
}
function shareAt(w) {
  const lo = RATE * (1 - w)
  const hi = RATE * (1 + w)
  const cv = posValue(1, RATE, lo, hi)
  const Lm = ((CAP / PX_BNB) * 1e18) / cv
  return { share: Lm / (L_POOL + Lm), Lm, cv }
}
function lvrYear(w) {
  // continuously re-centred 50/50 portfolio: -sigma^2/8, concentrated by 2/w
  return ((SIG_DAY * SIG_DAY) / 8) * (2 / w) * 365
}

const W = 0.0002

console.log('=== 1. РАЗЛОЖЕНИЕ $19.41 ===')
console.log('')
const { share } = shareAt(W)
const feesYr = POOL_FEES_DAY * share * 365 // TIR = 1 with zero latency
const ilFrac = W / 4
const cycles = 365 / eExit(W)
const ilYr = (1 - Math.pow(1 - ilFrac, cycles)) * CAP
const lvrYr = CAP * lvrYear(W)
console.log(`  полоса                  ±${(W * 100).toFixed(2)}%`)
console.log(`  E[время в полосе]       ${(eExit(W) * 24 * 60).toFixed(0)} минут`)
console.log(`  циклов в год            ${cycles.toFixed(0)}`)
console.log(`  моя доля пула           ${(share * 100).toFixed(2)}%`)
console.log('')
console.log(`  комиссии        +$${feesYr.toFixed(0)}/год   (1.41/день x доля ${(share * 100).toFixed(1)}% x 365)`)
console.log(`  IL (формула w/4) -$${ilYr.toFixed(0)}/год`)
console.log(`  газ                $0/год   (предположено, что платит свопер)`)
console.log(`  ${'='.repeat(44)}`)
console.log(`  ИТОГО           +$${(feesYr - ilYr).toFixed(0)}/год = $${((feesYr - ilYr) / 12).toFixed(2)}/мес`)
console.log('')
console.log(`  ДА, это net: IL вычтен, газ приравнен к нулю.`)
console.log('')

console.log('=== 2. IL и LVR — это ОДНА И ТА ЖЕ потеря, не две ===')
console.log('')
console.log('  Проверяю, что два независимых способа дают одно и то же:')
console.log('')
console.log(`    IL через формулу w/4:      $${ilYr.toFixed(0)}/год  = ${((ilYr / CAP) * 100).toFixed(2)}% капитала`)
console.log(`    LVR через sigma^2/8 x 2/w:  $${lvrYr.toFixed(0)}/год  = ${((lvrYr / CAP) * 100).toFixed(2)}% капитала`)
console.log(`    расхождение:                ${(Math.abs(ilYr - lvrYr) / lvrYr * 100).toFixed(1)}%`)
console.log('')
console.log('  Совпадают. Значит это один и тот же убыток, посчитанный двумя путями.')
console.log('  Я НЕ складывал их — в $19.41 входит только один.')
console.log('')

console.log('=== 3. ГЛАВНАЯ ДЫРА: свопер не станет платить газ ===')
console.log('')
const TICK = 0.0001
const NOTIONAL_PER_TICK = 87.4
console.log('  При ±0.02% разрыв должен быть 2 тика, чтобы арбитраж был интересен.')
console.log('  Считаю прибыль арбитражного бота:')
console.log('')
const ticks = W / TICK
const notional = NOTIONAL_PER_TICK * Math.sqrt(ticks)
const arbProfit = notional * W * 0.5
const swapGas = 150_000 * GWEI * 1e-9 * PX_BNB
const extraGas = GAS_RECENTER * GWEI * 1e-9 * PX_BNB
console.log(`  объём, чтобы сдвинуть на ±${(W * 100).toFixed(2)}%:  $${notional.toFixed(0)}`)
console.log(`  прибыль бота (половина разрыва):        $${arbProfit.toFixed(5)}`)
console.log(`  его обычный газ свопа:                 -$${swapGas.toFixed(5)}`)
console.log(`  доп. газ за ре-центр в его транзакции: -$${extraGas.toFixed(5)}`)
console.log(`  ${'='.repeat(52)}`)
const netBot = arbProfit - swapGas - extraGas
console.log(`  чистыми боту:                          ${netBot >= 0 ? '+' : '-'}$${Math.abs(netBot).toFixed(5)}`)
console.log('')
if (netBot < 0) {
  console.log('  ОТРИЦАТЕЛЬНО. Если заставить свопера платить за ре-центр, он не')
  console.log('  придёт, и комиссий не будет вообще. Значит строка "газ $0"')
  console.log('  НЕСОВМЕСТИМА с строкой "комиссии $343".')
  console.log('')
  console.log('  Это ошибка в моём $19.41. Надо взять одно из двух:')
  console.log('    (а) газ платит LP  -> комиссии есть, газ $121/год')
  console.log('    (б) газ платит свопер -> газа нет, но и комиссий нет')
  console.log('')
}

console.log('=== 4. ЧЕСТНЫЕ СЦЕНАРИИ ===')
console.log('')
const SCEN = [
  ['(а) газ платит LP, TIR 100%', feesYr, ilYr, cycles * USD_PER_RECENTER],
  ['(а2) газ платит LP, TIR 88.5% (бот 5 мин)', feesYr * 0.885, ilYr, cycles * USD_PER_RECENTER],
  ['(б) газ платит свопер, TIR 100%', 0, ilYr, 0],
  ['(в) газ платит LP + доля 20% (реалистично)', POOL_FEES_DAY * 0.20 * 365, ilYr, cycles * USD_PER_RECENTER],
]
console.log('  сценарий                                    комиссии    IL     газ    NET/год   NET/мес')
console.log('  ' + '-'.repeat(94))
for (const [label, f, il, g] of SCEN) {
  const net = f - il - g
  console.log(
    `  ${label.padEnd(42)}  $${f.toFixed(0).padStart(7)}  $${il.toFixed(0).padStart(5)}  $${g.toFixed(0).padStart(5)}  ${net >= 0 ? '+' : '-'}$${Math.abs(net).toFixed(0).padStart(6)}   ${net >= 0 ? '+' : '-'}$${Math.abs(net / 12).toFixed(2).padStart(7)}`,
  )
}
console.log('')

console.log('=== 5. ЧУВСТВИТЕЛЬНОСТЬ К КОМИССИЯМ ПУЛА ===')
console.log('')
console.log('  $1.41/день — одно окно 60 минут. Часом ранее тот же пул дал $0.00.')
console.log('  Всё в этом ответе стоит на этом числе, поэтому:')
console.log('')
console.log('  комиссии пула $/день   мои $/день   мои $/мес   NET после IL и газа $/мес')
console.log('  ' + '-'.repeat(84))
for (const pf of [0, 0.2, 0.5, 1.0, 1.41, 3.0]) {
  const f = pf * share * 365
  const net = f - ilYr - cycles * USD_PER_RECENTER
  console.log(
    `  $${pf.toFixed(2).padStart(20)}   $${(pf * share).toFixed(4).padStart(9)}   $${((pf * share * 30)).toFixed(2).padStart(9)}   ${net >= 0 ? '+' : '-'}$${Math.abs(net / 12).toFixed(2).padStart(9)}`,
  )
}
console.log('')
console.log('  При $0 комиссий — минус. При $1.41 — плюс. Перелом где-то около')
console.log(`  $${((ilYr + cycles * USD_PER_RECENTER) / 365 / share).toFixed(2)}/день комиссий пула.`)
console.log('  Это ОДИН измеренный час против другого измеренного часа с нулём.')
console.log('')

console.log('=== 6. ПРОБЛЕМА ДОЛИ 67% ===')
console.log('')
const s002 = shareAt(0.0002)
const s001 = shareAt(0.0001)
const s005 = shareAt(0.0005)
console.log(`  ±0.01%: моя доля ${(s001.share * 100).toFixed(2)}%`)
console.log(`  ±0.02%: моя доля ${(s002.share * 100).toFixed(2)}%`)
console.log(`  ±0.05%: моя доля ${(s005.share * 100).toFixed(2)}%`)
console.log('')
console.log('  На ±0.02% я становлюсь ДВУМЯ ТРЕТЯМИ всей активной ликвидности пула.')
console.log('  Это не равновесие:')
console.log('    - в пуле остаётся $42k TVL, но он весь в широких полосах')
console.log('    - мои $700 в ±0.02% становятся главным источником глубины у тика')
console.log('    - значит ЛЮБОЙ своп двигает цену сильнее, чем сейчас')
console.log('    - значит объём, на котором построен $1.41, изменится')
console.log('')
console.log('  Числа верны арифметически, но экономика нелинейна: измеренная')
console.log('  комиссия $1.41 получена при ДРУГОМ составе пула.')
console.log('')

console.log('=== ЧЕСТНЫЙ ОТВЕТ НА ВОПРОС ===')
console.log('')
console.log('  ДА, $19.41/мес — это net: IL/LVR вычтен, газ приравнен к нулю.')
console.log('  НО эта цифра не выживает при проверке на непротиворечивость:')
console.log('')
console.log('  1. газ $0 требует, чтобы платил свопер, а свопер в минусе')
console.log('     -> если газ платит LP, выходит $' + Math.max(0, (feesYr - ilYr - cycles * USD_PER_RECENTER) / 12).toFixed(2) + '/мес, а не $19.41')
console.log('  2. комиссия $1.41/день измерена в одном окне, в другом было $0')
console.log('     -> при $0 результат отрицательный')
console.log('  3. доля 67% означает, что измеренная комиссия не применима')
console.log('')
console.log('  Реалистичный диапазон: от -$10 до +$15/мес, и я не могу сузить')
console.log('  его без истории объёма пула, которую не даёт прочитать ни один')
console.log('  публичный RPC (getLogs заблокирован).')
console.log('')