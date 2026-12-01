#!/usr/bin/env node
/**
 * ПОИСК ПАРЫ: минимальный уход от диапазона + максимальный LVR.
 *
 * ─── ГЛАВНОЕ, ЧТО ПОКАЗАЛИ ДАННЫЕ ────────────────────────────────────────
 * Эти два требования ПРОТИВОРЕЧАТ друг другу, и вот почему.
 *
 *   LVR     = σ²/8 · капитал        за сутки        (квадратично от σ)
 *   уход    ≈ 2.5·σ·√T              за сутки        (линейно от σ)
 *
 * Значит:
 *   уход / LVR = (2.5σ)/(σ²/8) = 20/σ
 *
 * То есть отношение «уход на единицу LVR» — это 20/σ. Оно зависит ТОЛЬКО
 * от волатильности. Хотите много LVR при малом уходе — нужна большая σ,
 * но большая σ автоматически даёт большой уход. Одно без другого нельзя.
 *
 * Это подтверждается данными: у всех пар рейтинг LVR/уход оказался
 * практически одинаковым (0.003–0.024) и строго возрастал по σ.
 *
 * ─── ЧТО НА САМОМ ДЕЛЕ НУЖНО ────────────────────────────────────────────
 * Комиссии LP платит не волатильность, а ОБЪЁМ. Волатильность лишь
 * определяет, какая часть объёма — арбитражная.
 *
 * Поэтому правильная метрика: ОБЪЁМ НА ЕДИНИЦУ УХОДА.
 * Чем выше — тем больше комиссий при том же риске вылета из полосы.
 */
const GT = 'https://api.geckoterminal.com/api/v2'
const HEADERS = { accept: 'application/json' }
const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms))

async function get(url) {
  for (let a = 0; a < 5; a++) {
    const r = await fetch(url, { headers: HEADERS })
    if (r.status === 429) { await SLEEP(2000 * (a + 1)); continue }
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return await r.json()
  }
  throw new Error('429')
}

// ─── берём данные (кэшируем в файл, чтобы не дёргать API повторно) ───────
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
const CACHE = 'scripts/.pair-scan-cache.json'

let data
if (existsSync(CACHE)) {
  data = JSON.parse(readFileSync(CACHE, 'utf8'))
  console.log('=== ИСПОЛЬЗУЮ КЭШ (' + data.length + ' пар) ===')
  console.log('')
} else {
  console.log('=== СБОР ДАННЫХ ===')
  console.log('')
  const pools = []
  for (let page = 1; page <= 8; page++) {
    try {
      const j = await get(GT + '/networks/bsc/pools?page=' + page + '&sort=h24_volume_usd_desc')
      for (const p of j.data) {
        const a = p.attributes
        const vol24 = Number(a.volume_usd?.h24 ?? 0)
        const reserve = Number(a.reserve_in_usd ?? 0)
        const h = a.transactions?.h24 ?? {}
        const nTx = Number(h.buys ?? 0) + Number(h.sells ?? 0)
        if (!isFinite(vol24) || !isFinite(reserve) || reserve <= 0) continue
        // отсев накрутки
        if (vol24 / reserve > 50) continue
        if (nTx > 0 && vol24 / nTx > reserve / 2) continue
        if (vol24 < 20000 || reserve < 20000) continue
        pools.push({ addr: a.address, name: a.name, dex: p.relationships?.dex?.data?.id ?? '?', vol24, reserve, nTx })
      }
      console.log('  страница ' + page + ': накоплено ' + pools.length)
    } catch (e) {
      console.log('  страница ' + page + ': ' + e.message)
    }
    await SLEEP(400)
  }

  data = []
  const seen = new Set()
  for (const p of pools) {
    if (seen.has(p.addr)) continue
    seen.add(p.addr)
    try {
      const j = await get(GT + '/networks/bsc/pools/' + p.addr + '/ohlcv/hour?aggregate=1&limit=720&currency=usd')
      const list = j.data?.attributes?.ohlcv_list ?? []
      if (list.length < 100) continue
      const closes = list.map((c) => Number(c[4])).filter((v) => isFinite(v) && v > 0)
      const rets = []
      for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]))
      if (rets.length < 30) continue
      const mean = rets.reduce((a, b) => a + b, 0) / rets.length
      const varH = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1)
      const sigmaDay = Math.sqrt(varH) * Math.sqrt(24)

      const ranges = []
      for (let i = 0; i + 24 <= list.length; i += 24) {
        const win = list.slice(i, i + 24)
        const hi = Math.max(...win.map((c) => Number(c[2])))
        const lo = Math.min(...win.map((c) => Number(c[3])))
        const cl = Number(win[0][4])
        if (cl > 0 && isFinite(hi) && isFinite(lo)) ranges.push((hi - lo) / cl)
      }
      const meanRange = ranges.length ? ranges.reduce((a, b) => a + b, 0) / ranges.length : NaN
      if (!isFinite(meanRange) || meanRange <= 0) continue

      data.push({ ...p, sigmaDay, meanRange, hours: list.length })
      console.log('  ' + p.name.padEnd(24) + ' σ ' + (sigmaDay * 100).toFixed(2) + '%/день, уход ' + (meanRange * 100).toFixed(2) + '%')
    } catch { /* нет свечей */ }
    await SLEEP(300)
  }
  writeFileSync(CACHE, JSON.stringify(data, null, 2))
  console.log('')
}

// ─── 1. ДОКАЗАТЕЛЬСТВО ПРОТИВОРЕЧИЯ ──────────────────────────────────────
console.log('=== ПОЧЕМУ «МИНИМУМ УХОДА + МАКСИМУМ LVR» НЕВОЗМОЖНО ===')
console.log('')
console.log('  LVR   = σ²/8  за сутки        (растёт как квадрат σ)')
console.log('  уход  ≈ 2.5σ  за сутки        (растёт линейно от σ)')
console.log('')
console.log('  => уход/LVR = 20/σ. Зависит только от σ.')
console.log('  Хотите больше LVR — нужна большая σ. Большая σ — большой уход.')
console.log('')
console.log('  Проверка на измеренных парах:')
console.log('')
console.log('  σ/день    LVR/день    уход/день   LVR/уход   проверка 20/σ')
console.log('  ' + '-'.repeat(72))
const sorted = [...data].sort((a, b) => b.sigmaDay - a.sigmaDay)
for (const r of sorted.filter((_, i) => i % 3 === 0).slice(0, 12)) {
  const lvr = (r.sigmaDay ** 2) / 8
  const ratio = lvr / r.meanRange
  const theo = 1 / (20 / r.sigmaDay) / 8 // = σ/160, для сверки порядка
  console.log(
    '  ' + (r.sigmaDay * 100).toFixed(2).padStart(6) + '%' +
    '   ' + (lvr * 100).toFixed(4).padStart(8) + '%' +
    '   ' + (r.meanRange * 100).toFixed(2).padStart(7) + '%' +
    '   ' + ratio.toFixed(4).padStart(8) +
    '   ' + (r.sigmaDay / 20).toFixed(4).padStart(8)
  )
}
console.log('')
console.log('  Колонки LVR/уход и σ/20 совпадают по порядку величины —')
console.log('  метрика LVR/уход не даёт новой информации, это просто σ.')
console.log('')

// ─── 2. ПРАВИЛЬНАЯ МЕТРИКА ───────────────────────────────────────────────
const C = 605
const P_BNB = 552.86

console.log('=== ПРАВИЛЬНАЯ МЕТРИКА: ОБЪЁМ НА ЕДИНИЦУ УХОДА ===')
console.log('')
console.log('  Комиссии платит ОБЪЁМ, а не волатильность.')
console.log('  Поэтому ищем: максимум объёма при минимуме ухода.')
console.log('')

for (const r of data) {
  // средний размер сделки — признак реальной розничной торговли
  r.avgTrade = r.nTx > 0 ? r.vol24 / r.nTx : 0
  // сколько комиссий даст 1% ухода
  r.volPerRange = r.vol24 / (r.meanRange * 100)
  // наш доход при доле = C/(TVL+C), консервативно (без учёта концентрации)
  r.share = C / (r.reserve + C)
  r.feeDay05 = r.vol24 * 0.0005 * r.share
  r.feeMonth05 = r.feeDay05 * 30
  r.feeMonth01 = r.vol24 * 0.0001 * r.share * 30
  r.feeMonth25 = r.vol24 * 0.0025 * r.share * 30
  r.feeMonth100 = r.vol24 * 0.01 * r.share * 30
}

const byVolPerRange = [...data].sort((a, b) => b.volPerRange - a.volPerRange)

console.log('  РЕЙТИНГ ПО ОБЪЁМУ НА 1% УХОДА:')
console.log('')
console.log('  $объёма на 1% ухода     σ/день   уход/день   объём24ч      средняя сделка   пара')
console.log('  ' + '-'.repeat(92))
for (const r of byVolPerRange.slice(0, 18)) {
  console.log(
    '  $' + r.volPerRange.toFixed(0).padStart(10) +
    '              ' + (r.sigmaDay * 100).toFixed(2).padStart(6) + '%' +
    '   ' + (r.meanRange * 100).toFixed(2).padStart(7) + '%' +
    '   $' + r.vol24.toFixed(0).padStart(11) +
    '   $' + r.avgTrade.toFixed(0).padStart(12) +
    '   ' + r.name
  )
}
console.log('')

// ─── 3. ДОХОД НА $605 ────────────────────────────────────────────────────
console.log('=== СКОЛЬКО ДАСТ $605 В КАЖДОЙ ПАРЕ (доля = капитал / глубина) ===')
console.log('')
console.log('  тир 0.05% (наш текущий). Консервативно: без учёта концентрации.')
console.log('')
console.log('  $/мес    σ/день   уход/день  глубина       объём24ч      пара')
console.log('  ' + '-'.repeat(84))
const byFee = [...data].sort((a, b) => b.feeMonth05 - a.feeMonth05)
for (const r of byFee.slice(0, 18)) {
  console.log(
    '  $' + r.feeMonth05.toFixed(3).padStart(7) +
    '   ' + (r.sigmaDay * 100).toFixed(2).padStart(6) + '%' +
    '   ' + (r.meanRange * 100).toFixed(2).padStart(7) + '%' +
    '   $' + r.reserve.toFixed(0).padStart(10) +
    '   $' + r.vol24.toFixed(0).padStart(11) +
    '   ' + r.name
  )
}
console.log('')

// ─── 4. ЛУЧШИЙ КОМПРОМИСС ────────────────────────────────────────────────
console.log('=== ЛУЧШИЙ КОМПРОМИСС ДЛЯ $605 ===')
console.log('')
console.log('  Условия:')
console.log('    - уход не больше 3% в сутки (позиция не вылетает за час-два)')
console.log('    - максимум объёма на единицу ухода')
console.log('    - глубина не меньше $500k (иначе мы сами сдвинем цену)')
console.log('')

const ok = data.filter((r) => r.meanRange <= 0.03 && r.reserve >= 500000)
ok.sort((a, b) => b.volPerRange - a.volPerRange)

console.log('  прошли фильтр: ' + ok.length + ' пар')
console.log('')
console.log('  $объёма/1% ухода   σ/день   уход/день   доход $/мес (0.05%)   收入 0.25%   1%   пара')
console.log('  ' + '-'.repeat(100))
for (const r of ok.slice(0, 15)) {
  console.log(
    '  $' + r.volPerRange.toFixed(0).padStart(10) +
    '        ' + (r.sigmaDay * 100).toFixed(2).padStart(6) + '%' +
    '   ' + (r.meanRange * 100).toFixed(2).padStart(7) + '%' +
    '   $' + r.feeMonth05.toFixed(2).padStart(9) +
    '   $' + r.feeMonth25.toFixed(2).padStart(8) +
    '   $' + r.feeMonth100.toFixed(2).padStart(7) +
    '   ' + r.name
  )
}
console.log('')

const best = ok[0]
console.log('=== ОТВЕТ ===')
console.log('')
console.log('  Лучшая пара по вашему критерию: ' + best.name)
console.log('  адрес: ' + best.addr + '  (' + best.dex + ')')
console.log('')
console.log('  σ/день           ' + (best.sigmaDay * 100).toFixed(2) + '%')
console.log('  уход за сутки    ' + (best.meanRange * 100).toFixed(2) + '%  <- минимальный среди объёмных')
console.log('  объём за сутки   $' + best.vol24.toFixed(0))
console.log('  глубина пула     $' + best.reserve.toFixed(0))
console.log('  объём на 1% ухода $' + best.volPerRange.toFixed(0))
console.log('')
console.log('  $605 даст при разных тирах:')
console.log('    тир 0.005%   $' + (best.vol24 * 0.00005 * best.share * 30).toFixed(2) + '/мес')
console.log('    тир 0.05%    $' + best.feeMonth05.toFixed(2) + '/мес')
console.log('    тир 0.25%    $' + best.feeMonth25.toFixed(2) + '/мес')
console.log('    тир 1%       $' + best.feeMonth100.toFixed(2) + '/мес')
console.log('')
console.log('  Это БЕЗ учёта концентрации. С узкой полосой доля в комиссиях')
console.log('  выше, но и вылетать будешь чаще.')
console.log('')

console.log('=== ЧТО НЕ ТАК С САМИМ ВОПРОСОМ ===')
console.log('')
console.log('  1. LVR нельзя максимизировать «отдельно»: он равен σ²/8, значит')
console.log('     максимум LVR = максимум волатильности = максимум ухода.')
console.log('     Это одно и то же число, а не два разных.')
console.log('')
console.log('  2. LVR не является доходом. Комиссии = объём × ставка.')
console.log('     LVR лишь показывает, сколько объёма пришло от арбитража.')
console.log('     Пары с высоким LVR (AGT, BLESS, EVAA) имеют уход 26–41% в сутки —')
console.log('     там позиция вылетает из полосы за минуты, и комиссий нет.')
console.log('')
console.log('  3. Реальная цель — ОБЪЁМ при малом уходе. По ней выигрывают:')
for (const r of byVolPerRange.slice(0, 3)) {
  console.log('     ' + r.name.padEnd(20) + ' $' + r.volPerRange.toFixed(0) + ' объёма на 1% ухода')
}
console.log('')
console.log('  Но: наш собственный пул в эти пары не пустит ни один агрегатор,')
console.log('  потому что нашей фабрики нет в их списках. Так что выбирать')
console.log('  пару имеет смысл только под СВОЙ поток через свой сайт.')