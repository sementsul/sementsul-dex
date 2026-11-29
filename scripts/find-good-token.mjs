// ПОИСК МОНЕТЫ ДЛЯ ДИАПАЗОНА ±5%: измеряю реальные данные по цепи.
//
// ГИПОТЕЗА ПОЛЬЗОВАТЕЛЯ: нужна «хорошая волатильность», но чтобы
// цена не убегала. Проверяю, существует ли такое сочетание.
//
// Что считаю по каждой монете (данные Chainlink на BSC):
//   1. σ годовая (реальная волатильность)
//   2. Корреляция с BNB
//   3. σ ПАРЫ к WBNB = σ(TOKEN/BNB) — вот это важно, если пул TOKEN/WBNB
//   4. Среднее время до выхода из полосы ±5% (формула E[τ] = (a/σ)²)
//   5. LVR и требуемый оборот для безубыточности
//
// ГЛАВНОЕ, ЧТО Я ПРОВЕРЯЮ: правда ли, что высокая волатильность = хорошо.
// Формула говорит income/LVR = 8f/σ — то есть ЧЕМ ВЫШЕ σ, ТЕМ ХУЖЕ.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 180_000 }),
})

const ABI = parseAbi([
  'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function getRoundData(uint80) view returns (uint80, int256, uint256, uint256, uint80)',
  'function decimals() view returns (uint8)',
  'function description() view returns (string)',
])

const FEEDS = {
  BNB: '0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE',
  BTC: '0x264990fbd0A4796A3E3d8E37C4d5F87a3aCa5Ebf',
  ETH: '0x9ef1B8c0E4F7dc8bF5719Ea496883DC6401d5b2e',
  CAKE: '0xB6064eD41d4f67e353768aA239cA86f4F73665a1',
  XRP: '0x93A67D414896A280bF8FFB3b389fE3686E014fda',
  ADA: '0xa767f745331D267c7751297D982b050c93985627',
  DOGE: '0x3AB0A0d137D4F946fBB19eecc6e92E64660231C8',
  LINK: '0xca236E327F629f9Fc2c30A4E95775EbF0B89fac8',
  DOT: '0xC333eb0086309a16aa7c8308DfD32c8BBA0a2592',
}

const ROUNDS_TO_FETCH = 2500

async function fetchFeed(name, addr) {
  const [latest, dec, desc] = await Promise.all([
    client.readContract({ address: addr, abi: ABI, functionName: 'latestRoundData' }),
    client.readContract({ address: addr, abi: ABI, functionName: 'decimals' }),
    client.readContract({ address: addr, abi: ABI, functionName: 'description' }).catch(() => ''),
  ])
  const latestRound = latest[0]
  const calls = []
  for (let k = 0; k < ROUNDS_TO_FETCH; k++) {
    const id = latestRound - BigInt(k)
    if (id <= 0n) break
    calls.push({ address: addr, abi: ABI, functionName: 'getRoundData', args: [id] })
  }
  const out = []
  const B = 250
  for (let i = 0; i < calls.length; i += B) {
    const res = await client.multicall({
      contracts: calls.slice(i, i + B),
      allowFailure: true,
    })
    for (const r of res) {
      if (r.status === 'success' && r.result) {
        const [, ans, , upd] = r.result
        if (ans > 0n && upd > 0n) {
          out.push({ t: Number(upd), p: Number(ans) / 10 ** Number(dec) })
        }
      }
    }
  }
  out.sort((a, b) => a.t - b.t)
  return { name, desc, points: out }
}

// пересэмплирую на часовую сетку, чтобы сравнивать ряды
function resampleHourly(points) {
  if (!points.length) return []
  const start = Math.ceil(points[0].t / 3600) * 3600
  const end = Math.floor(points[points.length - 1].t / 3600) * 3600
  const grid = []
  let j = 0
  let last = points[0].p
  for (let t = start; t <= end; t += 3600) {
    while (j < points.length && points[j].t <= t) {
      last = points[j].p
      j++
    }
    grid.push({ t, p: last })
  }
  return grid
}

function sigmaAnnual(series) {
  // σ² = Σr² / Σdt, где dt в годах
  let sumR2 = 0
  let sumDt = 0
  for (let i = 1; i < series.length; i++) {
    const r = Math.log(series[i].p / series[i - 1].p)
    const dt = (series[i].t - series[i - 1].t) / 31_536_000
    sumR2 += r * r
    sumDt += dt
  }
  if (sumDt === 0) return 0
  return Math.sqrt(sumR2 / sumDt)
}

function correlation(a, b) {
  // по часовым лог-доходностям, выровненным по времени
  const mapB = new Map(b.map((x) => [x.t, x.p]))
  const ra = []
  const rb = []
  for (let i = 1; i < a.length; i++) {
    const pb1 = mapB.get(a[i - 1].t)
    const pb2 = mapB.get(a[i].t)
    if (pb1 === undefined || pb2 === undefined) continue
    ra.push(Math.log(a[i].p / a[i - 1].p))
    rb.push(Math.log(pb2 / pb1))
  }
  if (ra.length < 30) return NaN
  const ma = ra.reduce((x, y) => x + y, 0) / ra.length
  const mb = rb.reduce((x, y) => x + y, 0) / rb.length
  let cov = 0
  let va = 0
  let vb = 0
  for (let i = 0; i < ra.length; i++) {
    cov += (ra[i] - ma) * (rb[i] - mb)
    va += (ra[i] - ma) ** 2
    vb += (rb[i] - mb) ** 2
  }
  return cov / Math.sqrt(va * vb)
}

// σ отношения TOKEN/BNB
function ratioSeries(token, bnb) {
  const mapB = new Map(bnb.map((x) => [x.t, x.p]))
  const out = []
  for (const x of token) {
    const pb = mapB.get(x.t)
    if (pb !== undefined && pb > 0) out.push({ t: x.t, p: x.p / pb })
  }
  return out
}

console.log('=== ЗАГРУЗКА ДАННЫХ CHAINLINK (BSC) ===')
console.log('')
const feeds = {}
for (const [name, addr] of Object.entries(FEEDS)) {
  try {
    const f = await fetchFeed(name, addr)
    const span = f.points.length > 1 ? (f.points[f.points.length - 1].t - f.points[0].t) / 86400 : 0
    console.log(
      `  ${name.padEnd(5)} ${String(f.points.length).padStart(5)} раундов, ${span.toFixed(0)} дней, "${f.desc}"`
    )
    if (f.points.length > 100) feeds[name] = f.points
  } catch (e) {
    console.log(`  ${name.padEnd(5)} ОШИБКА: ${e.message.slice(0, 60)}`)
  }
}

const hourly = {}
for (const [name, pts] of Object.entries(feeds)) hourly[name] = resampleHourly(pts)

console.log('')
console.log('=== 1. ВОЛАТИЛЬНОСТЬ И СВЯЗЬ С BNB ===')
console.log('')
console.log('  монета   σ/USD год   σ день    корр. с BNB   σ пары к WBNB')
const rows = []
for (const name of Object.keys(hourly)) {
  const s = hourly[name]
  if (!s.length) continue
  const sig = sigmaAnnual(s)
  const corr = name === 'BNB' ? 1 : correlation(s, hourly.BNB)
  const ratioSigma =
    name === 'BNB' ? 0 : sigmaAnnual(ratioSeries(s, hourly.BNB))
  rows.push({ name, sig, corr, ratioSigma })
  console.log(
    `  ${name.padEnd(6)}  ${(sig * 100).toFixed(1).padStart(6)}%    ${((sig / Math.sqrt(365)) * 100).toFixed(2).padStart(5)}%      ${(corr * 100).toFixed(0).padStart(4)}%        ${(ratioSigma * 100).toFixed(1).padStart(5)}%`
  )
}
console.log('')
console.log('  σ пары к WBNB — ЭТО ГЛАВНАЯ КОЛОНКА для пула TOKEN/WBNB.')
console.log('  Если монета сильно коррелирует с BNB, её бегство к BNB мало.')

console.log('')
console.log('=== 2. СКОЛЬКО ПРОЖИВЁТ ПОЛОСА ±5% ===')
console.log('')
console.log('  Формула среднего времени до выхода: E[τ] = (0.05/σ_день)² дней')
console.log('')
console.log('  монета   σ день    E[τ] для ±5%    вывод')
for (const r of rows.sort((a, b) => a.sig - b.sig)) {
  const sd = r.sig / Math.sqrt(365)
  const tau = (0.05 / sd) ** 2
  const label = tau > 60 ? 'долго' : tau > 25 ? 'средне' : tau > 12 ? 'быстро' : 'очень быстро'
  console.log(
    `  ${r.name.padEnd(6)}  ${(sd * 100).toFixed(2).padStart(5)}%      ${tau.toFixed(0).padStart(5)} дней      ${label}`
  )
}
console.log('')
console.log('  >>> ЧЕМ НИЖЕ ВОЛАТИЛЬНОСТЬ, ТЕМ ДОЛЬШЕ ЖИВЁТ ПОЛОСА.')
console.log('  >>> «Хорошая волатильность» и «не убегает» — противоположны.')

console.log('')
console.log('=== 3. ГЛАВНЫЙ ПАРАДОКС: ВОЛАТИЛЬНОСТЬ УХУДШАЕТ ДОХОД ===')
console.log('')
console.log('  Доход ∝ σ (объём растёт с движением), а LVR ∝ σ².')
console.log('  Значит income/LVR = 8f/σ — падает с ростом σ.')
console.log('')
const FEE = 0.0005
const CAP = 700
const E5 = 4 / 0.1 // ±5% => полная ширина 10%
console.log('  монета   σ год   LVR/год на $700   оборот для безубыточности/день')
for (const r of rows) {
  const lvr = ((r.sig ** 2) / 8) * E5 * CAP
  // безубыточность: f * volume * 365 = lvr  => volume = lvr/(f*365)
  const be = lvr / (FEE * 365)
  console.log(
    `  ${r.name.padEnd(6)}  ${(r.sig * 100).toFixed(0).padStart(4)}%    $${lvr.toFixed(0).padStart(7)}           $${Math.round(be).toLocaleString()}`
  )
}
console.log('')
console.log('  >>> БОЛЕЕ ВОЛАТИЛЬНАЯ МОНЕТА ТРЕБУЕТ БОЛЬШЕ ОБОРОТА.')
console.log('  >>> Это прямо противоположно интуиции «волатильность = доход».')

console.log('')
console.log('=== 4. ЕСЛИ ПУЛ К WBNB: σ ПАРЫ РЕШАЕТ ===')
console.log('')
console.log('  монета   σ/к WBNB   LVR/год на $700   оборот безубыт./день')
for (const r of rows) {
  if (!r.ratioSigma) continue
  const lvr = ((r.ratioSigma ** 2) / 8) * E5 * CAP
  const be = lvr / (FEE * 365)
  console.log(
    `  ${r.name.padEnd(6)}  ${(r.ratioSigma * 100).toFixed(0).padStart(4)}%       $${lvr.toFixed(0).padStart(7)}           $${Math.round(be).toLocaleString()}`
  )
}
console.log('')
console.log('  >>> ПАРА К WBNB РЕЗКО СНИЖАЕТ ВОЛАТИЛЬНОСТЬ для монет,')
console.log('  >>> которые ходят вместе с BNB. Это и есть нужный эффект.')
console.log('  >>> Но у BTC/ETH/LINK корреляция ниже — эффект слабее.')