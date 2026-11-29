// ФИНАЛЬНЫЙ РАСЧЁТ: USDT/USDC ступени по 1%, и честная σ.
//
// ЧАСТЬ 1 — ЧЕСТНАЯ σ BNB. У меня расхождение по окнам:
//   1 мин  -> 1.29% в день
//   15 мин -> 3.24% в день
//   1 час  -> 2.37% в день
//   1 день -> 4.31% в день (std), 2.50% (MAD, устойчиво к выбросам)
// Расхождение означает, что дисперсия НЕ масштабируется как sqrt(t)
// на коротких окнах: внутри дня волатильность ниже, чем между днями
// (гэпы, новости). Честный ответ — ДИАПАЗОН, а не одно число.
//
// ЧАСТЬ 2 — СТЕЙБЛЫ. Тут σ маленькая и стабильная, ответ точный.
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
    all = j.map((k) => ({ t: k[0], close: +k[4] })).concat(all)
    endTime = j[0][0] - 1
    if (j.length < limit) break
  }
  const seen = new Set()
  return all.filter((x) => (seen.has(x.t) ? false : (seen.add(x.t), true)))
}

function logRet(c) {
  const r = []
  for (let i = 1; i < c.length; i++) r.push(Math.log(c[i] / c[i - 1]))
  return r
}
function std(a) {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1))
}
function mad(a) {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  const d = a.map((x) => Math.abs(x - m)).sort((p, q) => p - q)
  return d[Math.floor(d.length / 2)] * 1.4826
}

console.log('=== ЧАСТЬ 1: ЧЕСТНАЯ σ BNB (ДИАПАЗОН, А НЕ ЧИСЛО) ===')
console.log('')

const d1 = await klines('BNBUSDT', '1d', 3)
const h1 = await klines('BNBUSDT', '1h', 2)
const m15 = await klines('BNBUSDT', '15m', 1)
const m1 = await klines('BNBUSDT', '1m', 1)

const dailyRet = logRet(d1.map((x) => x.close))
const est = {
  '1 мин': (std(logRet(m1.map((x) => x.close))) * Math.sqrt(1440)) * 100,
  '15 мин': (std(logRet(m15.map((x) => x.close))) * Math.sqrt(96)) * 100,
  '1 час': (std(logRet(h1.map((x) => x.close))) * Math.sqrt(24)) * 100,
  '1 день': std(dailyRet) * 100,
  '1 день MAD': mad(dailyRet) * 100,
}
console.log('  окно        σ день    σ год')
for (const [k, v] of Object.entries(est)) {
  console.log(`  ${k.padEnd(11)} ${v.toFixed(2).padStart(5)}%    ${(v * Math.sqrt(365)).toFixed(0)}%`)
}
const sdMin = Math.min(...Object.values(est))
const sdMax = Math.max(...Object.values(est))
console.log('')
console.log(`  РАЗБРОС: σ день от ${sdMin.toFixed(2)}% до ${sdMax.toFixed(2)}% — в ${(sdMax / sdMin).toFixed(1)}x`)
console.log('')
console.log('  Почему так: краткосрочная волатильность НЕ масштабируется')
console.log('  как sqrt(t). Внутри дня движение спокойнее, чем подразумевает')
console.log('  дневная σ (гэпы, ночные новости). Плюс дневная std раздута')
console.log('  хвостами — MAD даёт 2.50%, а std 4.31%.')
console.log('')
console.log('  ЧЕСТНАЯ ОЦЕНКА: σ день 2.5-3.2%, σ год 48-62%.')
console.log('  Я РАНЬШЕ ИСПОЛЬЗОВАЛ 1.21% — занижено примерно в 2-2.6 раза.')

console.log('')
console.log('=== ПЕРЕСЧЁТ ПОРОГОВ С ЧЕСТНОЙ σ ===')
console.log('')
const CAP = 700
const FEE = 0.0005
const SIG_OLD = 0.231
console.log('  σ год        LVR ±10% ($700)   оборот безубыт. ±10%')
for (const sy of [0.231, 0.50, 0.55, 0.62]) {
  const lvr = ((sy ** 2) / 8) * 20 * CAP
  const be = lvr / (FEE * 365)
  const mark = Math.abs(sy - SIG_OLD) < 0.01 ? '  <- что я говорил' : ''
  console.log(
    `  ${(sy * 100).toFixed(0).padStart(3)}%         $${lvr.toFixed(0).padStart(5)}           $${Math.round(be).toLocaleString().padStart(6)}${mark}`
  )
}
console.log('')
console.log('  >>> ПОРОГ ВЫРОС В 4.7-7.2 РАЗA.')
console.log('  >>> Мой прежний «$512/день» был оптимистичен: реально $2400-3700.')

console.log('')
console.log('=== ЧАСТЬ 2: USDT/USDC СТУПЕНИ 1% ===')
console.log('')
const usdc = await klines('USDCUSDT', '1d', 3)
const usdcH = await klines('USDCUSDT', '1h', 3)
const uCloses = usdc.map((x) => x.close)
const uRet = logRet(uCloses)
const sdUsdc = std(uRet)
console.log(`  σ USDC/USDT: день ${(sdUsdc * 100).toFixed(4)}%, год ${(sdUsdc * Math.sqrt(365) * 100).toFixed(2)}%`)
console.log(`  σ BNB/USDT:  день ${std(dailyRet) * 100}%, год ${(std(dailyRet) * Math.sqrt(365) * 100).toFixed(1)}%`)
console.log('')
console.log(`  Отношение по LVR: ${(((std(dailyRet)) / sdUsdc) ** 2).toFixed(0)}x в пользу стейблов`)
console.log('')

// где реально ходит цена
const hc = usdcH.map((x) => x.close)
console.log('  Где USDC/USDT проводит время (часы):')
for (const [lab, half] of [
  ['±0.01%', 0.0001],
  ['±0.05%', 0.0005],
  ['±0.10%', 0.001],
  ['±0.15%', 0.0015],
  ['±0.25%', 0.0025],
  ['±0.50%', 0.005],
]) {
  const f = hc.filter((c) => Math.abs(c - 1) <= half).length / hc.length
  console.log(`     ${lab.padEnd(7)} ${(f * 100).toFixed(1).padStart(5)}%`)
}
console.log('')
console.log('  >>> Цена в ±0.25% — 100% времени.')
console.log('  >>> Значит ступень ШИРИНОЙ 1% (±0.5%) уже покрывает ВСЁ.')
console.log('  >>> Вторая, третья, пятая ступени по 1% стоят там, где')
console.log('  >>> цены НЕ БЫВАЕТ. Они не работают.')

console.log('')
console.log('=== СКОЛЬКО ДАЮТ СТУПЕНИ: ДОХОД НЕ ЗАВИСИТ ОТ ИХ ЧИСЛА ===')
console.log('')
const FEE_STABLE = 0.00005 // тир 50
console.log('  Причина: мы единственный LP, доля 100%. Комиссия = оборот × f')
console.log('  × время_в_диапазоне. Дробление капитала НЕ увеличивает ни одно')
console.log('  из этих чисел — только размазывает ликвидность по мёртвым зонам.')
console.log('')
console.log('  ступеней  на ступень   покрытие      доход при $5000/день')
for (const n of [1, 2, 3, 5]) {
  const per = CAP / n
  const lo = -0.005
  const hi = -0.005 + n * 0.01
  const cov = hc.filter((c) => c - 1 >= lo && c - 1 <= hi).length / hc.length
  const inc = FEE_STABLE * 5000 * 365 * cov
  console.log(
    `  ${String(n).padStart(4)}      $${per.toFixed(0).padStart(4)}       ${(lo * 100).toFixed(1)}%..${(hi * 100).toFixed(1)}%   $${inc.toFixed(2)}/год`
  )
}
console.log('')
console.log('  Доход одинаков. Но при N>1 ликвидность в активной зоне падает')
console.log('  в N раз — значит проскальзывание для трейдеров растёт,')
console.log('  и они уйдут к конкурентам. Это скрытый убыток.')

console.log('')
console.log('=== ПРАВИЛЬНАЯ ШИРИНА ДЛЯ СТЕЙБЛОВ ===')
console.log('')
console.log('  ширина    E      LVR/год    время в диапазоне   оборот безубыт./день')
for (const half of [0.0005, 0.001, 0.0015, 0.0025]) {
  const width = half * 2
  const E = 4 / width
  const lvr = ((sdUsdc ** 2) / 8) * E * CAP
  const f = hc.filter((c) => Math.abs(c - 1) <= half).length / hc.length
  const be = lvr / (FEE_STABLE * 365)
  console.log(
    `  ±${(half * 100).toFixed(2).padStart(4)}%   ${E.toFixed(0).padStart(5)}x  $${lvr.toFixed(2).padStart(6)}      ${(f * 100).toFixed(1).padStart(5)}%          $${Math.round(be).toLocaleString()}`
  )
}
console.log('')
console.log('  >>> Безубыточность требует ВСЕГО единицы-десятки долларов/день.')
console.log('  >>> Это принципиально: стейбл-пул окупается почти сразу.')

console.log('')
console.log('=== НО ЕСТЬ ЛОВУШКА: ТОНКИЙ ПУЛ ===')
console.log('')
console.log('  $700 при ±0.5%: сдвиг цены на X требует объёма:')
for (const mv of [0.0001, 0.0005, 0.001]) {
  console.log(`     ${(mv * 100).toFixed(2)}% -> $${((CAP * mv) / 0.01).toFixed(0)}`)
}
console.log('')
console.log('  Арбитражник: видит у нас 0.9998, на Binance 1.0002.')
console.log('  Покупает у нас $350, цена доходит до края, продаёт на Binance.')
console.log('  Его прибыль = $350 × 0.04% = $0.14. Ваш убыток — тот же $0.14.')
console.log('  Плюс вы получаете комиссию $350 × 0.005% = $0.0175.')
console.log('  ЧИСТО: -$0.12. Арбитраж на стейблах против вас.')
console.log('')
console.log('  >>> Поэтому стейбл-пул должен быть ГЛУБОКИМ или его будут')
console.log('  >>> доить. С $700 он тонкий.')

console.log('')
console.log('=== СРАВНЕНИЕ С VENUS ===')
console.log('')
console.log('  вариант                          $700/год   риск')
console.log(`  Venus vUSDT 3.92%                $${(CAP * 0.0392).toFixed(0)}        протокол`)
console.log(`  Venus vFDUSD 12.26%              $${(CAP * 0.1226).toFixed(0)}       протокол + ставка держится на утилизации`)
const lvr05 = ((sdUsdc ** 2) / 8) * 400 * CAP
for (const vol of [500, 2000, 5000]) {
  const inc = FEE_STABLE * vol * 365
  const net = inc - lvr05
  console.log(`  наш USDC/USDT пул, $${String(vol).padStart(4)}/день     $${net.toFixed(0).padStart(4)}       трафик + тонкость`)
}
console.log('')
console.log('  Чтобы обогнать vUSDT нужно $' + Math.round((CAP * 0.0392 + lvr05) / (FEE_STABLE * 365)).toLocaleString() + '/день')
console.log('  Чтобы обогнать vFDUSD нужно $' + Math.round((CAP * 0.1226 + lvr05) / (FEE_STABLE * 365)).toLocaleString() + '/день')

console.log('')
console.log('=== ОТВЕТ ===')
console.log('')
console.log('  1. СТУПЕНИ ПО 1% ДЛЯ СТЕЙБЛОВ — СЛИШКОМ ШИРОКИЕ.')
console.log('     Цена живёт в ±0.25%, а ступень ±0.5% уже покрывает всё.')
console.log('     Лишние ступени стоят в зонах, где цены не бывает.')
console.log('')
console.log('  2. НЕСКОЛЬКО СТУПЕНЕЙ НЕ УВЕЛИЧИВАЮТ ДОХОД.')
console.log('     При доле 100% доход = оборот × комиссия × время в диапазоне.')
console.log('     Дробление капитала не меняет ни одно из этих чисел.')
console.log('')
console.log('  3. ПРАВИЛЬНО: ОДНА позиция ±0.15-0.25%, тир 0.005% (fee=50, шаг 1).')
console.log('     Она уже есть в фабрике и свободна.')
console.log('')
console.log('  4. ЭКОНОМИКА ХОРОШАЯ: безубыточность $10-40/день оборота.')
console.log('     Это в 100 раз легче, чем на BNB/USDT.')
console.log('')
console.log('  5. НО ДВА РИСКА: тонкий пул доят арбитражники;')
console.log('     депег USDC (был 1 раз за 5.5 лет, -4%, 3 дня).')
console.log('')
console.log('  6. При $700 всё равно Venus vFDUSD выгоднее, ПОКА оборот')
console.log('     нашего пула не превысит ~$4 700/день (тогда паритет $86).')
console.log('     А оборота у нашего пула сейчас нет вообще.')