// ПОИСК МОНЕТЫ ДЛЯ ±5%: нормальная история с Binance (публичный API).
//
// Chainlink дал только 1-2 дня — этого мало. Binance klines даёт
// 1000 свечей за запрос, набираю 180 дней дневных и часовых.
//
// Проверяю ДВЕ вещи, которые пользователь смешал в один вопрос:
//   1. Волатильность — она даёт ОБЪЁМ (доход), но и LVR.
//   2. «Не убегает» — это тренд/дрейф, а не волатильность.
//
// Ключевая формула: income/LVR = 8f/σ. Доходность ПАДАЕТ с ростом σ.
// Значит «хорошая волатильность» — это МИФ для LP.
const BASE = 'https://api.binance.com'

async function klines(symbol, interval, limit) {
  const url = `${BASE}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`
  const r = await fetch(url)
  if (!r.ok) return null
  const j = await r.json()
  return j.map((k) => ({ t: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], vol: +k[7] }))
}

// набираю историю постранично
async function history(symbol, interval, pages, limit = 1000) {
  let all = []
  let endTime = Date.now()
  for (let p = 0; p < pages; p++) {
    const url = `${BASE}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}&endTime=${endTime}`
    const r = await fetch(url)
    if (!r.ok) break
    const j = await r.json()
    if (!j.length) break
    const rows = j.map((k) => ({ t: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], vol: +k[7] }))
    all = rows.concat(all)
    endTime = j[0][0] - 1
    if (j.length < limit) break
  }
  // дедуп
  const seen = new Set()
  return all.filter((x) => (seen.has(x.t) ? false : (seen.add(x.t), true)))
}

function sigmaAnnual(closes) {
  if (closes.length < 10) return NaN
  const rs = []
  for (let i = 1; i < closes.length; i++) rs.push(Math.log(closes[i] / closes[i - 1]))
  const mean = rs.reduce((a, b) => a + b, 0) / rs.length
  const v = rs.reduce((a, b) => a + (b - mean) ** 2, 0) / (rs.length - 1)
  return Math.sqrt(v) * Math.sqrt(365)
}

function driftAnnual(closes) {
  if (closes.length < 10) return NaN
  const rs = []
  for (let i = 1; i < closes.length; i++) rs.push(Math.log(closes[i] / closes[i - 1]))
  const mean = rs.reduce((a, b) => a + b, 0) / rs.length
  return mean * 365
}

// диапазон за период: max/min — насколько ушла цена
function rangeMultiple(closes) {
  const mx = Math.max(...closes)
  const mn = Math.min(...closes)
  return mx / mn
}

// доля времени, когда цена в пределах ±5% от СТАРТА периода
function timeInBandFromStart(closes, halfWidth) {
  const c0 = closes[0]
  let n = 0
  for (const c of closes) if (c >= c0 * (1 - halfWidth) && c <= c0 * (1 + halfWidth)) n++
  return n / closes.length
}

// средняя корреляция дневных доходностей
function corr(a, b) {
  const mapB = new Map(b.map((x) => [x.t, x.close]))
  const ra = []
  const rb = []
  for (let i = 1; i < a.length; i++) {
    const b1 = mapB.get(a[i - 1].t)
    const b2 = mapB.get(a[i].t)
    if (b1 === undefined || b2 === undefined) continue
    ra.push(Math.log(a[i].close / a[i - 1].close))
    rb.push(Math.log(b2 / b1))
  }
  if (ra.length < 20) return NaN
  const ma = ra.reduce((x, y) => x + y, 0) / ra.length
  const mb = rb.reduce((x, y) => x + y, 0) / rb.length
  let cov = 0, va = 0, vb = 0
  for (let i = 0; i < ra.length; i++) {
    cov += (ra[i] - ma) * (rb[i] - mb)
    va += (ra[i] - ma) ** 2
    vb += (rb[i] - mb) ** 2
  }
  return cov / Math.sqrt(va * vb)
}

// σ отношения A/B
function ratioSigma(a, b) {
  const mapB = new Map(b.map((x) => [x.t, x.close]))
  const ratios = []
  for (const x of a) {
    const bb = mapB.get(x.t)
    if (bb) ratios.push(x.close / bb)
  }
  return sigmaAnnual(ratios)
}

console.log('=== ЗАГРУЗКА С BINANCE (180 дней) ===')
console.log('')

const USD_PAIRS = ['BNBUSDT', 'BTCUSDT', 'ETHUSDT', 'CAKEUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'LINKUSDT', 'DOTUSDT', 'SOLUSDT', 'AVAXUSDT', 'ATOMUSDT', 'NEARUSDT', 'INJUSDT', 'TIAUSDT', 'SUIUSDT', 'APTUSDT', 'ARBUSDT', 'OPUSDT', 'MATICUSDT', 'TRXUSDT', 'LTCUSDT', 'BCHUSDT', 'ETCUSDT', 'FILUSDT', 'AAVEUSDT', 'UNIUSDT', 'SANDUSDT', 'GALAUSDT', 'APEUSDT']

const data = {}
for (const sym of USD_PAIRS) {
  try {
    const d = await history(sym, '1d', 2)
    if (d && d.length > 100) {
      data[sym.replace('USDT', '')] = d
      console.log(`  ${sym.padEnd(12)} ${d.length} дневных свечей, ${new Date(d[0].t).toISOString().slice(0, 10)} .. ${new Date(d[d.length - 1].t).toISOString().slice(0, 10)}`)
    }
  } catch {}
  await new Promise((r) => setTimeout(r, 40))
}

const bnb = data['BNB']
if (!bnb) {
  console.log('НЕТ ДАННЫХ ПО BNB — прерываю')
  process.exit(1)
}

console.log('')
console.log('=== 1. ВОЛАТИЛЬНОСТЬ, ТРЕНД, СВЯЗЬ С BNB ===')
console.log('')
console.log('  монета   σ/USD год   тренд/год   корр BNB   σ к WBNB   макс/мин')
const rows = []
for (const [name, d] of Object.entries(data)) {
  const closes = d.map((x) => x.close)
  const sig = sigmaAnnual(closes)
  const drift = driftAnnual(closes)
  const c = name === 'BNB' ? 1 : corr(d, bnb)
  const rs = name === 'BNB' ? 0 : ratioSigma(d, bnb)
  const rm = rangeMultiple(closes)
  rows.push({ name, sig, drift, corr: c, ratioSigma: rs, rm, closes, len: d.length })
  console.log(
    `  ${name.padEnd(6)}  ${(sig * 100).toFixed(0).padStart(5)}%     ${(drift * 100).toFixed(0).padStart(5)}%      ${(c * 100).toFixed(0).padStart(4)}%     ${(rs * 100).toFixed(0).padStart(4)}%     ${rm.toFixed(1)}x`
  )
}

console.log('')
console.log('  σ к WBNB — главная колонка для пула TOKEN/WBNB.')
console.log('  корр BNB — насколько монета ходит вместе с BNB.')
console.log('  макс/мин — насколько размах за 180 дней.')

console.log('')
console.log('=== 2. ГЛАВНОЕ: ВОЛАТИЛЬНОСТЬ УХУЖАЕТ ДОХОД ===')
console.log('')
console.log('  income/LVR = 8f/σ. Доход ∝ σ, потери ∝ σ². Итог падает с σ.')
console.log('  Считаю при ±5% (полная ширина 10%, E=40), $700, комиссия 0.05%:')
console.log('')
const FEE = 0.0005
const CAP = 700
const E = 40
console.log('  монета   σ/к WBNB   LVR/год    оборот безубыт./день   вердикт')
const byRatio = [...rows].filter((r) => r.name !== 'BNB' && !Number.isNaN(r.ratioSigma))
byRatio.sort((a, b) => a.ratioSigma - b.ratioSigma)
for (const r of byRatio) {
  const lvr = ((r.ratioSigma ** 2) / 8) * E * CAP
  const be = lvr / (FEE * 365)
  const verdict = be < 400 ? 'ХОРОШО' : be < 1200 ? 'средне' : 'плохо'
  console.log(
    `  ${r.name.padEnd(6)}  ${(r.ratioSigma * 100).toFixed(0).padStart(4)}%      $${lvr.toFixed(0).padStart(6)}    $${Math.round(be).toLocaleString().padStart(7)}              ${verdict}`
  )
}
console.log('')
console.log('  >>> ЛУЧШИЕ — монеты, которые ходят ВМЕСТЕ с BNB (низкий σ к WBNB).')
console.log('  >>> Это ровно то, что вы просили: волатильны к USD, стабильны к BNB.')

console.log('')
console.log('=== 3. ВРЕМЯ В ПОЛОСЕ ±5% ОТ СТАРТА ===')
console.log('')
console.log('  монета   время в ±5%   макс отклонение   вывод')
for (const r of [...rows].sort((a, b) => timeInBandFromStart(b.closes, 0.05) - timeInBandFromStart(a.closes, 0.05))) {
  const t = timeInBandFromStart(r.closes, 0.05)
  const mx = Math.max(...r.closes.map((c) => Math.abs(Math.log(c / r.closes[0]))))
  console.log(
    `  ${r.name.padEnd(6)}  ${(t * 100).toFixed(0).padStart(9)}%      ${(mx * 100).toFixed(0).padStart(5)}%          ${t > 0.5 ? 'держится' : t > 0.3 ? 'средне' : 'убегает'}`
  )
}
console.log('')
console.log('  ВАЖНО: это доля дней, когда цена была в ±5% от ЦЕНЫ ВХОДА.')
console.log('  Для статичной позиции это и есть время работы.')

console.log('')
console.log('=== 4. ИТОГОВЫЙ РЕЙТИНГ ДЛЯ ПУЛА TOKEN/WBNB, ±5% ===')
console.log('')
console.log('  Условия: σ к WBNB низкая (мало LVR), оборот есть, монета проверена.')
console.log('')
const scored = byRatio.map((r) => {
  const lvr = ((r.ratioSigma ** 2) / 8) * E * CAP
  const be = lvr / (FEE * 365)
  const timeIn = timeInBandFromStart(r.closes, 0.05)
  // меньше LVR и больше время в полосе = лучше
  const score = (1 / (be + 100)) * 1e4 * (0.3 + timeIn)
  return { ...r, lvr, be, timeIn, score }
})
scored.sort((a, b) => b.score - a.score)
console.log('  место  монета   σ к WBNB   LVR/год   оборот/день   время в ±5%')
scored.forEach((r, i) => {
  console.log(
    `  ${String(i + 1).padStart(4)}.  ${r.name.padEnd(6)}  ${(r.ratioSigma * 100).toFixed(0).padStart(4)}%      $${r.lvr.toFixed(0).padStart(5)}    $${Math.round(r.be).toLocaleString().padStart(6)}        ${(r.timeIn * 100).toFixed(0)}%`
  )
})

console.log('')
console.log('=== 5. ЧЕСТНЫЙ ОТВЕТ НА ВОПРОС ===')
console.log('')
console.log('  Вы просили: «волатильная, но не убегает».')
console.log('  По данным это ПРОТИВОРЕЧИЕ:')
console.log('     • волатильная => убегает из ±5% за дни;')
console.log('     • не убегает => низкая волатильность => мало объёма.')
console.log('')
console.log('  НО есть способ получить оба: ПУЛ К BNB, А НЕ К USDT.')
console.log('     Монета может быть волатильной к доллару и спокойной к BNB,')
console.log('     если она ходит вместе с BNB. Тогда:')
console.log('       • цена в USD гуляет => трейдеры торгуют => комиссии;')
console.log('       • цена в BNB стабильна => вы не вылетаете из ±5%.')
console.log('')
console.log('  ЛУЧШИЕ КАНДИДАТЫ ПО ДАННЫМ — см. рейтинг выше.')
console.log('  Но помните: чем ниже σ к BNB, тем МЕНЬШЕ и объём.')
console.log('  Идеала нет: придётся выбирать между временем в полосе и оборотом.')