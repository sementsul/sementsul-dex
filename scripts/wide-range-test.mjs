#!/usr/bin/env node
/**
 * РАБОТАЮТ ЛИ BLESS/WBNB И AGT/WBNB НА ШИРОКИХ ДИАПАЗОНАХ?
 *
 * Проверяем эмпирически по 720 часовым свечам (30 дней), без формул
 * из учебника — считаем прямо по истории цены.
 *
 * Что меряем:
 *   1. Время до выхода из полосы ±w — по факту, а не по E=(w/σ)².
 *   2. Долю времени в полосе при перецентровке.
 *   3. Коэффициент эффективности (efficiency ratio): сколько цена
 *      прошла ПО ИТОГУ против всего пройденного пути.
 *      Мало = пила (хорошо для LP), много = тренд (плохо).
 *   4. Дрейф: куда цена ушла за 30 дней.
 *   5. Сколько комиссий даст $605 при разных ширинах.
 *
 * ─── ПОЧЕМУ ЭТО ВАЖНО ────────────────────────────────────────────────────
 * Расчёт «LVR большой, значит комиссий много» верен только если цена
 * КОЛЕБЛЕТСЯ. Если она едет в одну сторону, LP отдаёт актив по пути
 * и остаётся с тем, который падает.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const GT = 'https://api.geckoterminal.com/api/v2'
const C = 605
const P_BNB = 552.86

const POOLS = [
  { name: 'AGT / WBNB 0.01%', addr: '0xd3cffc6b02a34dfc72f1350339031043a854599f', fee: 0.0001 },
  { name: 'BLESS / WBNB 0.01%', addr: '0x49986efbeedea3ab962ca95caf86919860ecc9db', fee: 0.0001 },
  { name: 'USDT / WBNB 0.01%', addr: '0x172fcd41e0913e95784454622d1c3724f546f849', fee: 0.0001 },
]

const CACHE = 'scripts/.ohlcv-cache.json'
const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {}

async function getCandles(addr) {
  if (cache[addr]) return cache[addr]
  for (let a = 0; a < 5; a++) {
    const r = await fetch(GT + '/networks/bsc/pools/' + addr + '/ohlcv/hour?aggregate=1&limit=720&currency=usd', { headers: { accept: 'application/json' } })
    if (r.status === 429) { await new Promise((s) => setTimeout(s, 2000 * (a + 1))); continue }
    if (!r.ok) throw new Error('HTTP ' + r.status)
    const j = await r.json()
    const list = (j.data?.attributes?.ohlcv_list ?? []).map((c) => ({
      ts: c[0], o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5]),
    })).filter((x) => isFinite(x.c) && x.c > 0)
    cache[addr] = list
    writeFileSync(CACHE, JSON.stringify(cache))
    return list
  }
  throw new Error('429')
}

/**
 * Эмпирическое время до выхода из полосы ±w вокруг стартовой точки.
 * Идём по часовым закрытиям; если цена вышла — фиксируем время и
 * переставляем полосу на текущую цену (как делал бы LP).
 */
function exitStats(candles, w) {
  const closes = candles.map((c) => c.c)
  let inBand = 0
  let exits = 0
  let center = closes[0]
  let holdStart = 0
  const holds = []
  for (let i = 1; i < closes.length; i++) {
    const dev = closes[i] / center - 1
    if (Math.abs(dev) > w) {
      exits++
      holds.push(i - holdStart)
      center = closes[i]
      holdStart = i
    } else {
      inBand++
    }
  }
  holds.push(closes.length - 1 - holdStart)
  const meanHoldH = holds.reduce((a, b) => a + b, 0) / holds.length
  return {
    exits,
    exitsPerDay: exits / (closes.length / 24),
    meanHoldH,
    meanHoldD: meanHoldH / 24,
    timeInBand: inBand / (closes.length - 1),
  }
}

/** Коэффициент эффективности: |конец−начало| / сумма |шагов| */
function efficiencyRatio(candles) {
  const closes = candles.map((c) => c.c)
  let path = 0
  for (let i = 1; i < closes.length; i++) path += Math.abs(Math.log(closes[i] / closes[i - 1]))
  const net = Math.abs(Math.log(closes[closes.length - 1] / closes[0]))
  return { path, net, er: path > 0 ? net / path : 0 }
}

/** σ в день */
function sigmaDay(candles) {
  const closes = candles.map((c) => c.c)
  const rets = []
  for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]))
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length
  const v = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1)
  return { sigma: Math.sqrt(v) * Math.sqrt(24), drift: mean * 24 }
}

console.log('=== РАБОТАЮТ ЛИ BLESS И AGT НА ШИРОКИХ ДИАПАЗОНАХ ===')
console.log('')
console.log('  Источник: 720 часовых свечей (30 дней) GeckoTerminal')
console.log('  Капитал в расчёте: $' + C)
console.log('')

const out = []
for (const p of POOLS) {
  let candles
  try {
    candles = await getCandles(p.addr)
  } catch (e) {
    console.log('  ' + p.name + ': свечи не получены (' + e.message + ')')
    continue
  }
  if (candles.length < 100) {
    console.log('  ' + p.name + ': мало данных (' + candles.length + ')')
    continue
  }

  const { sigma, drift } = sigmaDay(candles)
  const { path, net, er } = efficiencyRatio(candles)
  const first = candles[0].c
  const last = candles[candles.length - 1].c
  const totalMove = last / first - 1

  console.log('--- ' + p.name + ' ---')
  console.log('')
  console.log('  σ/день            ' + (sigma * 100).toFixed(2) + '%')
  console.log('  дрейф/день        ' + (drift * 100).toFixed(3) + '%')
  console.log('  за 30 дней цена   ' + (totalMove >= 0 ? '+' : '') + (totalMove * 100).toFixed(1) + '%')
  console.log('  пройдено пути     ' + (path * 100).toFixed(0) + '% (сумма шагов)')
  console.log('  чистый сдвиг      ' + (net * 100).toFixed(1) + '%')
  console.log('  КОЭФФ. ЭФФЕКТИВНОСТИ ' + er.toFixed(3) + '  ' +
    (er < 0.1 ? '<- пила, для LP хорошо' : er < 0.3 ? '<- смешанно' : '<- тренд, для LP плохо'))
  console.log('')

  console.log('  полоса      выходов/30д  среднее держание   время в полосе')
  console.log('  ' + '-'.repeat(64))
  const rows = []
  for (const w of [0.01, 0.02, 0.05, 0.10, 0.20, 0.30, 0.50]) {
    const s = exitStats(candles, w)
    rows.push({ w, ...s })
    const holdStr = s.meanHoldD >= 1
      ? s.meanHoldD.toFixed(1) + ' дн'
      : (s.meanHoldH).toFixed(1) + ' ч'
    console.log(
      '  ±' + (w * 100).toFixed(0).padStart(3) + '%' +
      '       ' + String(s.exits).padStart(3) +
      '            ' + holdStr.padStart(9) +
      '        ' + (s.timeInBand * 100).toFixed(0).padStart(3) + '%'
    )
  }
  console.log('')

  out.push({ p, candles, sigma, drift, er, totalMove, rows })
  await new Promise((s) => setTimeout(s, 500))
}

// ─── доход при разных ширинах ─────────────────────────────────────────────
console.log('=== ДОХОД НА $605 ПРИ РАЗНЫХ ШИРИНАХ ===')
console.log('')
console.log('  Считаем: доля в пуле = капитал / (глубина + капитал),')
console.log('  доход = объём × ставка × доля × время_в_полосе.')
console.log('  Газ на ре-центры учтён отдельно (320k газа × 0.05 gwei).')
console.log('')

const GAS = 320_000 * 0.05e-9 * P_BNB
const volData = JSON.parse(readFileSync('scripts/.pair-scan-cache.json', 'utf8'))

for (const o of out) {
  const meta = volData.find((r) => r.addr === o.p.addr)
  if (!meta) continue
  console.log('--- ' + o.p.name + ' ---')
  console.log('')
  console.log('  глубина $' + meta.reserve.toFixed(0) + ', объём/сутки $' + meta.vol24.toFixed(0))
  console.log('  наша доля по глубине: ' + ((C / (meta.reserve + C)) * 100).toFixed(4) + '%')
  console.log('')
  console.log('  полоса    время в полосе   комиссий/мес   газ/мес     ЧИСТО/мес')
  console.log('  ' + '-'.repeat(70))
  for (const r of o.rows) {
    const share = C / (meta.reserve + C)
    // объём, который пройдёт, пока мы в полосе
    const effVol = meta.vol24 * r.timeInBand
    const income = effVol * o.p.fee * share * 30
    const gas = r.exitsPerDay * 30 * GAS
    const net = income - gas
    console.log(
      '  ±' + (r.w * 100).toFixed(0).padStart(3) + '%' +
      '      ' + (r.timeInBand * 100).toFixed(0).padStart(3) + '%' +
      '           $' + income.toFixed(3).padStart(9) +
      '   $' + gas.toFixed(3).padStart(8) +
      '   $' + net.toFixed(3).padStart(9)
    )
  }
  console.log('')
}

// ─── сравнение ────────────────────────────────────────────────────────────
console.log('=== СРАВНЕНИЕ ПАР ===')
console.log('')
console.log('  пара                   σ/день   эффект.  цена за 30д   вывод')
console.log('  ' + '-'.repeat(74))
for (const o of out) {
  const verdict =
    o.er < 0.1 ? 'пила — годится' :
      o.er < 0.3 ? 'смешанно' : 'тренд — не годится'
  console.log(
    '  ' + o.p.name.padEnd(22) +
    '   ' + (o.sigma * 100).toFixed(2).padStart(5) + '%' +
    '   ' + o.er.toFixed(3).padStart(6) +
    '   ' + ((o.totalMove >= 0 ? '+' : '') + (o.totalMove * 100).toFixed(1) + '%').padStart(9) +
    '     ' + verdict
  )
}
console.log('')

// ─── ключевой вывод про концентрацию ──────────────────────────────────────
console.log('=== ПОЧЕМУ ШИРОКАЯ ПОЛОСА НЕ СПАСАЕТ ===')
console.log('')
console.log('  Шире полоса -> реже вылетаешь, это верно.')
console.log('  Но доля в комиссиях падает ровно так же.')
console.log('')
console.log('  В пуле КОНКУРЕНТА (Pancake) ваша доля = капитал × концентрация /')
console.log('  (глубина + ваш вклад). При ±50% концентрация = 1, то есть')
console.log('  вы просто маленький кусочек большого пула.')
console.log('')
console.log('  В СВОЁМ пуле вы получаете 100% комиссий при любой ширине,')
console.log('  но тогда и объём ваш, а его нет: весь поток идёт в Pancake.')
console.log('')
console.log('  Отсюда: ширина полосы не решает задачу дохода. Она решает')
console.log('  только частоту газа. Доход решает ОБЪЁМ.')
console.log('')

console.log('=== ПРЯМОЙ ОТВЕТ ===')
console.log('')
for (const o of out) {
  const wide = o.rows.find((r) => r.w === 0.20)
  const narrow = o.rows.find((r) => r.w === 0.05)
  console.log('  ' + o.p.name)
  console.log('    ±5%:  держится ' + (narrow.meanHoldD >= 1 ? narrow.meanHoldD.toFixed(1) + ' дн' : narrow.meanHoldH.toFixed(1) + ' ч') +
    ', время в полосе ' + (narrow.timeInBand * 100).toFixed(0) + '%')
  console.log('    ±20%: держится ' + (wide.meanHoldD >= 1 ? wide.meanHoldD.toFixed(1) + ' дн' : wide.meanHoldH.toFixed(1) + ' ч') +
    ', время в полосе ' + (wide.timeInBand * 100).toFixed(0) + '%')
  console.log('')
}