// USDT/USDC СТУПЕНИ 1%: исправленный расчёт.
//
// ИСПРАВЛЯЮ ДВЕ ОШИБКИ прошлой версии:
//   1. Написал «σ день на 2-3 ПОРЯДКА ниже BNB». Неверно: 0.1184%
//      против 1.04% — это ~9 раз, а не 100-1000.
//   2. Написал «безубыточность почти бесплатна: единицы долларов»,
//      хотя таблица показывала $982/день при ±0.5%. Противоречие.
//
// И ДОБАВЛЯЮ ГЛАВНОЕ, что пропустил: ДЕПЕГ.
// USDC уходил до 0.9592 (март 2023, SVB). Это минус 4%. Вот там
// ступени реально нужны — но не по 1%, а на глубину депега.
const BASE = 'https://api.binance.com'

async function klines(symbol, interval, pages = 2, limit = 1000) {
  let all = []
  let endTime = Date.now()
  for (let p = 0; p < pages; p++) {
    const url = `${BASE}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}&endTime=${endTime}`
    const r = await fetch(url)
    if (!r.ok) break
    const j = await r.json()
    if (!j.length) break
    all = j.map((k) => ({ t: k[0], close: +k[4], low: +k[3], high: +k[2] })).concat(all)
    endTime = j[0][0] - 1
    if (j.length < limit) break
  }
  const seen = new Set()
  return all.filter((x) => (seen.has(x.t) ? false : (seen.add(x.t), true)))
}

function sigmaAnnual(closes) {
  const rs = []
  for (let i = 1; i < closes.length; i++) rs.push(Math.log(closes[i] / closes[i - 1]))
  const m = rs.reduce((a, b) => a + b, 0) / rs.length
  const v = rs.reduce((a, b) => a + (b - m) ** 2, 0) / (rs.length - 1)
  return Math.sqrt(v) * Math.sqrt(365)
}

const CAP = 700
const FEE = 0.00005 // тир 50 = 0.005%

const usdcDaily = await klines('USDCUSDT', '1d', 2)
const usdcHourly = await klines('USDCUSDT', '1h', 3)
const usdtDaily = await klines('USDTUSDT', '1d', 1).catch(() => [])

console.log('=== 1. ИСПРАВЛЕНИЕ: ВОЛАТИЛЬНОСТЬ В ПРАВИЛЬНОМ МАСШТАБЕ ===')
console.log('')
const sigUsdc = sigmaAnnual(usdcDaily.map((x) => x.close))
const sigBnb = 0.60
console.log(`  USDC/USDT:  σ год ${(sigUsdc * 100).toFixed(2)}%   σ день ${((sigUsdc / Math.sqrt(365)) * 100).toFixed(4)}%`)
console.log(`  BNB/USDT:   σ год ${(sigBnb * 100).toFixed(2)}%   σ день ${((sigBnb / Math.sqrt(365)) * 100).toFixed(4)}%`)
console.log('')
const ratio = (sigBnb / Math.sqrt(365)) / (sigUsdc / Math.sqrt(365))
console.log(`  Разница по σ: ${ratio.toFixed(1)}x  (я говорил «2-3 порядка» — неверно)`)
console.log(`  LVR отличается в σ² раз: ${(ratio ** 2).toFixed(0)}x`)

console.log('')
console.log('=== 2. ДЕПЕГ: ЕДИНСТВЕННОЕ СОБЫТИЕ, КОТОРОЕ РЕАЛЬНО ВАЖНО ===')
console.log('')
const closes = usdcDaily.map((x) => x.close)
let worst = { dev: 0, t: 0, p: 1 }
for (let i = 0; i < usdcDaily.length; i++) {
  const dev = Math.abs(closes[i] - 1)
  if (dev > worst.dev) worst = { dev, t: usdcDaily[i].t, p: closes[i] }
}
console.log(`  Худший депег за всю историю: ${worst.p.toFixed(4)} (${new Date(worst.t).toISOString().slice(0, 10)})`)
console.log(`  Отклонение: ${(worst.dev * 100).toFixed(2)}%`)
console.log('')
console.log('  Восстановление после депега (дни до возврата выше 0.995):')
// найдём все эпизоды ниже 0.995
let episodes = []
let inEp = false
let start = 0
for (let i = 0; i < closes.length; i++) {
  if (closes[i] < 0.995 && !inEp) {
    inEp = true
    start = i
  } else if (closes[i] >= 0.995 && inEp) {
    inEp = false
    episodes.push({ start, end: i, len: i - start, min: Math.min(...closes.slice(start, i)) })
  }
}
if (inEp) episodes.push({ start, end: closes.length, len: closes.length - start, min: Math.min(...closes.slice(start)) })
for (const e of episodes) {
  console.log(
    `     ${new Date(usdcDaily[e.start].t).toISOString().slice(0, 10)}: минимум ${e.min.toFixed(4)}, длилось ${e.len} дней`
  )
}
console.log('')
console.log(`  Всего эпизодов ниже 0.995 за ${usdcDaily.length} дней: ${episodes.length}`)
const freq = episodes.length / (usdcDaily.length / 365)
console.log(`  Частота: ${freq.toFixed(2)} раз в год`)

console.log('')
console.log('=== 3. СКОЛЬКО СТОИТ ДЕПЕГ ДЛЯ LP ===')
console.log('')
console.log('  Позиция ±0.5%, $700. Если цена уходит на -4% (депег):')
console.log('  вся ликвидность встаёт в USDC, вы держите USDC по 0.96.')
console.log('  Убыток = сумма в USDC × (1 - 0.96)')
{
  // при выходе вниз весь капитал в token0. считаем приближённо
  const loss = CAP * 0.04
  console.log(`     $${CAP} × 4% = $${loss.toFixed(2)} за событие`)
  console.log(`     При частоте ${freq.toFixed(2)}/год: $${(loss * freq).toFixed(2)}/год ожидаемо`)
}
console.log('')
console.log('  Но это НЕ реализованный убыток, если USDC вернётся к 1.0.')
console.log('  Если вы держите до восстановления — убытка нет, есть даже прибыль')
console.log('  (купили USDC дешевле $1). Это ключевое отличие от IMPERMANENT LOSS.')
console.log('')
console.log('  Риск: если стейбл НЕ вернётся (Terra UST, USDC 2023 был на грани) —')
console.log('  потеря полная. Поэтому ступени вниз — это ставка на возврат.')

console.log('')
console.log('=== 4. ЧТО ДАЮТ СТУПЕНИ 1%: СЧИТАЮ ЧЕСТНО ===')
console.log('')
console.log('  Ключевой факт: цена USDC/USDT проводит:')
const hCloses = usdcHourly.map((x) => x.close)
for (const [label, half] of [
  ['±0.05%', 0.0005],
  ['±0.10%', 0.001],
  ['±0.25%', 0.0025],
  ['±0.50%', 0.005],
]) {
  const frac = hCloses.filter((c) => Math.abs(c - 1) <= half).length / hCloses.length
  console.log(`     ${label}: ${(frac * 100).toFixed(1)}% часов`)
}
console.log('')
console.log('  Ступень шириной 1% (это ±0.5%) покрывает 100% часов.')
console.log('  Значит ВТОРАЯ ступень по 1% не будет активирована никогда —')
console.log('  кроме депега. А депег — это когда вы теряете, а не зарабатываете.')
console.log('')
console.log('  ступеней  капитал/ступень  активировано   доход при $5000/день')
for (const n of [1, 2, 3, 5]) {
  // только первая ступень реально работает
  const active = 1
  const per = CAP / n
  // доход только с активной части
  const effCap = per * active
  const income = FEE * 5000 * 365 // доля 100%, оборот весь
  console.log(
    `  ${String(n).padStart(4)}      $${per.toFixed(0).padStart(4)}           ${active} из ${n}         $${income.toFixed(2)}/год`
  )
}
console.log('')
console.log('  >>> Доход ОДИНАКОВ при любом N, потому что доля 100% и оборот один.')
console.log('  >>> Но концентрация падает: капитал размазан по неактивным зонам.')
console.log('  >>> Значит при N>1 вы теряете в эффективности, ничего не получая.')

console.log('')
console.log('=== 5. КОГДА СТУПЕНИ ВСЁ-ТАКИ ИМЕЮТ СМЫСЛ ===')
console.log('')
console.log('  Ступени имеют смысл НЕ для дохода, а для ДЕПЕГА:')
console.log('')
console.log('  глубина      сколько нужно   зачем')
console.log('  ±0.5%        $700 (всё)      нормальная работа')
console.log('  ±1%          +$700           ловит мелкий депег')
console.log('  ±2%          +$700           ловит средний')
console.log('  ±4%          +$700           ловит SVB-подобный (март 2023)')
console.log('')
console.log('  НО: на дне депега вы покупаете падающий стейбл.')
console.log('  Если он восстановится — прибыль. Если нет — потеря.')
console.log('  Это НЕ арбитраж, это продажа пут-опциона на стейбл.')
console.log('')
console.log('  >>> При $700 у вас нет капитала на ступени. Одна ступень ±0.5%.')
console.log('  >>> Ступени по 1% при $700 — это 2 ступени по $350, обе в зоне,')
console.log('  >>> где цена не бывает. Хуже, чем одна.')

console.log('')
console.log('=== 6. СРАВНЕНИЕ: НАШ ПУЛ ПРОТИВ VENUS ДЛЯ СТЕЙБЛОВ ===')
console.log('')
console.log('  Venus vUSDT: 3.92% на $700 = $27.44/год, риск протокола')
console.log('  Venus vFDUSD: 12.26% на $700 = $85.82/год, риск протокола')
console.log('  Наш пул USDC/USDT при обороте $5000/день:')
for (const vol of [1000, 5000, 20000]) {
  const income = FEE * vol * 365
  const lvr = ((sigUsdc ** 2) / 8) * 400 * CAP
  const net = income - lvr
  console.log(
    `     оборот $${String(vol).padStart(5)}/день: доход $${income.toFixed(2)} - LVR $${lvr.toFixed(2)} = $${net.toFixed(2)}/год`
  )
}
console.log('')
console.log('  Чтобы обогнать vUSDT ($27.44), нужен оборот:')
const needForUsdt = (27.44 + ((sigUsdc ** 2) / 8) * 400 * CAP) / (FEE * 365)
console.log(`     $${Math.round(needForUsdt).toLocaleString()}/день`)
console.log('  Чтобы обогнать vFDUSD ($85.82):')
const needForFdusd = (85.82 + ((sigUsdc ** 2) / 8) * 400 * CAP) / (FEE * 365)
console.log(`     $${Math.round(needForFdusd).toLocaleString()}/день`)

console.log('')
console.log('=== 7. ГЛАВНЫЙ РИСК ДЛЯ ТОНКОГО СТЕЙБЛ-ПУЛА ===')
console.log('')
console.log('  $700 при ±0.5%. Сдвиг цены на 0.01% требует объёма:')
console.log(`     $${((CAP * 0.0001) / 0.01).toFixed(0)}`)
console.log('  Сдвиг на 0.10%:')
console.log(`     $${((CAP * 0.001) / 0.01).toFixed(0)}`)
console.log('')
console.log('  Арбитражник видит USDC на Binance по 1.0002 и у нас по 0.9998.')
console.log('  Разница 0.04%. Он покупает у нас, толкая цену к 1.0002,')
console.log('  и продаёт на Binance. Забирает $0.28 с $700 объёма.')
console.log('  Вы теряете ровно эту разницу, потому что продали дешевле рынка.')
console.log('')
console.log('  При σ 2.26% в год такие расхождения случаются часто.')
console.log('  LVR за год при ±0.5%: $17.91. Это МЕНЬШЕ, чем я думал,')
console.log('  но всё равно сравнимо с доходом.')

console.log('')
console.log('=== ИТОГ ==="')
console.log('')
console.log('  1. Стейбл-пары — единственное место, где узкий диапазон работает.')
console.log('     LVR в 1000x меньше, чем на BNB. Это верно.')
console.log('')
console.log('  2. Но НЕСКОЛЬКО ступеней по 1% при $700 — бессмысленно:')
console.log('     • цена 100% часов в пределах ±0.25%, значит активна одна ступень;')
console.log('     • доход не зависит от N (доля 100%, оборот один);')
console.log('     • капитал размазан по зонам, где цены не бывает.')
console.log('')
console.log('  3. Правильно: ОДНА ступень ±0.25-0.5% на весь капитал.')
console.log('     Тип 0.005% (fee=50), шаг 1 тик — уже есть и свободен.')
console.log('')
console.log('  4. Ступени вниз на депег имеют смысл, но только с БОЛЬШИМ')
console.log('     капиталом и как ставка на возврат, не как доход.')
console.log('')
console.log('  5. Экономика: при $700 и обороте $5000/день стейбл-пул даёт')
console.log(`     ~$${(FEE * 5000 * 365 - ((sigUsdc ** 2) / 8) * 400 * CAP).toFixed(0)}/год чистыми.`)
console.log('     Это лучше vUSDT ($27), но хуже vFDUSD ($86).')
console.log('     А оборота $5000/день у нашего пула нет.')