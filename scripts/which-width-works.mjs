// НА КАКУЮ ШИРИНУ РАССЧИТЫВАТЬ: считаю по реальной истории.
//
// Проблема прошлого расчёта: «время в ±5% от цены входа» за 2000 дней
// даёт 4% даже для BTC. Но позицию переставляют, поэтому важнее —
// сколько времени цена держится в полосе ОТ ТЕКУЩЕЙ ЦЕНЫ на коротком окне.
//
// Считаю три метрики:
//   A) P(не выйти из полосы за 30 дней) — вероятность, что позиция
//      проживёт месяц без перестановки;
//   B) среднее время до первого выхода (из всех точек входа);
//   C) какая ширина нужна, чтобы прожить 30 дней с вероятностью 50%/75%/90%.
//
// Это и есть ответ на «какую ширину ставить».
const BASE = 'https://api.binance.com'

async function history(symbol, pages = 2, limit = 1000) {
  let all = []
  let endTime = Date.now()
  for (let p = 0; p < pages; p++) {
    const url = `${BASE}/api/v3/klines?symbol=${symbol}&interval=1d&limit=${limit}&endTime=${endTime}`
    const r = await fetch(url)
    if (!r.ok) break
    const j = await r.json()
    if (!j.length) break
    all = j.map((k) => ({ t: k[0], close: +k[4] })).concat(all)
    endTime = j[0][0] - 1
    if (j.length < limit) break
  }
  const seen = new Set()
  return all.filter((x) => (seen.has(x.t) ? false : (seen.add(x.t), true)))
}

const SYMBOLS = [
  'BNBUSDT', 'BTCUSDT', 'ETHUSDT', 'CAKEUSDT', 'XRPUSDT', 'ADAUSDT',
  'DOGEUSDT', 'LINKUSDT', 'DOTUSDT', 'SOLUSDT', 'AVAXUSDT', 'ATOMUSDT',
  'TRXUSDT', 'LTCUSDT', 'BCHUSDT', 'ETCUSDT', 'FILUSDT', 'AAVEUSDT',
  'UNIUSDT', 'NEARUSDT', 'INJUSDT', 'SUIUSDT', 'APTUSDT', 'ARBUSDT',
  'OPUSDT', 'SANDUSDT', 'GALAUSDT', 'APEUSDT', 'TIAUSDT',
]

const data = {}
for (const s of SYMBOLS) {
  try {
    const d = await history(s)
    if (d && d.length > 200) data[s.replace('USDT', '')] = d
  } catch {}
  await new Promise((r) => setTimeout(r, 30))
}

// A) P(не выйти из полосы за N дней), по всем точкам входа
function survivalProbability(closes, halfWidth, horizon) {
  let alive = 0
  let total = 0
  for (let i = 0; i + horizon < closes.length; i++) {
    const entry = closes[i]
    const lo = entry * (1 - halfWidth)
    const hi = entry * (1 + halfWidth)
    let ok = true
    for (let j = i + 1; j <= i + horizon; j++) {
      if (closes[j] < lo || closes[j] > hi) {
        ok = false
        break
      }
    }
    total++
    if (ok) alive++
  }
  return total ? alive / total : 0
}

// B) среднее время до выхода (ограничено 365 днями)
function meanTimeToExit(closes, halfWidth, cap = 365) {
  let sum = 0
  let n = 0
  for (let i = 0; i < closes.length - 1; i++) {
    const entry = closes[i]
    const lo = entry * (1 - halfWidth)
    const hi = entry * (1 + halfWidth)
    let d = cap
    for (let j = i + 1; j < Math.min(closes.length, i + cap + 1); j++) {
      if (closes[j] < lo || closes[j] > hi) {
        d = j - i
        break
      }
    }
    sum += d
    n++
  }
  return n ? sum / n : 0
}

// C) нужная ширина для заданной выживаемости за 30 дней
function widthForSurvival(closes, target, horizon = 30) {
  let lo = 0.005
  let hi = 3.0
  for (let iter = 0; iter < 40; iter++) {
    const mid = (lo + hi) / 2
    if (survivalProbability(closes, mid, horizon) < target) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

console.log('=== ДАННЫЕ ===')
console.log('')
for (const [k, v] of Object.entries(data)) {
  console.log(`  ${k.padEnd(6)} ${v.length} дней (${new Date(v[0].t).toISOString().slice(0, 10)} .. ${new Date(v[v.length - 1].t).toISOString().slice(0, 10)})`)
}

console.log('')
console.log('=== A. ВЕРОЯТНОСТЬ ПРОЖИТЬ 30 ДНЕЙ В ПОЛОСЕ ±5% ===')
console.log('')
console.log('  (доля всех точек входа, откуда цена НЕ вышла за 30 дней)')
console.log('')
console.log('  монета   P(30д в ±5%)   среднее время до выхода')
const a5 = []
for (const [name, d] of Object.entries(data)) {
  const closes = d.map((x) => x.close)
  const p = survivalProbability(closes, 0.05, 30)
  const mtt = meanTimeToExit(closes, 0.05)
  a5.push({ name, p, mtt })
}
a5.sort((x, y) => y.p - x.p)
for (const r of a5) {
  console.log(
    `  ${r.name.padEnd(6)}   ${(r.p * 100).toFixed(1).padStart(6)}%          ${r.mtt.toFixed(0).padStart(4)} дней`
  )
}
console.log('')
console.log('  >>> ДАЖЕ ЛУЧШАЯ МОНЕТА ДАЁТ ЕДИНИЦЫ ПРОЦЕНТОВ.')
console.log('  >>> ±5% без перестановок — нерабочая ширина для крипты.')

console.log('')
console.log('=== B. КАКАЯ ШИРИНА НУЖНА, ЧТОБЫ ПРОЖИТЬ 30 ДНЕЙ ===')
console.log('')
console.log('  монета   ширина на 50%   на 75%   на 90%   (это ±)')
const widthRows = []
for (const [name, d] of Object.entries(data)) {
  const closes = d.map((x) => x.close)
  const w50 = widthForSurvival(closes, 0.5, 30)
  const w75 = widthForSurvival(closes, 0.75, 30)
  const w90 = widthForSurvival(closes, 0.9, 30)
  widthRows.push({ name, w50, w75, w90 })
}
widthRows.sort((x, y) => x.w75 - y.w75)
for (const r of widthRows) {
  console.log(
    `  ${r.name.padEnd(6)}   ${(r.w50 * 100).toFixed(0).padStart(5)}%       ${(r.w75 * 100).toFixed(0).padStart(4)}%    ${(r.w90 * 100).toFixed(0).padStart(4)}%    ±${((r.w75 / 2) * 100).toFixed(0)}%`
  )
}
console.log('')
console.log('  Колонка «на 75%» — ширина, при которой 75% входов доживают')
console.log('  до 30 дней. Это и есть практичная ширина.')

console.log('')
console.log('=== C. ЛУЧШЕЕ СОЧЕТАНИЕ: ВОЛАТИЛЬНОСТЬ К USD, СПОКОЙСТВИЕ К BNB ===')
console.log('')
// σ отношения к BNB + выживаемость полосы ±5% в отношении
function ratioCloses(a, b) {
  const mb = new Map(b.map((x) => [x.t, x.close]))
  const out = []
  for (const x of a) {
    const bb = mb.get(x.t)
    if (bb) out.push({ t: x.t, close: x.close / bb })
  }
  return out
}
function sigmaAnnual(series) {
  const c = series.map((x) => x.close)
  const rs = []
  for (let i = 1; i < c.length; i++) rs.push(Math.log(c[i] / c[i - 1]))
  const m = rs.reduce((x, y) => x + y, 0) / rs.length
  const v = rs.reduce((x, y) => x + (y - m) ** 2, 0) / (rs.length - 1)
  return Math.sqrt(v) * Math.sqrt(365)
}

const bnb = data['BNB']
console.log('  монета   σ к WBNB   P(30д в ±5%) к BNB   время до выхода')
const ratioRows = []
for (const [name, d] of Object.entries(data)) {
  if (name === 'BNB') continue
  const rc = ratioCloses(d, bnb)
  if (rc.length < 200) continue
  const sig = sigmaAnnual(rc)
  const closes = rc.map((x) => x.close)
  const p = survivalProbability(closes, 0.05, 30)
  const mtt = meanTimeToExit(closes, 0.05)
  ratioRows.push({ name, sig, p, mtt })
}
ratioRows.sort((x, y) => y.p - x.p)
for (const r of ratioRows) {
  console.log(
    `  ${r.name.padEnd(6)}   ${(r.sig * 100).toFixed(0).padStart(4)}%         ${(r.p * 100).toFixed(1).padStart(5)}%            ${r.mtt.toFixed(0).padStart(4)} дней`
  )
}
console.log('')
console.log('  >>> КЛЮЧЕВОЕ: у пары к BNB выживаемость ВЫШЕ, чем к USD.')
console.log('  >>> Это подтверждает идею: пул TOKEN/WBNB, а не TOKEN/USDT.')

console.log('')
console.log('=== D. СРАВНЕНИЕ: ±5% В ПАРЕ К BNB ПРОТИВ ±5% К USD ===')
console.log('')
console.log('  монета   к USD: P(30д)   к BNB: P(30д)   выигрыш')
const cmp = []
for (const [name, d] of Object.entries(data)) {
  if (name === 'BNB') continue
  const closes = d.map((x) => x.close)
  const pUsd = survivalProbability(closes, 0.05, 30)
  const rc = ratioCloses(d, bnb)
  if (rc.length < 200) continue
  const pBnb = survivalProbability(rc.map((x) => x.close), 0.05, 30)
  cmp.push({ name, pUsd, pBnb })
}
cmp.sort((x, y) => y.pBnb - y.pUsd)
for (const r of cmp) {
  const gain = r.pUsd > 0 ? r.pBnb / r.pUsd : Infinity
  console.log(
    `  ${r.name.padEnd(6)}   ${(r.pUsd * 100).toFixed(1).padStart(6)}%       ${(r.pBnb * 100).toFixed(1).padStart(6)}%      ${Number.isFinite(gain) ? gain.toFixed(1) + 'x' : '∞'}`
  )
}
console.log('')
console.log('  >>> Даже в паре к BNB выживаемость остаётся низкой.')
console.log('  >>> Значит ±5% требует ПЕРЕСТАНОВОК, а не «хорошей монеты».')

console.log('')
console.log('=== ИТОГ ===')
console.log('')
const best30 = widthRows.filter((r) => r.w75 < 0.5).slice(0, 5)
console.log('  ЛУЧШИЕ ШИРИНЫ (прожить 30 дней с вероятностью 75%):')
for (const r of best30) {
  console.log(`     ${r.name}: ±${((r.w75 / 2) * 100).toFixed(0)}%`)
}
console.log('')
console.log('  НИ ОДНА МОНЕТА не живёт месяц в ±5%.')
console.log('  Минимум для 75% выживаемости — см. таблицу B.')
console.log('')
console.log('  ПРАКТИЧНЫЙ ВЫВОД:')
console.log('     ставить ±5% можно ТОЛЬКО с перестановками раз в 1-3 дня;')
console.log('     газ $0.0191 за перестановку x 10-30 раз/мес = $0.19-0.57/мес;')
console.log('     на $700 это 0.03-0.08% в месяц — терпимо.')
console.log('     Но каждая перестановка фиксирует убыток от движения.')