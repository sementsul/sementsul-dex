// ПРОВЕРКА ETH/WBNB той же методикой, что BTCB/WBNB.
//
// Считаю:
//   1. σ кросс-курса ETH/BNB по формуле σ(A/B)² = σA² + σB² − 2ρσAσB
//   2. Выживаемость ±5% и ±10%
//   3. Реальный оборот пула ETH/WBNB на BSC
//   4. Сравнение ВСЕХ кросс-пар к WBNB между собой
const BASE = 'https://api.binance.com'

async function kl(symbol, interval, pages = 3, limit = 1000) {
  let all = []
  let endTime = Date.now()
  for (let p = 0; p < pages; p++) {
    const u = `${BASE}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}&endTime=${endTime}`
    const r = await fetch(u)
    if (!r.ok) return { all, error: r.status }
    const j = await r.json()
    if (!Array.isArray(j) || !j.length) break
    all = j.map((k) => ({ t: k[0], close: +k[4] })).concat(all)
    endTime = j[0][0] - 1
    if (j.length < limit) break
  }
  const s = new Set()
  return { all: all.filter((x) => (s.has(x.t) ? false : (s.add(x.t), true))) }
}

function ret(c) {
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
function corr(a, b) {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  const n = b.reduce((x, y) => x + y, 0) / b.length
  let c = 0, va = 0, vb = 0
  for (let i = 0; i < a.length; i++) {
    c += (a[i] - m) * (b[i] - n)
    va += (a[i] - m) ** 2
    vb += (b[i] - n) ** 2
  }
  return c / Math.sqrt(va * vb)
}
function survival(cl, half, horizon) {
  let a = 0, t = 0
  for (let i = 0; i + horizon < cl.length; i++) {
    const lo = cl[i] * (1 - half), hi = cl[i] * (1 + half)
    let ok = true
    for (let j = i + 1; j <= i + horizon; j++) if (cl[j] < lo || cl[j] > hi) { ok = false; break }
    t++
    if (ok) a++
  }
  return t ? a / t : 0
}
function meanExit(cl, half, cap = 365) {
  let s = 0, n = 0
  for (let i = 0; i < cl.length - 1; i++) {
    const lo = cl[i] * (1 - half), hi = cl[i] * (1 + half)
    let d = cap
    for (let j = i + 1; j < Math.min(cl.length, i + cap + 1); j++) {
      if (cl[j] < lo || cl[j] > hi) { d = j - i; break }
    }
    s += d
    n++
  }
  return n ? s / n : 0
}

// Загружаю монеты и строю отношения к BNB
const SYMS = ['BNBUSDT', 'ETHUSDT', 'BTCUSDT', 'SOLUSDT', 'LINKUSDT', 'XRPUSDT', 'ADAUSDT', 'AVAXUSDT', 'DOTUSDT', 'CAKEUSDT']
const usd = {}
for (const s of SYMS) {
  const r = await kl(s, '1d', 3)
  if (r.all && r.all.length > 500) usd[s.replace('USDT', '')] = r.all
  await new Promise((x) => setTimeout(x, 50))
}

const bnb = usd['BNB']
const mb = new Map(bnb.map((x) => [x.t, x.close]))

console.log('=== 1. ETH/WBNB: ФОРМУЛА И ФАКТ ===')
console.log('')

const eth = usd['ETH']
const common = []
for (const x of eth) if (mb.has(x.t)) common.push({ t: x.t, eth: x.close, bnb: mb.get(x.t) })
const ethC = common.map((x) => x.eth)
const bnbC = common.map((x) => x.bnb)
const ratioC = common.map((x) => x.eth / x.bnb)

const rEth = ret(ethC)
const rBnb = ret(bnbC)
const rRatio = ret(ratioC)
const sEth = std(rEth)
const sBnb = std(rBnb)
const sRatio = std(rRatio)
const rhoEth = corr(rEth, rBnb)

console.log(`  период: ${common.length} дней (${new Date(common[0].t).toISOString().slice(0, 10)} .. ${new Date(common[common.length - 1].t).toISOString().slice(0, 10)})`)
console.log('')
console.log(`  σ ETH/USDT  день: ${(sEth * 100).toFixed(3)}%   год: ${(sEth * Math.sqrt(365) * 100).toFixed(1)}%`)
console.log(`  σ BNB/USDT  день: ${(sBnb * 100).toFixed(3)}%   год: ${(sBnb * Math.sqrt(365) * 100).toFixed(1)}%`)
console.log(`  σ ETH/BNB   день: ${(sRatio * 100).toFixed(3)}%   год: ${(sRatio * Math.sqrt(365) * 100).toFixed(1)}%`)
console.log('')
console.log(`  корреляция ETH/BNB: ρ = ${rhoEth.toFixed(3)}  (у BTC/BNB было 0.692)`)
const pred = Math.sqrt(sEth ** 2 + sBnb ** 2 - 2 * rhoEth * sEth * sBnb)
console.log(`  прогноз по формуле: ${(pred * 100).toFixed(3)}%   факт: ${(sRatio * 100).toFixed(3)}%   ${Math.abs(pred - sRatio) / sRatio < 0.05 ? 'совпало' : 'расхождение'}`)

console.log('')
console.log('=== 2. ВЫЖИВАЕМОСТЬ: ETH/WBNB ПРОТИВ ОСТАЛЬНЫХ ===')
console.log('')
console.log('  пара          σ день   P(30д ±5%)   P(30д ±10%)   время до выхода ±5%')

const results = []
for (const name of ['ETH', 'BTC', 'SOL', 'LINK', 'XRP', 'ADA', 'AVAX', 'DOT', 'CAKE']) {
  if (!usd[name]) continue
  const mc = []
  for (const x of usd[name]) if (mb.has(x.t)) mc.push(x.close / mb.get(x.t))
  if (mc.length < 500) continue
  const s = std(ret(mc))
  results.push({
    name: `${name}/WBNB`,
    sig: s,
    p5: survival(mc, 0.05, 30),
    p10: survival(mc, 0.1, 30),
    mtt5: meanExit(mc, 0.05),
  })
}
results.sort((a, b) => b.p5 - a.p5)
for (const r of results) {
  console.log(
    `  ${r.name.padEnd(12)}  ${(r.sig * 100).toFixed(2).padStart(5)}%    ${(r.p5 * 100).toFixed(1).padStart(6)}%      ${(r.p10 * 100).toFixed(1).padStart(6)}%        ${r.mtt5.toFixed(0).padStart(3)} дней`
  )
}

console.log('')
console.log('=== 3. СРАВНЕНИЕ ETH/WBNB И BTCB/WBNB НАПРЯМУЮ ===')
console.log('')
const btc = usd['BTC']
const mcBtc = []
for (const x of btc) if (mb.has(x.t)) mcBtc.push(x.close / mb.get(x.t))
console.log('  метрика                     BTCB/WBNB     ETH/WBNB      лучше')
const cmpRows = [
  ['σ день', `${(std(ret(mcBtc)) * 100).toFixed(2)}%`, `${(sRatio * 100).toFixed(2)}%`],
  ['P(30д в ±5%)', `${(survival(mcBtc, 0.05, 30) * 100).toFixed(1)}%`, `${(survival(ratioC, 0.05, 30) * 100).toFixed(1)}%`],
  ['P(30д в ±10%)', `${(survival(mcBtc, 0.1, 30) * 100).toFixed(1)}%`, `${(survival(ratioC, 0.1, 30) * 100).toFixed(1)}%`],
  ['время до выхода ±5%', `${meanExit(mcBtc, 0.05).toFixed(0)} дн`, `${meanExit(ratioC, 0.05).toFixed(0)} дн`],
]
for (const [m, a, b] of cmpRows) {
  console.log(`  ${m.padEnd(26)}  ${a.padStart(11)}   ${b.padStart(11)}`)
}

console.log('')
console.log('=== 4. ЭКОНОМИКА: LVR И БЕЗУБЫТОЧНОСТЬ ===')
console.log('')
const CAP = 700
const FEE = 0.0005
console.log('  пара          ширина  E      LVR/год    оборот безубыт./день')
for (const [name, sig] of [
  ['BTCB/WBNB', std(ret(mcBtc)) * Math.sqrt(365)],
  ['ETH/WBNB', sRatio * Math.sqrt(365)],
]) {
  for (const w of [0.06, 0.1]) {
    const E = 4 / w
    const lvr = ((sig ** 2) / 8) * E * CAP
    console.log(
      `  ${name.padEnd(12)}  ±${((w / 2) * 100).toFixed(0)}%   ${E.toFixed(0).padStart(3)}x   $${lvr.toFixed(0).padStart(5)}      $${Math.round(lvr / (FEE * 365)).toLocaleString()}`
    )
  }
}

console.log('')
console.log('=== 5. РЕАЛЬНЫЙ ОБОРОТ НА BSC ===')
console.log('')
const DEX = 'https://api.dexscreener.com/latest/dex'
const ADDRS = {
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  ETH: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8',
  BTCB: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c',
}
for (const [name, addr] of Object.entries(ADDRS)) {
  if (name === 'WBNB') continue
  try {
    const r = await fetch(`${DEX}/tokens/${addr}`)
    const j = await r.json()
    const pairs = (j.pairs || []).filter((p) => p.chainId === 'bsc')
    const withWbnb = pairs.filter((p) => {
      const list = [p.baseToken?.address?.toLowerCase(), p.quoteToken?.address?.toLowerCase()]
      return list.includes(addr.toLowerCase()) && list.includes(ADDRS.WBNB.toLowerCase())
    })
    withWbnb.sort((a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0))
    console.log(`  ${name}/WBNB:`)
    if (!withWbnb.length) {
      console.log('     прямых пулов не найдено')
    } else {
      for (const p of withWbnb.slice(0, 4)) {
        const tvl = p.liquidity?.usd || 0
        const vol = p.volume?.h24 || 0
        console.log(
          `     ${String(p.dexId).padEnd(14)} TVL $${Math.round(tvl).toLocaleString().padStart(11)}  объём24ч $${Math.round(vol).toLocaleString().padStart(11)}`
        )
      }
    }
  } catch (e) {
    console.log(`  ${name}: ошибка ${e.message}`)
  }
  await new Promise((x) => setTimeout(x, 250))
}

console.log('')
console.log('=== 6. ЧТО ЭТО ЗНАЧИТ ===')
console.log('')
console.log('  ETH и BTC — обе крупные монеты с высокой корреляцией к BNB.')
console.log('  Обе дают кросс-курс спокойнее, чем к доллару.')
console.log('')
console.log('  Разница между ними — в деталях, смотрите таблицу выше.')
console.log('  НО главное НЕ изменилось: нужен оборот $6000-7000/день,')
console.log('  которого у нашего DEX нет.')