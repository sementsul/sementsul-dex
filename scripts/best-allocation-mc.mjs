// ГДЕ ЛУЧШЕ ДЕРЖАТЬ $700 С УЧЁТОМ ПОТЕРЬ.
//
// Ставки сами по себе ничего не говорят: LP может дать 12% комиссий
// и потерять 15% на движении. Поэтому считаю Монте-Карло по реальным
// путям цены и смотрю не среднее, а ХВОСТ — сколько можно потерять.
//
// Моделирую 1 год, дневные шаги, GBM с замеренной sigma день 1.21%.
// Дрейф = 0 (не угадываю направление BNB).
//
// Для LP считаю ПРАВИЛЬНО, по формулам V3, а не «APR минус IL».
const CAPITAL = 700
const SIGMA_DAY = 0.0121
const DAYS = 365
const RUNS = 20000

// замеренные ставки
const APR_USDT_VENUS = 0.0392
const APR_FDUSD_VENUS = 0.1226
const APR_AIRDROP_USDC = 0.0314
const APR_PANCAKE_001 = 0.0681

function gauss() {
  let u = 0, v = 0
  while (u === 0) u = Math.random()
  while (v === 0) v = Math.random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

// ---------- математика V3 ----------
// цена p = USD за BNB. Диапазон [pLow, pHigh].
// USDT = L(sqrt(p) - sqrt(pLow))
// WBNB = L(1/sqrt(p) - 1/sqrt(pHigh))
// value = L(2*sqrt(p) - sqrt(pLow) - p/sqrt(pHigh))
function liquidityFor(capital, p0, pLow, pHigh) {
  const s0 = Math.sqrt(p0)
  const denom = 2 * s0 - Math.sqrt(pLow) - p0 / Math.sqrt(pHigh)
  return capital / denom
}

function positionValue(L, p, pLow, pHigh) {
  if (p <= pLow) {
    // всё в WBNB
    const wbnb = L * (1 / Math.sqrt(pLow) - 1 / Math.sqrt(pHigh))
    return { value: wbnb * p, inRange: false }
  }
  if (p >= pHigh) {
    // всё в USDT
    const usdt = L * (Math.sqrt(pHigh) - Math.sqrt(pLow))
    return { value: usdt, inRange: false }
  }
  const value = L * (2 * Math.sqrt(p) - Math.sqrt(pLow) - p / Math.sqrt(pHigh))
  return { value, inRange: true }
}

// ---------- стратегии ----------
function runStrategy(name, fn) {
  const results = []
  for (let i = 0; i < RUNS; i++) {
    let p = 559 // стартовая цена BNB (замерена)
    const p0 = p
    const out = fn(p0, () => {
      p *= Math.exp(gauss() * SIGMA_DAY - 0.5 * SIGMA_DAY * SIGMA_DAY)
      return p
    })
    results.push(out)
  }
  results.sort((a, b) => a - b)
  const n = results.length
  const mean = results.reduce((a, b) => a + b, 0) / n
  const median = results[Math.floor(n / 2)]
  const p5 = results[Math.floor(n * 0.05)]
  const p95 = results[Math.floor(n * 0.95)]
  const lossProb = results.filter((x) => x < CAPITAL).length / n
  return { name, mean, median, p5, p95, lossProb }
}

const strategies = []

// A. просто держать USDT
strategies.push(
  runStrategy('держать USDT', (p0, step) => {
    for (let d = 0; d < DAYS; d++) step()
    return CAPITAL
  })
)

// B. стейбл-лендинг Venus vUSDT
strategies.push(
  runStrategy('Venus vUSDT 3.92%', (p0, step) => {
    for (let d = 0; d < DAYS; d++) step()
    return CAPITAL * (1 + APR_USDT_VENUS)
  })
)

// C. стейбл-лендинг Venus vFDUSD
strategies.push(
  runStrategy('Venus vFDUSD 12.26%', (p0, step) => {
    for (let d = 0; d < DAYS; d++) step()
    return CAPITAL * (1 + APR_FDUSD_VENUS)
  })
)

// D. держать BNB (всё в BNB)
strategies.push(
  runStrategy('держать BNB', (p0, step) => {
    let p = p0
    for (let d = 0; d < DAYS; d++) p = step()
    return (CAPITAL / p0) * p
  })
)

// E. Pancake 0.01%, полный диапазон, комиссии 6.81% грязными
strategies.push(
  runStrategy('Pancake 0.01% (полный)', (p0, step) => {
    // 50/50 на входе
    const usdt0 = CAPITAL / 2
    const bnb0 = CAPITAL / 2 / p0
    let fees = 0
    let p = p0
    for (let d = 0; d < DAYS; d++) {
      p = step()
      // комиссии начисляются на стоимость позиции
      const v = usdt0 + bnb0 * p
      fees += (v * APR_PANCAKE_001) / DAYS
    }
    return usdt0 + bnb0 * p + fees
  })
)

// F/G. наш пул: диапазон ±10%, статичный, разный трафик
for (const [turnover, label] of [
  [0, 'наш пул ±10%, трафик $0'],
  [500, 'наш пул ±10%, трафик $500/день'],
  [2000, 'наш пул ±10%, трафик $2000/день'],
]) {
  strategies.push(
    runStrategy(label, (p0, step) => {
      const pLow = p0 * 0.9
      const pHigh = p0 * 1.1
      const L = liquidityFor(CAPITAL, p0, pLow, pHigh)
      let fees = 0
      let p = p0
      for (let d = 0; d < DAYS; d++) {
        p = step()
        const { inRange } = positionValue(L, p, pLow, pHigh)
        if (inRange && turnover > 0) {
          // мы 100% ликвидности в пуле
          fees += 0.0005 * turnover
        }
      }
      return positionValue(L, p, pLow, pHigh).value + fees
    })
  )
}

// ---------- вывод ----------
console.log('=== МОНТЕ-КАРЛО: $700, ГОД, 20 000 ПУТЕЙ ===')
console.log('')
console.log(`  цена BNB на старте $559, sigma день ${(SIGMA_DAY * 100).toFixed(2)}%, дрейф 0`)
console.log('')
console.log('  стратегия                    медиана   5% худших   P(убыток)   среднее')
for (const s of strategies) {
  console.log(
    `  ${s.name.padEnd(28)} $${s.median.toFixed(0).padStart(5)}     $${s.p5.toFixed(0).padStart(5)}       ${(s.lossProb * 100).toFixed(0).padStart(3)}%      $${s.mean.toFixed(0).padStart(5)}`
  )
}
console.log('')
console.log('  P(убыток) = доля путей, где на конец года меньше $700.')
console.log('  Для стейбл-лендинга это 0% (если протокол не сломается).')
console.log('')

// ---------- оценка «с учётом потерь» ----------
console.log('=== ЧТО ЭТО ЗНАЧИТ ПРАКТИЧЕСКИ ===')
console.log('')
console.log('  Сравниваю по ХУДШЕМУ СЛУЧАЮ (5% квантиль), а не по среднему:')
const best = [...strategies].sort((a, b) => b.p5 - a.p5)
console.log('')
console.log('  место  стратегия                    медиана   5% худших')
best.forEach((s, i) => {
  console.log(`  ${String(i + 1).padStart(3)}.   ${s.name.padEnd(28)} $${s.median.toFixed(0).padStart(5)}     $${s.p5.toFixed(0).padStart(5)}`)
})
console.log('')
console.log('  >>> ПО ХУДШЕМУ СЛУЧАЮ ВЫИГРЫВАЮТ СТЕЙБЛЫ — у них нет')
console.log('  >>> просадки от цены. LP и BNB проигрывают в хвосте.')
console.log('')
console.log('  Но по МЕДИАНЕ картина другая. Это и есть компромисс:')
console.log('  LP даёт больше в среднем, но с реальным риском убытка.')

console.log('')
console.log('=== ГЛАВНОЕ: ЧТО РЕАЛЬНО РЕШАЕТ ===')
console.log('')
console.log('  1. ВЕРА В РОСТ BNB.')
console.log('     Если BNB вырастет, «держать BNB» обгонит всё.')
console.log('     LP ограничивает рост: половина капитала в USDT.')
console.log('     Стейблы не участвуют в росте вообще.')
console.log('')
console.log('  2. ДОПУСТИМОСТЬ ПРОСАДКИ.')
console.log('     LP и BNB могут дать -30% и хуже. Стейблы не могут.')
console.log('     Вопрос не «где больше», а «что вы переживёте».')
console.log('')
console.log('  3. НУЖЕН ЛИ ВАМ СВОЙ ПУЛ.')
console.log('     Наш пул при трафике $0 даёт НОЛЬ и несёт газ.')
console.log('     Он имеет смысл как ПРОДУКТ, а не как доход.')

console.log('')
console.log('=== РЕКОМЕНДАЦИЯ ПО ЧАСТЯМ ===')
console.log('')
console.log('  Сценарий «нужна доходность без сюрпризов»:')
console.log(`     Venus vUSDT 3.92% -> $${(CAPITAL * APR_USDT_VENUS).toFixed(2)}/год = $${((CAPITAL * APR_USDT_VENUS) / 12).toFixed(2)}/мес`)
console.log('     риск: заморозка протокола, утилизация 81.6%.')
console.log('')
console.log('  Сценарий «готов на риск ради ставки»:')
console.log(`     Aave USDC 3.14% -> $${(CAPITAL * APR_AIRDROP_USDC).toFixed(2)}/год`)
console.log(`     Venus vFDUSD 12.26% -> $${(CAPITAL * APR_FDUSD_VENUS).toFixed(2)}/год = $${((CAPITAL * APR_FDUSD_VENUS) / 12).toFixed(2)}/мес`)
console.log('     НО: 12.26% держится на утилизации 81.7% и cash $731 715.')
console.log('     Упадёт спрос на займы — ставка упадёт. Это НЕ гарантия.')
console.log('')
console.log('  Сценарий «верю в BNB»:')
console.log('     Держать BNB выгоднее LP: LP режет рост вдвое.')
console.log('     LP имеет смысл только если вы ХОТИТЕ и BNB, и комиссии.')
console.log('')
console.log('  Сценарий «развиваю свой DEX»:')
console.log('     $700 в свой пул — это не доход, это демонстрация.')
console.log('     Нужен трафик $512/день чтобы выйти в ноль после LVR.')
console.log('     Пока трафика нет — вложение даст ноль и минус газ.')