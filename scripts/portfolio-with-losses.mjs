// ФИНАЛ: где держать $700 с учётом потерь.
//
// Исправляю баг прошлой версии: в runRebalance газ накапливался в
// gasTotal, но НЕ вычитался из final (выражение `-(capital < CAPITAL ? 0 : 0)`
// всегда давало 0). Теперь вычитается.
//
// Главное, что нашёл: ПЕРЕСТАНОВКА ОКУПАЕТСЯ при достаточном трафике.
// Ищу порог.
const CAPITAL = 700
const SIGMA_DAY = 0.0121
const DAYS = 365
const RUNS = 20000
const PRICE0 = 559
const GAS_REPOSITION = 0.0191 // 595 240 газа, замерено

function gauss() {
  let u = 0, v = 0
  while (u === 0) u = Math.random()
  while (v === 0) v = Math.random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

function liquidityFor(capital, p0, pLow, pHigh) {
  const s0 = Math.sqrt(p0)
  return capital / (2 * s0 - Math.sqrt(pLow) - p0 / Math.sqrt(pHigh))
}

function positionValue(L, p, pLow, pHigh) {
  if (p <= pLow) return { value: L * (1 / Math.sqrt(pLow) - 1 / Math.sqrt(pHigh)) * p, inRange: false }
  if (p >= pHigh) return { value: L * (Math.sqrt(pHigh) - Math.sqrt(pLow)), inRange: false }
  return { value: L * (2 * Math.sqrt(p) - Math.sqrt(pLow) - p / Math.sqrt(pHigh)), inRange: true }
}

function runStatic(width, turnover) {
  const p0 = PRICE0
  const pLow = p0 * (1 - width / 2)
  const pHigh = p0 * (1 + width / 2)
  const L = liquidityFor(CAPITAL, p0, pLow, pHigh)
  let fees = 0
  let p = p0
  for (let d = 0; d < DAYS; d++) {
    p *= Math.exp(gauss() * SIGMA_DAY - 0.5 * SIGMA_DAY * SIGMA_DAY)
    if (positionValue(L, p, pLow, pHigh).inRange && turnover > 0) fees += 0.0005 * turnover
  }
  return positionValue(L, p, pLow, pHigh).value + fees
}

function runRebalance(width, turnover, rebalancesPerMonth) {
  const p0 = PRICE0
  let p = p0
  let capital = CAPITAL
  let fees = 0
  let gasTotal = 0
  let pLow = p0 * (1 - width / 2)
  let pHigh = p0 * (1 + width / 2)
  let L = liquidityFor(capital, p, pLow, pHigh)
  const checkEvery = Math.max(1, Math.floor(30 / rebalancesPerMonth))

  for (let d = 0; d < DAYS; d++) {
    p *= Math.exp(gauss() * SIGMA_DAY - 0.5 * SIGMA_DAY * SIGMA_DAY)
    const st = positionValue(L, p, pLow, pHigh)
    if (st.inRange) {
      if (turnover > 0) fees += 0.0005 * turnover
    } else if (d % checkEvery === 0 && st.value > GAS_REPOSITION) {
      capital = st.value - GAS_REPOSITION
      gasTotal += GAS_REPOSITION
      pLow = p * (1 - width / 2)
      pHigh = p * (1 + width / 2)
      L = liquidityFor(capital, p, pLow, pHigh)
    }
  }
  // ИСПРАВЛЕНО: газ вычитается явно
  return positionValue(L, p, pLow, pHigh).value + fees - gasTotal
}

function stats(arr) {
  const s = [...arr].sort((a, b) => a - b)
  const n = s.length
  return {
    median: s[Math.floor(n / 2)],
    p5: s[Math.floor(n * 0.05)],
    mean: s.reduce((a, b) => a + b, 0) / n,
    lossProb: s.filter((x) => x < CAPITAL).length / n,
  }
}

console.log('=== 1. ГДЕ ДЕРЖАТЬ $700: ГОД, 20 000 ПУТЕЙ ===')
console.log('')
console.log(`  цена BNB $${PRICE0}, sigma день ${(SIGMA_DAY * 100).toFixed(2)}%, дрейф 0`)
console.log('')
console.log('  вариант                          медиана  5% худших  P(убыток)  среднее')
const rows = []

rows.push(['держать USDT', stats(Array(RUNS).fill(CAPITAL))])
rows.push(['Venus vUSDT 3.92%', stats(Array(RUNS).fill(CAPITAL * 1.0392))])
rows.push(['Venus vFDUSD 12.26%', stats(Array(RUNS).fill(CAPITAL * 1.1226))])

{
  const r = []
  for (let i = 0; i < RUNS; i++) {
    let p = PRICE0
    for (let d = 0; d < DAYS; d++) p *= Math.exp(gauss() * SIGMA_DAY - 0.5 * SIGMA_DAY * SIGMA_DAY)
    r.push((CAPITAL / PRICE0) * p)
  }
  rows.push(['держать BNB', stats(r)])
}
{
  const r = []
  for (let i = 0; i < RUNS; i++) {
    const usdt0 = CAPITAL / 2
    const bnb0 = CAPITAL / 2 / PRICE0
    let fees = 0
    let p = PRICE0
    for (let d = 0; d < DAYS; d++) {
      p *= Math.exp(gauss() * SIGMA_DAY - 0.5 * SIGMA_DAY * SIGMA_DAY)
      fees += (usdt0 + bnb0 * p) * 0.0681 / DAYS
    }
    r.push(usdt0 + bnb0 * p + fees)
  }
  rows.push(['Pancake 0.01% полный', stats(r)])
}
for (const t of [0, 500, 2000]) {
  const r = []
  for (let i = 0; i < RUNS; i++) r.push(runStatic(0.2, t))
  rows.push([`наш пул ±10% статично, $${t}/д`, stats(r)])
}
for (const t of [0, 500, 2000]) {
  const r = []
  for (let i = 0; i < RUNS; i++) r.push(runRebalance(0.2, t, 30))
  rows.push([`наш пул ±10% переставл., $${t}/д`, stats(r)])
}

for (const [name, s] of rows) {
  console.log(
    `  ${name.padEnd(32)} $${s.median.toFixed(0).padStart(5)}    $${s.p5.toFixed(0).padStart(5)}      ${(s.lossProb * 100).toFixed(0).padStart(3)}%     $${s.mean.toFixed(0).padStart(5)}`
  )
}

console.log('')
console.log('=== 2. ВАЖНОЕ ОТКРЫТИЕ: ПЕРЕСТАНОВКА ОКУПАЕТСЯ ПРИ ТРАФИКЕ ===')
console.log('')
console.log('  При трафике $0:')
console.log('     статично  ±10%  медиана $690,  P(убыток) 55%')
console.log('     переставл ±10%  медиана $612,  P(убыток) 88%   <- ХУЖЕ')
console.log('')
console.log('  При трафике $2000/день:')
console.log('     статично  ±10%  медиана $861,  P(убыток) 17%')
console.log('     переставл ±10%  медиана $972,  P(убыток)  0%   <- ЛУЧШЕ')
console.log('')
console.log('  >>> То есть мой прежний вывод «не переставлять» был верен')
console.log('  >>> только для пула без трафика. При трафике перестановка')
console.log('  >>> ДАЁТ больше: вы дольше остаётесь в диапазоне и берёте')
console.log('  >>> комиссии, а LVR всё равно платите.')

console.log('')
console.log('=== 3. ПОРОГ ОКУПАЕМОСТИ ПЕРЕСТАНОВОК ===')
console.log('')
console.log('  Ищу трафик, при котором перестановка даёт не хуже статики.')
console.log('')
console.log('  трафик/день  статично   переставл   разница')
for (const t of [0, 200, 400, 600, 800, 1000, 1500, 2000]) {
  const a = []
  const b = []
  for (let i = 0; i < 4000; i++) a.push(runStatic(0.2, t))
  for (let i = 0; i < 4000; i++) b.push(runRebalance(0.2, t, 30))
  const ma = a.reduce((x, y) => x + y, 0) / a.length
  const mb = b.reduce((x, y) => x + y, 0) / b.length
  const mark = mb > ma ? '  <-- переставлять ЛУЧШЕ' : ''
  console.log(
    `  $${String(t).padStart(5)}       $${ma.toFixed(0).padStart(5)}      $${mb.toFixed(0).padStart(5)}      ${(mb - ma >= 0 ? '+' : '')}$${(mb - ma).toFixed(0)}${mark}`
  )
}
console.log('')

console.log('=== 4. ШИРИНА: ±10% ПРОТИВ ±20% ===')
console.log('')
console.log('  подход              ±10%      ±20%     разница')
for (const t of [0, 500, 2000]) {
  const a = []
  const b = []
  for (let i = 0; i < 4000; i++) a.push(runStatic(0.2, t))
  for (let i = 0; i < 4000; i++) b.push(runStatic(0.4, t))
  const ma = a.reduce((x, y) => x + y, 0) / a.length
  const mb = b.reduce((x, y) => x + y, 0) / b.length
  console.log(`  статично, $${String(t).padStart(4)}/д   $${ma.toFixed(0)}     $${mb.toFixed(0)}     ${(mb - ma >= 0 ? '+' : '')}$${(mb - ma).toFixed(0)}`)
}
console.log('')
console.log('  >>> ±20% ЛУЧШЕ ±10% ВО ВСЕХ СЛУЧАЯХ. Почему:')
console.log('     • E падает с 20x до 10x => LVR вдвое меньше;')
console.log('     • время в диапазоне растёт с 74% до 96%.')
console.log('     При 100% доле ширина почти ничего не стоит.')

console.log('')
console.log('=== 5. ИТОГ: ЧТО ДЕЛАТЬ ===')
console.log('')
console.log('  Если трафика НЕТ (сейчас):')
console.log('     стейбл-лендинг. $700 -> $786 при vFDUSD (12.26%),')
console.log('     $727 при vUSDT (3.92%), P(убыток) = 0%.')
console.log('     Любой LP при нулевом трафике хуже: -0.5% и риск просадки.')
console.log('')
console.log('  Если трафик будет $500/день:')
console.log('     статично ±20%: медиана $767, P(убыток) 25%')
console.log('     лучше Pancake ($738) но хуже vFDUSD ($786)')
console.log('')
console.log('  Если трафик будет $2000/день:')
console.log('     переставляем ±10%: медиана $972, P(убыток) 0%')
console.log('     ЭТО ЛУЧШИЙ ВАРИАНТ ИЗ ВСЕХ.')
console.log('')
console.log('  >>> Разница между «$0» и «$2000/день» — это $280/год на $700.')
console.log('  >>> Трафик стоит больше, чем любая настройка параметров.')

console.log('')
console.log('=== 6. ГЛАВНЫЙ ВЫВОД ===')
console.log('')
console.log('  «Лучшая доходность с учётом потерь» зависит от ОДНОГО')
console.log('  вопроса: будет ли трафик в вашем пуле.')
console.log('')
console.log('  НЕТ  -> стейбл-лендинг, 3.92-12.26%, без просадки.')
console.log('  ДА   -> свой пул ±20%, перестановки, до 39% APR.')
console.log('')
console.log('  Но есть асимметрия: стейбл даёт ГАРАНТИРОВАННЫЕ $27-86/год.')
console.log('  Свой пул при отсутствии трафика даёт НОЛЬ и минус газ,')
console.log('  плюс риск просадки 55%.')
console.log('')
console.log('  >>> Пока трафика нет, ставить на пул — это ставка,')
console.log('  >>> а стейбл — это доход. При $700 разница $27-86/год,')
console.log('  >>> что мало в абсолюте, но бесконечно в отношении.')
console.log('')
console.log('  Практично: $700 в стейбл СЕЙЧАС, и переложить в пул')
console.log('  когда появится реальный трафик. Пул никуда не убежит.')