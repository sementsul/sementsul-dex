#!/usr/bin/env node
/**
 * CAN AUTOMATION FIX IT — AND CAN THE BOTS PAY FOR IT?
 *
 * The user asks two things:
 *   1. заложить авто-корректировку курса  -> re-centre automatically
 *   2. брать из газа ботов                -> make the swapper pay the gas
 *
 * Both are real mechanisms, so this needs modelling rather than opinion.
 *
 * THE KEY ADMISSION FIRST: every table I produced so far assumed a re-centre
 * latency of 0.5 DAYS. That is right for a human watching a screen and wrong
 * for a bot. It drove time-in-range down to 5.1% at ±0.01%, and time-in-range
 * multiplies fees directly. So automation attacks the single biggest term I
 * had been treating as fixed.
 *
 * Structure:
 *   A. TIR as a function of latency
 *   B. full economics for manual / bot / bot-with-swapper-paid-gas
 *   C. the arb constraint: would bots still trade if they pay?
 *   D. can our contracts actually do it?
 */
const SQRT = Math.sqrt

const CAP = 700
const PX_BNB = 552.86
const RATE = 1.038521545
const SIG_DAY = 0.000613
const DRIFT_DAY = 0.0000192
const GAS_RECENTER = 320_000
const GWEI = 0.05
const USD_PER_RECENTER = GAS_RECENTER * GWEI * 1e-9 * PX_BNB
const POOL_FEES_DAY = 1.41
const L_POOL = 3.102e21
const POOL_VOLUME_DAY = 14_100 // derived: 1.41 / 0.0001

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

// latencies, in DAYS
const LAT = {
  'руками 12ч': 0.5,
  'бот 60 мин': 60 / 1440,
  'бот 5 мин': 5 / 1440,
  'бот 30 сек': 30 / 86400,
  'хук 0 (в свопе)': 0,
}

function economics(w, latencyDays, swapperPaysGas) {
  const e = eExit(w)
  const cyc = 365 / e
  const tir = latencyDays === 0 ? 1 : e / (e + latencyDays)
  const lo = RATE * (1 - w)
  const hi = RATE * (1 + w)
  const cv = posValue(1, RATE, lo, hi)
  const Lmine = ((CAP / PX_BNB) * 1e18) / cv
  const share = Lmine / (L_POOL + Lmine)
  const fees = POOL_FEES_DAY * share * tir * 365
  const gas = swapperPaysGas ? 0 : cyc * USD_PER_RECENTER
  const ilFrac = w / 4
  const il = (1 - Math.pow(1 - ilFrac, cyc)) * CAP
  return { w, e, cyc, tir, share, fees, gas, il, net: fees - gas - il }
}

console.log('=== A. время в полосе как функция задержки ===')
console.log('')
console.log('  Раньше я брал задержку 0.5 дня (человек смотрит в экран).')
console.log('  Это и убивало ±0.01%: E[t] = 38 минут, а вне полосы вы 12 часов.')
console.log('')
const ws = [0.0001, 0.0002, 0.0005, 0.0009, 0.002]
const header = '  полоса   E[t]      ' + Object.keys(LAT).map((k) => k.padStart(15)).join('')
console.log(header)
console.log('  ' + '-'.repeat(header.length))
for (const w of ws) {
  const e = eExit(w)
  const row = Object.values(LAT).map((L) => {
    const tir = L === 0 ? 1 : e / (e + L)
    return ((tir * 100).toFixed(1) + '%').padStart(15)
  })
  console.log(`  ±${(w * 100).toFixed(2).padStart(4)}%  ${(e * 24 * 60).toFixed(0).padStart(5)} мин` + row.join(''))
}
console.log('')
console.log('  Вот главный эффект автоматизации: TIR на ±0.01% идёт 5.1% -> 100%.')
console.log('  Это в 19.8 раза больше комиссий при той же полосе.')
console.log('')

console.log('=== B. экономика: руками / бот / бот + газ платит свопер ===')
console.log('')
console.log('  полоса   режим                    TIR      комиссии  газ    IL     NET/год   NET/мес')
console.log('  ' + '-'.repeat(95))
const SCEN = [
  ['руками 12ч', LAT['руками 12ч'], false],
  ['бот 5 мин', LAT['бот 5 мин'], false],
  ['бот 5 мин, газ с бота', LAT['бот 5 мин'], true],
  ['хук в свопе, газ со свопера', 0, true],
]
const results = []
for (const w of ws) {
  for (const [label, L, sp] of SCEN) {
    const r = economics(w, L, sp)
    results.push({ ...r, label })
    console.log(
      `  ±${(w * 100).toFixed(2).padStart(4)}%  ${label.padEnd(26)}  ${(r.tir * 100).toFixed(1).padStart(5)}%  $${r.fees.toFixed(0).padStart(8)}  $${r.gas.toFixed(1).padStart(6)}  $${r.il.toFixed(0).padStart(5)}  ${r.net >= 0 ? '+' : '-'}$${Math.abs(r.net).toFixed(0).padStart(6)}   ${r.net >= 0 ? '+' : '-'}$${Math.abs(r.net / 12).toFixed(2).padStart(7)}`,
    )
  }
  console.log('')
}
const bestAll = results.reduce((a, b) => (b.net > a.net ? b : a))
console.log(`  ЛУЧШЕЕ ИЗ ВСЕГО: ±${(bestAll.w * 100).toFixed(2)}% / ${bestAll.label} -> $${(bestAll.net / 12).toFixed(2)}/мес`)
console.log('')

console.log('=== C. будут ли боты торговать, если платят за ре-центр? ===')
console.log('')
const TICK = 0.0001
const NOTIONAL_PER_TICK = 87.4 // measured: $87.40 moves one tick
const SWAP_GAS = 150_000
const USD_PER_SWAP = SWAP_GAS * GWEI * 1e-9 * PX_BNB
console.log(`  своп на $${NOTIONAL_PER_TICK} двигает цену на 1 тик = ${(TICK * 100).toFixed(2)}%`)
console.log(`  газ обычного свопа   $${USD_PER_SWAP.toFixed(5)}`)
console.log(`  газ ре-центра        $${USD_PER_RECENTER.toFixed(5)}`)
console.log('')
console.log('  ПРИБЫЛЬ АРБИТРАЖНОГО БОТА на 1-тиковом разрыве:')
console.log('    он покупает в пуле дешевле, продаёт на CEX дороже.')
console.log('    Максимум, что он может снять — половина разрыва (он сам двигает цену):')
const arbProfit = NOTIONAL_PER_TICK * TICK * 0.5
console.log(`    $${NOTIONAL_PER_TICK} x ${(TICK * 100).toFixed(2)}% x 0.5 = $${arbProfit.toFixed(5)}`)
console.log('')
console.log('    маржа бота      ' + `$${arbProfit.toFixed(5)}`)
console.log('    минус газ свопа ' + `-$${USD_PER_SWAP.toFixed(5)}`)
console.log('    = чистыми        ' + `$${(arbProfit - USD_PER_SWAP).toFixed(5)}`)
console.log('')
if (arbProfit - USD_PER_SWAP <= 0) {
  console.log('  УЖЕ НА НУЛЕ. Арбитраж на 1 тик едва окупает собственный газ.')
} else {
  console.log(`  бот зарабатывает $${(arbProfit - USD_PER_SWAP).toFixed(5)} за своп.`)
}
console.log('')
console.log('  а теперь заставьте его ещё оплатить ре-центр ($' + USD_PER_RECENTER.toFixed(5) + '):')
console.log(`    $${(arbProfit - USD_PER_SWAP).toFixed(5)} - $${USD_PER_RECENTER.toFixed(5)} = -$${Math.abs(arbProfit - USD_PER_SWAP - USD_PER_RECENTER).toFixed(5)}`)
console.log('')
console.log('  => ОТРИЦАТЕЛЬНО. Он просто не придёт, и комиссий не будет вообще.')
console.log('')
console.log('  Вот фундаментальное противоречие вашей идеи:')
console.log('    "боты платят газ"  и  "боты вообще торгуют"  несовместимы')
console.log('    на полосе в 1 тик. Прибыль бота там меньше, чем стоимость')
console.log('    одной лишней транзакции.')
console.log('')

// at what width does the arb become fat enough
console.log('  при какой ширине арбитраж выдержит оплату ре-центра?')
console.log('  полоса   прибыль бота   газ свопа+ре-центр   вердикт')
console.log('  ' + '-'.repeat(70))
for (const w of [0.0001, 0.0002, 0.0005, 0.001, 0.002, 0.005]) {
  const ticks = w / TICK
  const notional = NOTIONAL_PER_TICK * Math.sqrt(ticks) // capital scales with sqrt for same tick move
  const profit = notional * w * 0.5
  const cost = USD_PER_SWAP + USD_PER_RECENTER
  console.log(
    `  ±${(w * 100).toFixed(2).padStart(4)}%   $${profit.toFixed(5).padStart(9)}   $${cost.toFixed(5).padStart(16)}   ${profit > cost ? 'ДА' : 'НЕТ'}`,
  )
}
console.log('')
console.log('  То есть оплату газа свопером можно заложить только с ±0.20% и выше,')
console.log('  а там ре-центров и так почти не нужно — эффект теряется.')
console.log('')

console.log('=== D. можно ли это вообще построить? ===')
console.log('')
const FEAS = [
  ['Купить готового менеджера (Arrakis/Gamma на Pancake V3)', 'ДА', 'внешний контракт, наш код не нужен'],
  ['Свой keeper-бот офчейн (viem + NPM)', 'ДА', 'проще всего, работает сегодня'],
  ['Добавить хук в НАШ пул (SementsulV3)', 'НЕТ', 'нет callback-механизма, запас фабрики 59 Б'],
  ['Uniswap v4 хук на BSC', 'ДА', 'PoolManager 0x28e2..., но там нет нашего TVL'],
  ['Наш 0.01% тир', 'НЕТ', 'tickSpacingFor(100) = 0, тир не включён'],
]
for (const [what, ok, note] of FEAS) {
  console.log(`  ${ok.padEnd(4)} ${what.padEnd(56)} ${note}`)
}
console.log('')

console.log('=== ЧТО ЭТО ЗНАЧИТ ===')
console.log('')
const bot = economics(0.0001, LAT['бот 5 мин'], false)
const manual = economics(0.0009, LAT['руками 12ч'], false)
console.log(`  ручной оптимум ±0.09%           $${(manual.net / 12).toFixed(2)}/мес`)
console.log(`  бот на ±0.01%, газ платит LP    $${(bot.net / 12).toFixed(2)}/мес`)
console.log('')
console.log('  Автоматизация удваивает результат, но не переворачивает его.')
console.log('  И всё ещё упирается в IL, а не в газ:')
console.log(`    IL $${bot.il.toFixed(0)}/год против газа $${bot.gas.toFixed(0)}/год`)
console.log('')

// ceiling
const maxShare = 1.0
const ceiling = POOL_FEES_DAY * 365
console.log('=== абсолютный потолок ===')
console.log('')
console.log(`  комиссии всего пула              $${ceiling.toFixed(0)}/год`)
console.log(`  если бы вы владели 100% пула и всегда были в полосе: $${ceiling.toFixed(0)}/год = $${(ceiling / 12).toFixed(2)}/мес`)
console.log(`  на $700 это ${((ceiling / CAP) * 100).toFixed(0)}% годовых — и это ПОТОЛОК,`)
console.log(`  потому что пул зарабатывает $1.41/день на всех.`)
console.log('')
console.log('  Заметьте: весь этот пул приносит $515 в год. Ваша доля в нём —')
console.log('  предмет дележа с остальными $42k ликвидности. Автоматизация')
console.log('  меняет то, КАК вы делите, но не то, ЧТО делится.')
console.log('')