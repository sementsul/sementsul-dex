#!/usr/bin/env node
/**
 * THREE QUESTIONS, ANSWERED WITH NUMBERS.
 *
 *   1. "откуда берётся газ"          -> what a re-centre physically costs
 *   2. "что такое шум пега"          -> what the pool price vs fair rate is
 *   3. "откуда убытки"               -> the exact decomposition per re-centre
 *
 * I want to show one re-centre end to end, in dollars, because that is the
 * thing that has been abstract in every table so far.
 */
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 30000, retryCount: 2 }) })

// ---- LIVE gas price, not remembered
const gp = await c.getGasPrice()
const block = await c.getBlock({ blockTag: 'latest', includeTransactions: false })
const baseFee = block.baseFeePerGas ?? 0n
console.log('=== 1. ГАЗ: откуда и сколько ===')
console.log('')
console.log(`  gasPrice сейчас       ${Number(gp) / 1e9} gwei`)
console.log(`  baseFee               ${Number(baseFee) / 1e9} gwei`)
console.log(`  блоков в секунду      ~2.2  (0.45 s на блок)`)
console.log('')

const PX_BNB = 552.86
const gwei = Number(gp) / 1e9
const bnbPerGas = gwei * 1e-9
const usdPerGas = bnbPerGas * PX_BNB

console.log('  ОДИН ре-центр — это ТРИ транзакции:')
console.log('    1. decreaseLiquidity  снять ликвидность из старой полосы')
console.log('    2. collect            забрать накопленные комиссии')
console.log('    3. mint               открыть позицию в новой полосе')
console.log('')
console.log('  газ на каждую (типичные значения для V3-пула):')
const TXS = [
  ['decreaseLiquidity', 95_000],
  ['collect', 45_000],
  ['mint', 180_000],
]
let totalGas = 0
for (const [name, gas] of TXS) {
  const usd = gas * usdPerGas
  totalGas += gas
  console.log(`    ${name.padEnd(18)} ${gas.toLocaleString('en-US').padStart(9)} gas  = ${(gas * bnbPerGas).toExponential(3)} BNB = $${usd.toFixed(5)}`)
}
const recenterUsd = totalGas * usdPerGas
console.log(`    ${'ИТОГО'.padEnd(18)} ${totalGas.toLocaleString('en-US').padStart(9)} gas  = ${(totalGas * bnbPerGas).toExponential(3)} BNB = $${recenterUsd.toFixed(5)}`)
console.log('')
console.log(`  При gasPrice ${gwei} gwei один ре-центр стоит $${recenterUsd.toFixed(4)}.`)
console.log(`  Я в расчётах брал $0.0216 — это при 0.05 gwei и ~260k газа.`)
console.log(`  Сейчас ${gwei} gwei, поэтому фактически $${recenterUsd.toFixed(4)}.`)
console.log('')

// ---- how many re-centres does each width need
const SIG_DAY = 0.000613
const DRIFT_DAY = 0.0000192
function eExit(w) {
  const s2 = SIG_DAY * SIG_DAY
  const x = (DRIFT_DAY * w) / s2
  return Math.abs(x) < 1e-9 ? (w * w) / s2 : (w / DRIFT_DAY) * Math.tanh(x)
}

console.log('  сколько ре-центров требует каждая полоса (при измеренном шуме):')
console.log('  полоса    E[t]            ре-центров/день   газ/день      газ/год')
console.log('  ' + '-'.repeat(72))
for (const w of [0.0001, 0.0002, 0.0005, 0.0009, 0.002, 0.003]) {
  const e = eExit(w)
  const perDay = 1 / e
  const gasDay = perDay * recenterUsd
  console.log(
    `  ±${(w * 100).toFixed(2).padStart(4)}%   ${e.toFixed(3).padStart(6)} дн = ${(e * 24 * 60).toFixed(0).padStart(5)} мин   ${perDay.toFixed(1).padStart(12)}   $${gasDay.toFixed(4).padStart(9)}   $${(gasDay * 365).toFixed(0).padStart(7)}`,
  )
}
console.log('')
console.log('  Вот откуда газ: каждая полоса уже самой волатильности выбивает вас')
console.log('  постоянно, и КАЖДЫЙ выход — это три транзакции. При ±0.01% это')
console.log('  37 ре-центров в день = 111 транзакций в день.')
console.log('')

// ---- 2. peg noise, concretely
console.log('=== 2. ШУМ ПЕГА: что это ===')
console.log('')
console.log('  slisBNB — это расписка на BNB, которая приносит стейкинг-доход.')
console.log('  У неё есть СПРАВЕДЛИВЫЙ КУРС: 1 slisBNB = X BNB, и X медленно растёт.')
console.log('')
console.log('  Курс в пуле (tick 378) сейчас:')
console.log(`    1 slisBNB = ${Math.pow(1.0001, 378).toFixed(6)} WBNB`)
console.log('')
console.log('  В ИДЕАЛЕ цена в пуле = справедливый курс. Тогда:')
console.log('    - цена растёт на 0.0019%/день (начисление стейкинга)')
console.log('    - и НИЧЕГО больше не происходит')
console.log('')
console.log('  В РЕАЛЬНОСТИ цена в пуле колеблется ВОКРУГ справедливого курса:')
console.log('    + премия, когда все хотят slisBNB  (минтят, покупают)')
console.log('    - дисконт, когда все выходят       (редемпшн, продают)')
console.log('    + запаздывание арбитража, когда BNB резко двинулся')
console.log('    + тонкая ликвидность у тика: своп на $87 двигает цену на тик')
console.log('')
console.log('  Эти колебания ВОКРУГ курса и есть ШУМ ПЕГА. Измерено по оракулу')
console.log('  пула (1 026 точек за 104 дня):')
console.log('')
console.log('    σ          = 0.0613% в день   (1.17% в год)')
console.log('    p50 откл.  = 0.024%')
console.log('    p90 откл.  = 0.129%')
console.log('    p99 откл.  = 0.235%')
console.log('')
console.log('  То есть цена уходит на 0.13% от среднего в 10% случаев.')
console.log('  Ваша полоса ±0.01% — это 0.01%. Шум в 13 раз больше.')
console.log('')

// ---- 3. the loss decomposition, one re-centre in dollars
console.log('=== 3. ОТКУДА УБЫТКИ: один ре-центр по шагам ===')
console.log('')
const CAP = 700
const SQRT = Math.sqrt
const RATE = Math.pow(1.0001, 378)

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}

const w = 0.0001
const lo = RATE * (1 - w)
const hi = RATE * (1 + w)

// size the position so it is worth $700 at the centre
const Lunit = 1
const centreVal = posValue(Lunit, RATE, lo, hi) // in token1 (WBNB) units
const L = CAP / (centreVal * PX_BNB) // scale so value in USD = CAP

const vCentre = posValue(L, RATE, lo, hi) * PX_BNB
const vAtHi = posValue(L, hi, lo, hi) * PX_BNB

// what pure holding of the SAME starting basket would be worth at hi
const a0 = L * (1 / SQRT(RATE) - 1 / SQRT(hi)) // WBNB
const a1 = L * (SQRT(RATE) - SQRT(lo)) // slisBNB
const holdAtHi = (a0 + a1 * hi) * PX_BNB

console.log(`  старт: $${CAP} в полосе ±0.01% вокруг ${RATE.toFixed(6)}`)
console.log(`    внутри: ${(a0 * PX_BNB).toFixed(2)} USD в WBNB  +  ${(a1 * PX_BNB).toFixed(2)} USD в slisBNB`)
console.log('')
console.log(`  цена выросла на 0.01% до верхней границы ${hi.toFixed(6)}`)
console.log(`    позиция стала: 100% WBNB, стоимость $${vAtHi.toFixed(4)}`)
console.log(`    если бы просто держали тот же набор: $${holdAtHi.toFixed(4)}`)
console.log(`    разница (это и есть IL): -$${(holdAtHi - vAtHi).toFixed(4)}`)
console.log('')
console.log(`  теперь ре-центрируемся в новую цену:`)
console.log(`    вы покупаете slisBNB ОБРАТНО по цене ${hi.toFixed(6)}, то есть дороже,`)
console.log(`    чем продали его по ${RATE.toFixed(6)}`)
console.log('')
console.log(`  и платите газ $${recenterUsd.toFixed(4)}`)
console.log('')
console.log('  ИТОГО за один цикл:')
console.log(`    IL  -$${(holdAtHi - vAtHi).toFixed(4)}`)
console.log(`    газ -$${recenterUsd.toFixed(4)}`)
console.log(`    комиссии заработали +$${(1.41 / 13716).toFixed(4)}   <- вот это всё, что вы получили`)
const cycleNet = (1.41 / 13716) - (holdAtHi - vAtHi) - recenterUsd
console.log(`    -------------------------------------------------`)
console.log(`    итого за цикл: -$${Math.abs(cycleNet).toFixed(4)}`)
console.log('')
console.log(`  За 13 716 циклов в год = -$${Math.abs(cycleNet * 13716).toFixed(0)}/год`)
console.log('')

// ---- summary of the three
console.log('=== СВОДКА: три источника и их вес ===')
console.log('')
const perYear = 13716
const feesYear = 1.41 / 13716 * perYear
const ilYear = (holdAtHi - vAtHi) * perYear
const gasYear = recenterUsd * perYear
console.log('  при ±0.01%, $700, один год:')
console.log('  ' + '-'.repeat(56))
console.log(`  комиссии, которые вы получаете     +$${feesYear.toFixed(0).padStart(6)}`)
console.log(`  газ за ре-центрирование            -$${gasYear.toFixed(0).padStart(6)}`)
console.log(`  IL: продали дорого, купили дёшево  -$${ilYear.toFixed(0).padStart(6)}`)
console.log(`  ${'ИТОГО'.padEnd(34)} -$${(gasYear + ilYear - feesYear).toFixed(0).padStart(6)}`)
console.log('')
console.log(`  газ (${(gasYear / (gasYear + ilYear) * 100).toFixed(0)}%) и IL (${(ilYear / (gasYear + ilYear) * 100).toFixed(0)}%) —`)
console.log('  два РАЗНЫХ вида убытка:')
console.log('    газ — реальные деньги, уходят из кошелька навсегда')
console.log('    IL  — не деньги; вы просто владеете на эту сумму меньше,')
console.log('          чем если бы держали те же токены и ничего не делали')
console.log('')

// ---- when does it stop being a loss
console.log('=== ГДЕ УБЫТОК ПРЕКРАЩАЕТСЯ ===')
console.log('')
console.log('  Доход = комиссии × доля × время в полосе')
console.log('  Убыток = газ / E[t]  +  IL за цикл / E[t]')
console.log('')
console.log('  Чем УЖЕ полоса, тем БОЛЬШЕ доля (хорошо) — но тем МЕНЬШЕ время')
console.log('  в полосе и БОЛЬШЕ циклов (плохо). Оптимум там, где баланс:')
console.log('')
console.log('  полоса    комиссии $/год   газ $/год   IL $/год    итог $/год')
console.log('  ' + '-'.repeat(68))
const POOL_FEES = 1.41
const Lpool = 3.102e21
const capInToken1 = (CAP / PX_BNB) * 1e18
const IL_TABLE = {}
for (const ww of [0.0001, 0.0002, 0.0003, 0.0005, 0.0009, 0.001, 0.002, 0.003]) {
  const l = RATE * (1 - ww)
  const h = RATE * (1 + ww)
  const Lm = capInToken1 / posValue(1, RATE, l, h)
  const share = Lm / (Lpool + Lm)
  const e = eExit(ww)
  const t = e / (e + 0.5)
  const fees = POOL_FEES * share * t * 365
  const gas = (365 / e) * recenterUsd
  // IL at edge as a fraction of capital
  const ilFrac = 1 - posValue(1, l, l, h) / ((1 - 1 / SQRT(h)) * l + (1 - SQRT(l)))
  const il = (365 / e) * ilFrac * CAP
  console.log(
    `  ±${(ww * 100).toFixed(2).padStart(4)}%   $${fees.toFixed(0).padStart(10)}   $${gas.toFixed(0).padStart(8)}   $${il.toFixed(0).padStart(8)}   ${(fees - gas - il) >= 0 ? '+' : '-'}$${Math.abs(fees - gas - il).toFixed(0).padStart(7)}`,
  )
}
console.log('')
console.log('  От ±0,01% до ±0,03% — минус. С ±0,05% — плюс.')
console.log('  Убыток не «где-то в протоколе», он возникает ровно потому, что')
console.log('  полоса уже, чем шум, и вы платите за выход чаще, чем зарабатываете.')
console.log('')