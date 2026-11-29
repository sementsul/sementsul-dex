// ПРОВЕРКА ДВУХ ПОДОЗРИТЕЛЬНЫХ ДЕПЕГОВ из прошлого прогона:
//   FDUSD/USDT low $0.8726 на 2025-04-02 (-12.74%)
//   USDC/USDT  low $0.2000 на 2021-12-04 (-80.00%)
//
// USDC с -80% — почти наверняка БАГ данных (тонкая пара в начале торгов).
// FDUSD -12.7% — надо проверить: это реальный депег или спайк в одном
// тике на тонкой книге? Смотрю свечи вокруг даты и дневные объёмы.
const BASE = 'https://api.binance.com'

async function klinesAround(symbol, dateStr, days = 5) {
  const centre = new Date(dateStr + 'T00:00:00Z').getTime()
  const start = centre - days * 86400_000
  const r = await fetch(`${BASE}/api/v3/klines?symbol=${symbol}&interval=1d&startTime=${start}&endTime=${centre + days * 86400_000}&limit=50`)
  if (!r.ok) return []
  const j = await r.json()
  return j.map((k) => ({
    date: new Date(k[0]).toISOString().slice(0, 10),
    open: +k[1], high: +k[2], low: +k[3], close: +k[4], vol: +k[7], trades: +k[8],
  }))
}

console.log('=== FDUSD/USDT ВОКРУГ 2025-04-02 ===')
console.log('')
const f = await klinesAround('FDUSDUSDT', '2025-04-02', 4)
console.log('  дата         open     high     low      close    объём($)      сделок')
for (const k of f) {
  const mark = k.low < 0.95 ? '  <<< АНОМАЛИЯ' : ''
  console.log(
    `  ${k.date}   ${k.open.toFixed(4)}   ${k.high.toFixed(4)}   ${k.low.toFixed(4)}   ${k.close.toFixed(4)}   $${Math.round(k.vol).toLocaleString().padStart(12)}   ${String(k.trades).padStart(6)}${mark}`
  )
}
console.log('')
console.log('  Если low сильно ниже close И объём в тот день маленький —')
console.log('  это спайк на тонкой книге, а не реальный депег.')

console.log('')
console.log('=== USDC/USDT ВОКРУГ 2021-12-04 ===')
console.log('')
const u = await klinesAround('USDCUSDT', '2021-12-04', 4)
console.log('  дата         open     high     low      close    объём($)      сделок')
for (const k of u) {
  const mark = k.low < 0.5 ? '  <<< АНОМАЛИЯ' : ''
  console.log(
    `  ${k.date}   ${k.open.toFixed(4)}   ${k.high.toFixed(4)}   ${k.low.toFixed(4)}   ${k.close.toFixed(4)}   $${Math.round(k.vol).toLocaleString().padStart(12)}   ${String(k.trades).padStart(6)}${mark}`
  )
}

console.log('')
console.log('=== ПРОВЕРКА: РЕАЛЬНЫЕ ДЕПЕГИ ПО ДНЕВНЫМ ЗАКРЫТИЯМ ===')
console.log('')
console.log('  Смотрю не low (спайки), а CLOSE — реальную цену на конец дня.')
async function closes(symbol, pages = 4) {
  let all = []
  let end = Date.now()
  for (let p = 0; p < pages; p++) {
    const r = await fetch(`${BASE}/api/v3/klines?symbol=${symbol}&interval=1d&limit=1000&endTime=${end}`)
    if (!r.ok) break
    const j = await r.json()
    if (!j.length) break
    all = j.map((k) => ({ t: k[0], close: +k[4], low: +k[3], vol: +k[7] })).concat(all)
    end = j[0][0] - 1
    if (j.length < 1000) break
  }
  const s = new Set()
  return all.filter((x) => (s.has(x.t) ? false : (s.add(x.t), true)))
}

for (const [sym, label] of [['FDUSDUSDT', 'FDUSD'], ['USDCUSDT', 'USDC'], ['TUSDUSDT', 'TUSD']]) {
  const d = await closes(sym, 3)
  if (!d.length) continue
  const closesArr = d.map((x) => x.close)
  const minClose = Math.min(...closesArr)
  const minDay = d.find((x) => x.close === minClose)
  const below99 = d.filter((x) => x.close < 0.99)
  const below995 = d.filter((x) => x.close < 0.995)
  console.log(`  ${label} (${d.length} дней с ${new Date(d[0].t).toISOString().slice(0, 10)}):`)
  console.log(`     худший CLOSE: $${minClose.toFixed(4)} на ${new Date(minDay.t).toISOString().slice(0, 10)} (${((minClose - 1) * 100).toFixed(2)}%)`)
  console.log(`     дней с close<0.995: ${below995.length}   с close<0.99: ${below99.length}`)
  if (below995.length) {
    console.log(`     даты: ${below995.slice(0, 8).map((x) => new Date(x.t).toISOString().slice(0, 10)).join(', ')}${below995.length > 8 ? '...' : ''}`)
  }
}
console.log('')
console.log('=== ВЫВОД ===')
console.log('')
console.log('  Если по CLOSE депеги редки и неглубоки, значит low — это спайки,')
console.log('  и реальный риск меньше, чем показывал прошлый прогон.')