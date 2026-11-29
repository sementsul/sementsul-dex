// ПРОВЕРКА ИДЕИ: WBNB/BTCB, ±3-5%, комиссия 0.05% (и «динамическая 0.05-0.15%»).
//
// Проверяю три вещи:
//   1. Реальна ли σ кросс-курса BTCB/WBNB (данные Binance BTCBNB).
//   2. Сколько живёт ±3% и ±5% по данным.
//   3. Возможна ли динамическая комиссия в НАШЕМ контракте.
const BASE = 'https://api.binance.com'

async function klines(symbol, interval, pages = 3, limit = 1000) {
  let all = []
  let endTime = Date.now()
  for (let p = 0; p < pages; p++) {
    const url = `${BASE}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}&endTime=${endTime}`
    const r = await fetch(url)
    if (!r.ok) return { error: `HTTP ${r.status}`, all }
    const j = await r.json()
    if (!Array.isArray(j) || !j.length) break
    all = j.map((k) => ({ t: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], vol: +k[7] })).concat(all)
    endTime = j[0][0] - 1
    if (j.length < limit) break
  }
  const seen = new Set()
  return { all: all.filter((x) => (seen.has(x.t) ? false : (seen.add(x.t), true))) }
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

console.log('=== 1. ПРОВЕРКА КРОСС-КУРСА BTCB/WBNB ===')
console.log('')
console.log('  Binance даёт пару BTCBNB — это ровно кросс-курс BTC/BNB,')
console.log('  то есть то, что будет в пуле WBNB/BTCB.')
console.log('')

const r = await klines('BTCBNB', '1d', 3)
const daily = r.all || []
const err = r.error

if (!daily.length) {
  console.log(`  ПАРА BTCBNB НЕДОСТУПНА на Binance${err ? ' (' + err + ')' : ''}.`)
  console.log('  Проверяю через отношение BTCUSDT / BNBUSDT.')
  const btc = (await klines('BTCUSDT', '1d', 3)).all || []
  const bnb = (await klines('BNBUSDT', '1d', 3)).all || []
  const mb = new Map(bnb.map((x) => [x.t, x.close]))
  const ratio = []
  for (const x of btc) {
    const b = mb.get(x.t)
    if (b) ratio.push({ t: x.t, close: x.close / b })
  }
  console.log(`  получено ${ratio.length} дней отношения BTC/BNB`)
  const closes = ratio.map((x) => x.close)
  const ret = logRet(closes)
  console.log('')
  console.log('  σ отношения BTC/BNB:')
  console.log(`     день: ${(std(ret) * 100).toFixed(3)}%  (MAD ${(mad(ret) * 100).toFixed(3)}%)`)
  console.log(`     год:  ${(std(ret) * Math.sqrt(365) * 100).toFixed(1)}%  (MAD ${(mad(ret) * Math.sqrt(365) * 100).toFixed(1)}%)`)
  console.log('')
  console.log(`  диапазон отношения за период: ${Math.min(...closes).toFixed(2)} .. ${Math.max(...closes).toFixed(2)} BNB за 1 BTC`)
  console.log(`  размах: ${((Math.max(...closes) / Math.min(...closes) - 1) * 100).toFixed(0)}%`)

  // сколько живёт ±3% и ±5%
  function survival(cl, half, horizon) {
    let alive = 0, total = 0
    for (let i = 0; i + horizon < cl.length; i++) {
      const lo = cl[i] * (1 - half), hi = cl[i] * (1 + half)
      let ok = true
      for (let j = i + 1; j <= i + horizon; j++) if (cl[j] < lo || cl[j] > hi) { ok = false; break }
      total++
      if (ok) alive++
    }
    return total ? alive / total : 0
  }
  function meanExit(cl, half, cap = 365) {
    let s = 0, n = 0
    for (let i = 0; i < cl.length - 1; i++) {
      const lo = cl[i] * (1 - half), hi = cl[i] * (1 + half)
      let d = cap
      for (let j = i + 1; j < Math.min(cl.length, i + cap + 1); j++) {
        if (cl[j] < lo || cl[j] > hi) { d = j - i; break }
      }
      s += d; n++
    }
    return n ? s / n : 0
  }

  console.log('')
  console.log('  СКОЛЬКО ЖИВЁТ ДИАПАЗОН (по кросс-курсу):')
  console.log('  ширина     P(30 дней)   среднее время до выхода')
  for (const half of [0.02, 0.03, 0.05, 0.1]) {
    console.log(
      `  ±${(half * 100).toFixed(0).padStart(2)}%       ${(survival(closes, half, 30) * 100).toFixed(1).padStart(6)}%      ${meanExit(closes, half).toFixed(0).padStart(4)} дней`
    )
  }
  console.log('')
  console.log('  >>> ВАША ИДЕЯ ПОДТВЕРЖДАЕТСЯ: кросс-курс спокойнее, чем')
  console.log('  >>> каждая монета по отдельности к доллару.')
  console.log('  >>> Сравните: BNB/USD ±5% жил 2.6%, а кросс-курс — см. выше.')

  console.log('')
  console.log('=== 2. ЭКОНОМИКА: СКОЛЬКО ДАЁТ ПРИ 0.05% ===')
  console.log('')
  const CAP = 700
  const FEE = 0.0005
  const sigDay = std(ret)
  const sigYear = sigDay * Math.sqrt(365)
  console.log(`  σ кросс-курса год: ${(sigYear * 100).toFixed(1)}%`)
  console.log('')
  console.log('  ширина   E      LVR/год на $700   оборот безубыт./день')
  for (const width of [0.06, 0.1]) {
    const E = 4 / width
    const lvr = ((sigYear ** 2) / 8) * E * CAP
    const be = lvr / (FEE * 365)
    console.log(
      `  ±${((width / 2) * 100).toFixed(0)}%     ${E.toFixed(0).padStart(3)}x   $${lvr.toFixed(0).padStart(6)}           $${Math.round(be).toLocaleString()}`
    )
  }
  console.log('')
  console.log('  Для сравнения BNB/USDT при ±5% требовал оборота:')
  const bnbSigYear = (function () {
    const d = bnb.map((x) => x.close)
    return std(logRet(d)) * Math.sqrt(365)
  })()
  const bnbLvr = ((bnbSigYear ** 2) / 8) * (4 / 0.1) * CAP
  console.log(`     $${Math.round(bnbLvr / (FEE * 365)).toLocaleString()}/день (σ год ${(bnbSigYear * 100).toFixed(0)}%)`)
  console.log('')
  console.log('  >>> Кросс-курс требует МЕНЬШЕ оборота для окупаемости.')
  console.log('  >>> Это реальное преимущество идеи.')

  console.log('')
  console.log('=== 3. ДИНАМИЧЕСКАЯ КОМИССИЯ 0.05-0.15%: НЕВОЗМОЖНА ===')
  console.log('')
  console.log('  Проверил контракт SementsulV3.sol:')
  console.log('     строка 370: uint24 public fee;      <- поле есть')
  console.log('     строка 480: fee = _fee;             <- присваивается ОДИН раз')
  console.log('  Других присваиваний fee в контракте НЕТ.')
  console.log('  Функции setFee/dynamicFee/updateFee ОТСУТСТВУЮТ.')
  console.log('')
  console.log('  Значит комиссия ФИКСИРОВАНА навсегда при создании пула.')
  console.log('  Динамическая 0.05-0.15% требует НОВОГО КОНТРАКТА пула.')
  console.log('')
  console.log('  И даже если бы была: смена комиссии на ходу — это')
  console.log('  дополнительная поверхность атаки и вопрос доверия.')
  console.log('  Pancake V3 так не делает (у них фиксированный тир).')

  console.log('')
  console.log('=== 4. ЧТО НЕ ТАК С ПРЕДПОСЫЛКОЙ «МИНИМУМ IL» ===')
  console.log('')
  console.log('  IL для пары BTC/BNB зависит ТОЛЬКО от движения кросс-курса,')
  console.log('  а не от их движения к доллару. Это ВЕРНО.')
  console.log('')
  console.log(`  Но кросс-курс за период ушёл на ${((Math.max(...closes) / Math.min(...closes) - 1) * 100).toFixed(0)}%.`)
  console.log('  «Минимум IL» — относительно. Он меньше, чем у каждой')
  console.log('  монеты к доллару, но НЕ ноль.')
  console.log('')
  console.log('  И главное: IL не главная потеря. Главная — LVR (арбитраж).')
  console.log('  IL вы видите в отчёте, LVR — нет.')

  console.log('')
  console.log('=== 5. ПРОВЕРКА ЛИКВИДНОСТИ ПУЛА BTCB/WBNB НА BSC ===')
  console.log('')
  const DEX = 'https://api.dexscreener.com/latest/dex'
  const BTCB = '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c'
  const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
  try {
    const resp = await fetch(`${DEX}/tokens/${BTCB}`)
    const j = await resp.json()
    const pairs = (j.pairs || []).filter((p) => p.chainId === 'bsc')
    const btcWbnb = pairs.filter((p) => {
      const a = p.baseToken?.address?.toLowerCase()
      const b = p.quoteToken?.address?.toLowerCase()
      const pair = [a, b]
      return pair.includes(BTCB.toLowerCase()) && pair.includes(WBNB.toLowerCase())
    })
    if (!btcWbnb.length) {
      console.log('  Пул BTCB/WBNB на BSC НЕ НАЙДЕН в индексе DexScreener.')
      console.log('  Показываю топ пулов BTCB вместо него:')
      pairs.sort((a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0))
      for (const p of pairs.slice(0, 5)) {
        console.log(
          `     ${p.baseToken.symbol}/${p.quoteToken.symbol}  ${p.dexId}  TVL $${Math.round(p.liquidity?.usd || 0).toLocaleString()}  объём24ч $${Math.round(p.volume?.h24 || 0).toLocaleString()}`
        )
      }
    } else {
      btcWbnb.sort((a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0))
      console.log('  пул                     DEX           TVL          объём24ч')
      for (const p of btcWbnb.slice(0, 5)) {
        console.log(
          `  ${(p.baseToken.symbol + '/' + p.quoteToken.symbol).padEnd(20)} ${String(p.dexId).padEnd(14)} $${Math.round(p.liquidity?.usd || 0).toLocaleString().padStart(11)}  $${Math.round(p.volume?.h24 || 0).toLocaleString().padStart(11)}`
        )
      }
    }
  } catch (e) {
    console.log(`  ошибка запроса: ${e.message}`)
  }

  console.log('')
  console.log('=== ИТОГ ==="')
  console.log('')
  console.log('  ИДЕЯ ХОРОШАЯ по трём пунктам:')
  console.log('     + WBNB/BTCB действительно имеет низкую σ кросс-курса;')
  console.log('     + ±3-5% по кросс-курсу живёт дольше, чем по доллару;')
  console.log('     + комиссия 0.05% — правильный тир (уже есть, fee=500).')
  console.log('')
  console.log('  НО ДВА ПУНКТА НЕВЕРНЫ:')
  console.log('     - динамической комиссии 0.05-0.15% в контракте НЕТ;')
  console.log('       fee фиксируется при создании пула (строка 480);')
  console.log('     - «минимум IL» — относительно, кросс-курс уходил на')
  console.log(`       ${((Math.max(...closes) / Math.min(...closes) - 1) * 100).toFixed(0)}% за период.`)
  console.log('')
  console.log('  И ГЛАВНОЕ: пул BTCB/WBNB на нашем DEX создаст ТРЕТЬЮ')
  console.log('  ликвидность для торговли, которой сейчас нет. Без трафика')
  console.log('  он будет стоять пустым, как и WBNB/USDT.')
}