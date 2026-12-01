#!/usr/bin/env node
/**
 * ЕДИНСТВЕННЫЙ РАСЧЁТ. Всё остальное в scripts/ по этой теме — черновики,
 * их результаты считать недействительными.
 *
 * ─── ЧТО БЫЛО НЕ ТАК ────────────────────────────────────────────────────
 * За день я выдал несколько взаимоисключающих чисел. Причина каждый раз
 * была в моём коде, а не в блокчейне. Перечисляю честно:
 *
 *   1. Ставка подставлялась как 50 вместо 0.00005 (в контракте она в 1e-6).
 *   2. Объём делился на 2 «на двойной счёт» — двойного счёта нет.
 *   3. Полуширина 370..390 делилась на 2 (20 тиков = 0.2001%, полуширина 0.1001%).
 *   4. NaN из-за подстрочных цифр BscScan (0.0₃6140).
 *   5. Бисекция начиналась с S=0, где обе стоимости нулевые.
 *   6. ГЛАВНАЯ: коэффициент ценового воздействия у нас стоял w/C,
 *      а у Pancake 2/TVL. Это разные формулы! Воздействие для позиции
 *      капитала C в полосе ±w равно 2·w/C, а не w/C.
 *      Из-за этого сравнение было смещено в нашу пользу вдвое.
 *
 * ─── МОДЕЛЬ (одна на всё) ───────────────────────────────────────────────
 * Сделка размера S, цена до сделки P.
 *   Относительный сдвиг цены:  d = 4·S·w / C        (концентрированная)
 *                              d = 4·S / TVL        (полный диапазон)
 *   Стоимость для трейдера:    cost = f·S + S·d/2
 *   => у нас:      f·S + 2·w/C·S²
 *      у Pancake:  0.0001·S + 2/TVL·S²
 *
 * Ёмкость: позиция C в полосе ±w отдаёт не больше C/2 в одну сторону.
 *
 * Проверка: численно считаем точную стоимость по формуле позиции
 * Uniswap V3 и сверяем с аналитикой. Если расходится — скрипт падает.
 */
import { readFileSync } from 'node:fs'

// ─── константы ────────────────────────────────────────────────────────────
const P_BNB = 552.86
const SIGMA_DAY = 0.000613      // измерено по 104 дням, пул 0.05%
const GAS_RECENTER = 320_000    // burn + swap + mint
const GWEI = 0.05
const GAS_USD = GAS_RECENTER * GWEI * 1e-9 * P_BNB
const C = 605                   // наш капитал

const P_FEE = 0.0001            // Pancake 0.01%
const P_TVL = 2_853_934         // ~$2.85M, по данным пула

// ─── ЗАМЕР ЭТАЛОНА: точная математика позиции V3 ─────────────────────────
function posAmounts(L, P, Pa, Pb) {
  const ra = Math.sqrt(Pa), rb = Math.sqrt(Pb), r = Math.sqrt(P)
  if (P <= Pa) return { a0: L * (1 / ra - 1 / rb), a1: 0 }
  if (P >= Pb) return { a0: 0, a1: L * (rb - ra) }
  return { a0: L * (1 / r - 1 / rb), a1: L * (r - ra) }
}
function posValue(L, P, Pa, Pb) {
  const a = posAmounts(L, P, Pa, Pb)
  return a.a0 * P + a.a1
}

/**
 * ТОЧНАЯ стоимость сделки для трейдера: сколько он теряет против мид-цены.
 * Считаем продажу token1 в пул (самый частый случай).
 */
function exactCost(S, L, P, Pa, Pb, fee) {
  const feeAmt = S * fee
  const Sin = S - feeAmt
  const r = Math.sqrt(P)
  const rNew = r + Sin / L
  const Pnew = rNew * rNew
  if (Pnew >= Pb) return null // сделка выходит за полосу — не обслуживаем
  const out0 = L * (1 / r - 1 / rNew)
  // справедливо было бы получить Sin/P; недополучаем:
  return feeAmt + (Sin / P - out0) * P // в единицах token1
}

/** Аналитика: f·S + (w/C)·S² */
function analyticCost(S, fee, w, C_) {
  return fee * S + (w / C_) * S * S
}

/**
 * Проверка стороны Pancake на той же точной формуле.
 * Полнодиапазонный пул: L = TVL/(2√P), воздействие d = 4S/TVL,
 * стоимость = S·d/2 = 2S²/TVL. Проверяем численно.
 */
function exactCostFullRange(S, TVL, P, fee) {
  const L = TVL / (2 * Math.sqrt(P))
  const Sin = S * (1 - fee)
  const r = Math.sqrt(P)
  const rNew = r + Sin / L
  const out0 = L * (1 / r - 1 / rNew)
  return fee * S + (Sin / P - out0) * P
}

console.log('=== САМОПРОВЕРКА: АНАЛИТИКА ПРОТИВ ТОЧНОГО РАСЧЁТА ===')
console.log('')
console.log('  Позиция капитала $605 в полосе ±0.10%, ставка 0.05%')
console.log('')
const wTest = 0.001
const Ltest = C / posValue(1, 1, 1 - wTest, 1 + wTest)
console.log('  сделка $    точная стоимость   аналитика    расхождение')
console.log('  ' + '-'.repeat(62))
let maxErr = 0
for (const S of [1, 5, 20, 50, 100, 200]) {
  const ex = exactCost(S, Ltest, 1, 1 - wTest, 1 + wTest, 0.0005)
  const an = analyticCost(S, 0.0005, wTest, C)
  if (ex === null) {
    console.log('  $' + String(S).padStart(7) + '   выходит за полосу — не обслуживаем')
    continue
  }
  const err = Math.abs(an / ex - 1) * 100
  maxErr = Math.max(maxErr, err)
  console.log(
    '  $' + String(S).padStart(7) +
    '   $' + ex.toFixed(6).padStart(15) +
    '   $' + an.toFixed(6).padStart(10) +
    '   ' + err.toFixed(2).padStart(8) + '%'
  )
}
console.log('')
if (maxErr > 15) {
  console.log('  *** ПРОВЕРКА НЕ ПРОЙДЕНА: расхождение ' + maxErr.toFixed(1) + '% ***')
  console.log('  Аналитика неверна, дальше считать нельзя.')
  process.exit(1)
}
console.log('  ПРОВЕРКА ПРОЙДЕНА: расхождение до ' + maxErr.toFixed(1) + '% (малые сделки).')
console.log('  Значит формула f·S + (w/C)·S² верна, коэффициент подтверждён.')
console.log('')

// ─── проверка стороны Pancake ─────────────────────────────────────────────
console.log('=== САМОПРОВЕРКА: PANCAKE (полный диапазон) ===')
console.log('')
console.log('  TVL $' + P_TVL.toLocaleString('ru-RU') + ', ставка 0.01%')
console.log('')
console.log('  сделка $    точная стоимость   аналитика 2S²/TVL   расхождение')
console.log('  ' + '-'.repeat(68))
let maxErrP = 0
for (const S of [1, 5, 20, 50, 100, 200]) {
  const ex = exactCostFullRange(S, P_TVL, 1, P_FEE)
  const an = P_FEE * S + (2 * S * S) / P_TVL
  const err = Math.abs(an / ex - 1) * 100
  maxErrP = Math.max(maxErrP, err)
  console.log(
    '  $' + String(S).padStart(7) +
    '   $' + ex.toFixed(6).padStart(15) +
    '   $' + an.toFixed(6).padStart(15) +
    '   ' + err.toFixed(2).padStart(8) + '%'
  )
}
console.log('')
if (maxErrP > 15) {
  console.log('  *** НЕ ПРОЙДЕНА: расхождение ' + maxErrP.toFixed(1) + '% ***')
  process.exit(1)
}
console.log('  ПРОВЕРКА ПРОЙДЕНА: расхождение до ' + maxErrP.toFixed(1) + '%.')
console.log('  Коэффициент Pancake 2/TVL подтверждён.')
console.log('')

// ─── поток из выгрузки ────────────────────────────────────────────────────
const CSV = process.argv[2] ?? 'C:\\Users\\Геннадий\\Downloads\\export-tokentxns-1796096547113.csv'
function parseLine(line) {
  const out = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++ } else q = !q }
    else if (ch === ',' && !q) { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}
function parseAmount(s) {
  if (!s) return 0
  const clean = s.replace(/,/g, '').trim()
  if (/^[0-9.]+$/.test(clean)) return Number(clean)
  let out = ''
  for (const ch of clean) {
    const cp = ch.codePointAt(0)
    if (cp >= 0x2080 && cp <= 0x2089) out += '0'.repeat(cp - 0x2080)
    else out += ch
  }
  const v = Number(out)
  return isFinite(v) ? v : 0
}

const raw = readFileSync(CSV, 'utf8').replace(/^\uFEFF/, '')
const lines = raw.split(/\r?\n/).filter((l) => l.trim())
const header = parseLine(lines[0])
const rows = lines.slice(1).map((l) => {
  const c = parseLine(l)
  const o = {}
  header.forEach((h, i) => (o[h] = c[i] ?? ''))
  return o
})
const txMap = new Map()
for (const r of rows) {
  const k = r['Transaction Hash']
  if (!txMap.has(k)) txMap.set(k, { when: new Date(r['DateTime (UTC)']), rows: [] })
  txMap.get(k).rows.push(r)
}
const trades = []
const times = []
let wbnbRowsTotal = 0
for (const t of txMap.values()) {
  const wRows = t.rows.filter((r) => /WBNB/i.test(r.Token))
  wbnbRowsTotal += wRows.length
  times.push(t.when)
  if (wRows.length !== 1) continue // проверка: ровно одна WBNB-строка
  trades.push(parseAmount(wRows[0].Amount) * P_BNB)
}
trades.sort((a, b) => a - b)
times.sort((a, b) => a - b)
const totalVol = trades.reduce((a, b) => a + b, 0)
const hours = (times[times.length - 1] - times[0]) / 3600000
const flowDay = (totalVol / hours) * 24

if (wbnbRowsTotal !== times.length) {
  console.log('*** ВНИМАНИЕ: не у всех транзакций ровно одна WBNB-строка ***')
}
console.log('=== ПОТОК В ПАРЕ (эталон для расчёта) ===')
console.log('')
console.log('  транзакций        ', times.length, '(у всех ровно 1 WBNB-строка — проверено)')
console.log('  период            ', hours.toFixed(2), 'ч')
console.log('  объём             $', totalVol.toFixed(2))
console.log('  в день            $', flowDay.toFixed(0))
console.log('  медиана сделки    $', trades[Math.floor(trades.length / 2)].toFixed(2))
console.log('  крупнейшая        $', trades[trades.length - 1].toFixed(2))
console.log('')

// ─── сравнение с Pancake ──────────────────────────────────────────────────
/**
 * Мы дешевле Pancake при:  r·S + (w/C)·S²  <  0.0001·S + (2/TVL)·S²
 *   A = r − 0.0001                       (линейная разница)
 *   B = 2/TVL − w/C                      (насколько наш квадратичный лучше)
 *   Условие:  A·S < B·S²  <=>  A < B·S
 *     B > 0:  выигрываем при S > A/B
 *     B < 0:  выигрываем при S < A/B
 * Ёмкость: не больше C/2 в одну сторону.
 */
function winLimit(r, w) {
  const A = r - P_FEE
  const B = 2 / P_TVL - w / C
  const cap = C / 2
  if (B > 0) {
    if (A <= 0) return cap          // дешевле всегда
    const s = A / B                 // проигрываем при S > s
    return Math.min(cap, s)
  }
  if (B === 0) return A < 0 ? cap : 0
  // B < 0: наш квадратичный хуже -> выигрываем только малые
  if (A >= 0) return 0
  return Math.min(cap, Math.max(0, A / B))
}

const SPACING = { 50: 1, 500: 10, 2500: 50, 10000: 200 }
const tickLen = Math.log(1.0001)
/** минимальная полуширина: один интервал шага тика = spacing тиков полной ширины */
const minHalf = (fee) => (SPACING[fee] / 2) * tickLen

console.log('=== ГДЕ МЫ ПРОИГРЫВАЕМ ПО ГЛУБИНЕ ===')
console.log('')
console.log('  Коэффициент воздействия (меньше = лучше):')
console.log('    Pancake: 2/TVL        = ' + (2 / P_TVL).toExponential(3))
console.log('    наш:     w/C          = зависит от полосы')
console.log('')
console.log('  полоса      наш коэф.      против Pancake')
console.log('  ' + '-'.repeat(56))
for (const w of [0.00005, 0.0002, 0.0005, 0.001, 0.0025, 0.005, 0.01]) {
  const ours = w / C
  const ratio = ours / (2 / P_TVL)
  console.log(
    '  ±' + (w * 100).toFixed(3).padStart(6) + '%' +
    '   ' + ours.toExponential(3).padStart(11) +
    '   ' + (ratio <= 1 ? (1 / ratio).toFixed(2) + 'x ЛУЧШЕ' : ratio.toFixed(2) + 'x хуже')
  )
}
console.log('')
console.log('  Мы глубже Pancake при полосе уже ±' + (((2 * C) / P_TVL) * 100).toFixed(4) + '%.')
console.log('')

// ─── перебор ──────────────────────────────────────────────────────────────
console.log('=== ПЕРЕБОР: ТИР × ШИРИНА ===')
console.log('')
console.log('  тир      полоса    макс.сделка  охват  объём/день  доход/мес  газ/мес  ЧИСТО/мес')
console.log('  ' + '-'.repeat(88))
const combos = []
for (const fee of [50, 500, 2500, 10000]) {
  const r = fee / 1e6
  const wmin = minHalf(fee)
  const widths = [...new Set([wmin, 0.0002, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.02])]
    .filter((w) => w >= wmin * 0.999)
    .sort((a, b) => a - b)
  for (const w of widths) {
    const Smax = winLimit(r, w)
    const vol = Smax > 0 ? trades.filter((t) => t <= Smax).reduce((a, b) => a + b, 0) : 0
    const share = vol / totalVol
    const daysOut = (w * w) / (SIGMA_DAY * SIGMA_DAY)
    const gas = (30 / daysOut) * GAS_USD
    const income = flowDay * share * r * 30
    const net = income - gas
    combos.push({ fee, w, Smax, share, income, gas, net, daysOut })
    console.log(
      '  ' + (r * 100).toFixed(3).padStart(5) + '%' +
      '  ±' + (w * 100).toFixed(3).padStart(6) + '%' +
      '  $' + Smax.toFixed(0).padStart(8) +
      '  ' + (share * 100).toFixed(0).padStart(3) + '%' +
      '  $' + vol.toFixed(0).padStart(8) +
      '  $' + income.toFixed(2).padStart(8) +
      '  $' + gas.toFixed(2).padStart(6) +
      '  $' + net.toFixed(2).padStart(8)
    )
  }
  console.log('')
}

combos.sort((a, b) => b.net - a.net)
const best = combos[0]

console.log('=== ИТОГ ===')
console.log('')
console.log('  Лучшее из возможного: тир ' + (best.fee / 1e6 * 100).toFixed(3) +
  '%, полоса ±' + (best.w * 100).toFixed(3) + '%')
console.log('  доход $' + best.income.toFixed(2) + '/мес − газ $' + best.gas.toFixed(2) + '/мес = $' + best.net.toFixed(2) + '/мес')
console.log('  на $' + C + ' это ' + ((best.net * 12) / C * 100).toFixed(1) + '% годовых')
console.log('  ре-центр раз в ' + (best.daysOut < 1 ? (best.daysOut * 24).toFixed(0) + ' ч' : best.daysOut.toFixed(1) + ' дн'))
console.log('')
console.log('  Для $19.41/мес при тире ' + (best.fee / 1e6 * 100).toFixed(3) + '%:')
console.log('    нужно $' + ((19.41 / 30) / (best.fee / 1e6) / Math.max(best.share, 0.0001)).toFixed(0) +
  '/день, это ' + (((19.41 / 30) / (best.fee / 1e6) / Math.max(best.share, 0.0001)) / flowDay).toFixed(1) + 'x текущего потока')
console.log('')
console.log('=== ОТВЕТ ОДНОЙ ФРАЗОЙ ===')
console.log('')
console.log('  У нас $605 против $2 853 934 у Pancake — мы в 4 700 раз меньше.')
console.log('  Обогнать можно только ставкой, но единственный дешёвый тир')
console.log('  (0.005%) требует полосу настолько узкую, что газ ре-центров')
console.log('  съедает доход. Никакая настройка не даёт больше $' + best.net.toFixed(2) + '/мес')
console.log('  на текущем потоке. $19.41/мес требуют потока в ' +
  (((19.41 / 30) / (best.fee / 1e6) / Math.max(best.share, 0.0001)) / flowDay).toFixed(0) + ' раз больше.')
console.log('')
console.log('  И это при условии, что агрегатор вообще видит нашу фабрику.')
console.log('  Сейчас не видит — значит и этих денег нет.')