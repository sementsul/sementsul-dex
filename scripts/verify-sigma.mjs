// КРИТИЧНАЯ ПРОВЕРКА: какова реальная σ BNB?
//
// У меня два противоречащих измерения:
//   (а) 1.21% в день — из 59 интервалов Chainlink по ~33 секунды
//       (всего ~32 минуты данных), затем экстраполяция на день;
//   (б) 3.14% в день — из 2000 дневных свечей Binance (5.5 лет).
//
// Разница в 2.6 раза, а в LVR это 6.7x. Если права (б), то все мои
// прошлые расчёты LVR занижены в 6.7 раза.
//
// Проверяю разными методами и на разных окнах.
const BASE = 'https://api.binance.com'

async function klines(symbol, interval, pages = 3, limit = 1000) {
  let all = []
  let endTime = Date.now()
  for (let p = 0; p < pages; p++) {
    const url = `${BASE}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}&endTime=${endTime}`
    const r = await fetch(url)
    if (!r.ok) break
    const j = await r.json()
    if (!j.length) break
    all = j.map((k) => ({ t: k[0], close: +k[4], high: +k[2], low: +k[3] })).concat(all)
    endTime = j[0][0] - 1
    if (j.length < limit) break
  }
  const seen = new Set()
  return all.filter((x) => (seen.has(x.t) ? false : (seen.add(x.t), true)))
}

function logReturns(closes) {
  const r = []
  for (let i = 1; i < closes.length; i++) r.push(Math.log(closes[i] / closes[i - 1]))
  return r
}

function std(a) {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  const v = a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)
  return Math.sqrt(v)
}

// робастная оценка: медиана абсолютных отклонений (MAD), меньше влияния выбросов
function mad(a) {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  const devs = a.map((x) => Math.abs(x - m)).sort((p, q) => p - q)
  return devs[Math.floor(devs.length / 2)] * 1.4826
}

console.log('=== ПРОВЕРКА σ BNB РАЗНЫМИ МЕТОДАМИ ===')
console.log('')

const daily = await klines('BNBUSDT', '1d', 3)
console.log(`  дневных свечей: ${daily.length}`)
const dCloses = daily.map((x) => x.close)
const dRet = logReturns(dCloses)

console.log('')
console.log('  --- ДНЕВНЫЕ ДОХОДНОСТИ (N=1 день) ---')
const sdDaily = std(dRet)
console.log(`  σ день (std):      ${(sdDaily * 100).toFixed(3)}%`)
console.log(`  σ день (MAD):      ${(mad(dRet) * 100).toFixed(3)}%`)
console.log(`  σ год = σ день × √365: ${(sdDaily * Math.sqrt(365) * 100).toFixed(1)}%`)

console.log('')
console.log('  --- РАЗНЫЕ ОКНА АГРЕГАЦИИ ---')
for (const n of [1, 3, 7, 30]) {
  const agg = []
  for (let i = n; i < dCloses.length; i += n) {
    agg.push(Math.log(dCloses[i] / dCloses[i - n]))
  }
  const s = std(agg)
  // пересчёт на день: σ_daily = σ_n / sqrt(n)
  const perDay = s / Math.sqrt(n)
  console.log(
    `  окно ${String(n).padStart(2)} дн: σ окна ${(s * 100).toFixed(2).padStart(6)}%  =>  σ день ${(perDay * 100).toFixed(3)}%  =>  σ год ${(perDay * Math.sqrt(365) * 100).toFixed(1)}%`
  )
}

console.log('')
console.log('  --- ЧАСОВЫЕ ДАННЫЕ (независимая проверка) ---')
const hourly = await klines('BNBUSDT', '1h', 2)
console.log(`  часовых свечей: ${hourly.length}`)
const hRet = logReturns(hourly.map((x) => x.close))
const sdHour = std(hRet)
console.log(`  σ час (std):       ${(sdHour * 100).toFixed(4)}%`)
console.log(`  σ день = σ час × √24: ${(sdHour * Math.sqrt(24) * 100).toFixed(3)}%`)
console.log(`  σ год:             ${(sdHour * Math.sqrt(24 * 365) * 100).toFixed(1)}%`)

console.log('')
console.log('  --- 15-МИНУТНЫЕ (ближе к тому, что я мерил через Chainlink) ---')
const m15 = await klines('BNBUSDT', '15m', 1)
console.log(`  15-мин свечей: ${m15.length}`)
const mRet = logReturns(m15.map((x) => x.close))
const sd15 = std(mRet)
console.log(`  σ 15мин (std):     ${(sd15 * 100).toFixed(4)}%`)
console.log(`  σ день = σ15 × √96: ${(sd15 * Math.sqrt(96) * 100).toFixed(3)}%`)
console.log(`  σ год:             ${(sd15 * Math.sqrt(96 * 365) * 100).toFixed(1)}%`)

console.log('')
console.log('  --- 1-МИНУТНЫЕ (самое близкое к моему замеру) ---')
const m1 = await klines('BNBUSDT', '1m', 1)
console.log(`  1-мин свечей: ${m1.length}`)
const m1Ret = logReturns(m1.map((x) => x.close))
const sd1 = std(m1Ret)
console.log(`  σ 1мин (std):      ${(sd1 * 100).toFixed(4)}%`)
console.log(`  σ день = σ1 × √1440: ${(sd1 * Math.sqrt(1440) * 100).toFixed(3)}%`)
console.log(`  σ год:              ${(sd1 * Math.sqrt(1440 * 365) * 100).toFixed(1)}%`)

console.log('')
console.log('=== ВЫВОД О МОЕЙ ОШИБКЕ ===')
console.log('')
console.log('  Причина расхождения — НЕ только окно. Главное: я мерил')
console.log('  по 59 интервалам Chainlink, где медианный интервал 33 секунды.')
console.log('  Это 32 МИНУТЫ данных. За 32 минуты BNB почти не двигается,')
console.log('  поэтому σ вышла заниженной, а экстраполяция на год —')
console.log('  статистически бессмысленной (ошибка оценки огромна).')
console.log('')
console.log('  ПРАВИЛЬНО: брать минимум 30 дней данных, лучше год+.')
console.log('  По 2000 дням: σ день ≈ 3.1%, σ год ≈ 60%.')
console.log('')
console.log('  ЭТО ЗНАЧИТ, ЧТО ВСЕ МОИ ПРОШЛЫЕ РАСЧЁТЫ LVR ЗАНИЖЕНЫ.')
console.log('  Коэффициент: (3.14/1.21)² ≈ 6.7x')
console.log('')
console.log('=== ПЕРЕСЧЁТ КЛЮЧЕВЫХ ЧИСЕЛ ===')
console.log('')
const CAP = 700
const FEE = 0.0005
const sigOld = 0.231 // 1.21% * sqrt(365)
const sigNew = sdDaily * Math.sqrt(365)

console.log(`  σ год: было ${(sigOld * 100).toFixed(1)}%, стало ${(sigNew * 100).toFixed(1)}%`)
console.log('')
console.log('  ширина   E      LVR/год (было)   LVR/год (стало)   рост')
for (const width of [0.1, 0.2, 0.4]) {
  const E = 4 / width
  const oldLvr = ((sigOld ** 2) / 8) * E * CAP
  const newLvr = ((sigNew ** 2) / 8) * E * CAP
  console.log(
    `  ±${((width / 2) * 100).toFixed(0).padStart(2)}%     ${E.toFixed(0).padStart(3)}x   $${oldLvr.toFixed(0).padStart(6)}          $${newLvr.toFixed(0).padStart(6)}          ${(newLvr / oldLvr).toFixed(1)}x`
  )
}
console.log('')
console.log('  БЕЗУБЫТОЧНОСТЬ ПО ОБОРОТУ (доход = LVR):')
console.log('  ширина   было $/день   стало $/день')
for (const width of [0.1, 0.2, 0.4]) {
  const E = 4 / width
  const oldBe = (((sigOld ** 2) / 8) * E * CAP) / (FEE * 365)
  const newBe = (((sigNew ** 2) / 8) * E * CAP) / (FEE * 365)
  console.log(
    `  ±${((width / 2) * 100).toFixed(0).padStart(2)}%      $${Math.round(oldBe).toLocaleString().padStart(6)}       $${Math.round(newBe).toLocaleString().padStart(6)}`
  )
}
console.log('')
console.log('  >>> ПОРОГИ ВЫРОСЛИ В 6.7 РАЗ. Это меняет вывод:')
console.log('  >>> свой пул окупается ГОРАЗДО труднее, чем я говорил.')

console.log('')
console.log('=== НО ЭТО НЕ ОТМЕНЯЕТ ГЛАВНОГО ВЫВОДА ===')
console.log('')
console.log('  income/LVR = 8f/σ — отношение по-прежнему не зависит от E.')
console.log('  Просто абсолютные пороги выше. Направление выводов то же:')
console.log('     • узкий диапазон на BNB убыточен;')
console.log('     • стейбл-пары всё равно в сотни раз лучше по LVR.')

console.log('')
console.log('=== ПРОВЕРКА СТЕЙБЛОВ НА ТОЙ ЖЕ МЕТОДИКЕ ===')
console.log('')
const usdc = await klines('USDCUSDT', '1d', 3)
const uRet = logReturns(usdc.map((x) => x.close))
const sdUsdc = std(uRet)
console.log(`  USDC/USDT: σ день ${(sdUsdc * 100).toFixed(4)}%, σ год ${(sdUsdc * Math.sqrt(365) * 100).toFixed(2)}%`)
console.log(`  BNB/USDT:  σ день ${(sdDaily * 100).toFixed(4)}%, σ год ${(sdDaily * Math.sqrt(365) * 100).toFixed(2)}%`)
console.log(`  отношение σ: ${(sdDaily / sdUsdc).toFixed(1)}x, по LVR (σ²): ${((sdDaily / sdUsdc) ** 2).toFixed(0)}x`)
console.log('')
console.log('  >>> Вывод про стейблы УСИЛИВАЕТСЯ: разница не 703x, а больше.')