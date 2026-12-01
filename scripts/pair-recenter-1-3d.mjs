#!/usr/bin/env node
/**
 * ПАРА, КОТОРУЮ МОЖНО ДВИГАТЬ РАЗ В 1-3 ДНЯ, С МАКСИМАЛЬНЫМ ДОХОДОМ.
 *
 * ─── ПОЧЕМУ ПРОШЛЫЕ ЦИФРЫ ДОХОДА БЫЛИ НЕНАДЁЖНЫ ─────────────────────────
 * Раньше долю в комиссиях я брал как капитал/глубина. Это верно только для
 * полнодиапазонной позиции. Для концентрированной доли зависит от
 * ликвидности пула НА ТЕКУЩЕМ ТИКЕ, а её из TVL не вычислить.
 *
 * Здесь берём настоящую активную ликвидность из цепи: pool.liquidity().
 * В Uniswap V3 это ровно сумма всех позиций, покрывающих текущую цену.
 *
 *   наша ликвидность  L_нас = C_token1 / (sqrt(P) · w)
 *   доля в комиссиях  = L_нас / (L_нас + L_пула)
 *
 * ─── ВЫБОР ШИРИНЫ ────────────────────────────────────────────────────────
 * Из условия «двигать раз в 1-3 дня». Для случайного блуждания
 * E[время до выхода] = (w/σ)². Берём цель 2 дня: w = σ·sqrt(2).
 * Потом ПРОВЕРЯЕМ это эмпирически по 720 часам свечей и, если фактическое
 * держание вышло за 1-3 дня, корректируем ширину.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const GT = 'https://api.geckoterminal.com/api/v2'
const RPC = 'https://bsc-dataseed.binance.org'
const C = 605
const P_BNB = 552.86
const GAS_RECENTER = 320_000
const GAS_USD = GAS_RECENTER * 0.05e-9 * P_BNB

const CANDLE_CACHE = 'scripts/.ohlcv-cache.json'
const candleCache = existsSync(CANDLE_CACHE) ? JSON.parse(readFileSync(CANDLE_CACHE, 'utf8')) : {}

async function jget(url) {
  for (let a = 0; a < 5; a++) {
    const r = await fetch(url, { headers: { accept: 'application/json' } })
    if (r.status === 429) { await new Promise((s) => setTimeout(s, 2000 * (a + 1))); continue }
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return await r.json()
  }
  throw new Error('429')
}

async function rpc(to, data) {
  const r = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
  })
  const j = await r.json()
  if (j.error) throw new Error(j.error.message)
  return j.result
}

// ─── 1. отбор кандидатов по метрике «ставка × оборот» ────────────────────
const pools = JSON.parse(readFileSync('scripts/.pair-scan-cache.json', 'utf8'))

function parseFee(name, dex) {
  const m = name.match(/([\d.]+)%\s*$/)
  if (m) return Number(m[1]) / 100
  if (/v2/i.test(dex)) return 0.0025
  return null
}

const cands = []
for (const p of pools) {
  const fee = parseFee(p.name, p.dex)
  if (fee === null) continue
  // только V3-подобные: там можно задать узкую полосу
  if (!/v3|clmm|uniswap/i.test(p.dex)) continue
  const turnover = p.vol24 / p.reserve
  cands.push({ ...p, fee, turnover, metric: fee * turnover })
}
cands.sort((a, b) => b.metric - a.metric)

console.log('=== ПАРА С ДВИГАНИЕМ РАЗ В 1-3 ДНЯ, МАКСИМАЛЬНЫЙ ДОХОД ===')
console.log('')
console.log('  капитал $' + C + ',  газ на ре-центр $' + GAS_USD.toFixed(4))
console.log('  предварительный отбор: ставка × оборот (оборот = объём/глубина)')
console.log('')
console.log('  ставка   оборот/сутки   метрика     объём24ч      глубина      пара')
console.log('  ' + '-'.repeat(84))
for (const p of cands.slice(0, 20)) {
  console.log(
    '  ' + (p.fee * 100).toFixed(3).padStart(6) + '%' +
    '   ' + p.turnover.toFixed(2).padStart(9) + 'x' +
    '   ' + p.metric.toFixed(5).padStart(8) +
    '   $' + p.vol24.toFixed(0).padStart(11) +
    '   $' + p.reserve.toFixed(0).padStart(10) +
    '   ' + p.name
  )
}
console.log('')

// ─── 2. свечи и σ ────────────────────────────────────────────────────────
async function candles(addr) {
  if (candleCache[addr]) return candleCache[addr]
  const j = await jget(GT + '/networks/bsc/pools/' + addr + '/ohlcv/hour?aggregate=1&limit=720&currency=usd')
  const list = (j.data?.attributes?.ohlcv_list ?? []).map((c) => ({
    ts: c[0], o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5]),
  })).filter((x) => isFinite(x.c) && x.c > 0)
  candleCache[addr] = list
  writeFileSync(CANDLE_CACHE, JSON.stringify(candleCache))
  return list
}

function sigmaAndDrift(list) {
  const cl = list.map((x) => x.c)
  const rets = []
  for (let i = 1; i < cl.length; i++) rets.push(Math.log(cl[i] / cl[i - 1]))
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length
  const v = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1)
  return { sigma: Math.sqrt(v) * Math.sqrt(24), drift: mean * 24, n: rets.length }
}

/** эмпирика: сколько в среднем держится полоса ±w при перецентровке */
function holdDays(list, w) {
  const cl = list.map((x) => x.c)
  let center = cl[0], start = 0
  const holds = []
  for (let i = 1; i < cl.length; i++) {
    if (Math.abs(cl[i] / center - 1) > w) {
      holds.push((i - start) / 24)
      center = cl[i]
      start = i
    }
  }
  holds.push((cl.length - 1 - start) / 24)
  const mean = holds.reduce((a, b) => a + b, 0) / holds.length
  return { mean, exits: holds.length - 1, timeIn: 1 - (holds.length - 1) * 0 }
}

/** доля времени в полосе при перецентровке */
function timeInBand(list, w) {
  const cl = list.map((x) => x.c)
  let center = cl[0], inside = 0
  for (let i = 1; i < cl.length; i++) {
    if (Math.abs(cl[i] / center - 1) > w) center = cl[i]
    else inside++
  }
  return inside / (cl.length - 1)
}

/** подобрать w так, чтобы среднее держание попало в [1, 3] дня */
function fitWidth(list, sigma) {
  let w = sigma * Math.sqrt(2)
  for (let iter = 0; iter < 40; iter++) {
    const h = holdDays(list, w).mean
    if (h > 3) { w *= 0.93; continue }
    if (h < 1) { w *= 1.07; continue }
    return { w, hold: h, ok: true }
  }
  const h = holdDays(list, w).mean
  return { w, hold: h, ok: h >= 1 && h <= 3 }
}

// ─── 3. ликвидность из цепи ──────────────────────────────────────────────
const DEC_CACHE = { '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': 18 }
async function decimals(token) {
  const t = token.toLowerCase()
  if (DEC_CACHE[t] !== undefined) return DEC_CACHE[t]
  const r = await rpc(t, '0x313ce567')
  const d = Number(BigInt(r))
  DEC_CACHE[t] = d
  return d
}

const KNOWN_USD = {
  '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': P_BNB,
  '0x55d398326f99059ff775485246999027b3197955': 1,
  '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': 1,
}

async function poolInfo(addr) {
  const [liqHex, slot0Hex, t0Hex, t1Hex] = await Promise.all([
    rpc(addr, '0x1a686502'),
    rpc(addr, '0x3850c7bd'),
    rpc(addr, '0x0dfe1681'),
    rpc(addr, '0xd21220a7'),
  ])
  const L = BigInt(liqHex)
  const sqrtP = BigInt('0x' + slot0Hex.slice(2, 66))
  const tick = Number(BigInt('0x' + slot0Hex.slice(66, 130)))
  const t0 = '0x' + t0Hex.slice(26)
  const t1 = '0x' + t1Hex.slice(26)
  return { L, sqrtP, tick, t0, t1 }
}

// ─── 4. расчёт ───────────────────────────────────────────────────────────
const results = []
for (const p of cands.slice(0, 24)) {
  let list, info
  try {
    list = await candles(p.addr)
    if (!list || list.length < 200) continue
    info = await poolInfo(p.addr)
  } catch { continue }

  const { sigma, drift } = sigmaAndDrift(list)
  const fit = fitWidth(list, sigma)
  if (!fit.ok) continue
  const w = fit.w
  const tin = timeInBand(list, w)

  // цена в USD для quote-токена (token1)
  const qUsd = KNOWN_USD[info.t1.toLowerCase()]
  if (!qUsd) continue
  const dec1 = await decimals(info.t1).catch(() => null)
  if (dec1 === null) continue

  // P_raw = (sqrtP/2^96)^2 — цена в единицах token1_raw на token0_raw
  const Praw = Number(info.sqrtP) ** 2 / 2 ** 192
  // капитал в token1_raw
  const C1raw = (C / qUsd) * 10 ** dec1
  // наша ликвидность в полосе ±w
  const Lours = C1raw / (Math.sqrt(Praw) * w)
  const Lpool = Number(info.L)
  const share = Lours / (Lours + Lpool)

  const effVol = p.vol24 * tin
  const income = effVol * p.fee * share * 30
  const gas = (30 / fit.hold) * GAS_USD

  results.push({
    ...p, sigma, drift, w, hold: fit.hold, tin, share, Lpool, Lours,
    income, gas, net: income - gas,
  })
  await new Promise((s) => setTimeout(s, 200))
}

// ─── 5. вывод ────────────────────────────────────────────────────────────
if (results.length === 0) {
  console.log('Данных недостаточно — API ограничил запросы. Повторите через минуту.')
  process.exit(1)
}

results.sort((a, b) => b.net - a.net)

console.log('=== РЕЗУЛЬТАТ: ШИРИНА ПОДОБРАНА ПОД ДВИГАНИЕ РАЗ В 1-3 ДНЯ ===')
console.log('')
console.log('  пара                 ставка   σ/день  полоса   держится  в_полосе  доля     доход/мес  газ/мес   ЧИСТО/мес')
console.log('  ' + '-'.repeat(118))
for (const r of results) {
  console.log(
    '  ' + r.name.padEnd(20).slice(0, 20) +
    '  ' + (r.fee * 100).toFixed(3).padStart(6) + '%' +
    '  ' + (r.sigma * 100).toFixed(2).padStart(5) + '%' +
    '  ±' + (r.w * 100).toFixed(1).padStart(5) + '%' +
    '  ' + r.hold.toFixed(1).padStart(5) + ' дн' +
    '  ' + (r.tin * 100).toFixed(0).padStart(5) + '%' +
    '  ' + (r.share * 100).toFixed(3).padStart(6) + '%' +
    '  $' + r.income.toFixed(2).padStart(8) +
    '  $' + r.gas.toFixed(2).padStart(4) +
    '  $' + r.net.toFixed(2).padStart(9)
  )
}
console.log('')

const best = results[0]
console.log('=== ПОБЕДИТЕЛЬ ===')
console.log('')
console.log('  ' + best.name)
console.log('  адрес пула: ' + best.addr)
console.log('  DEX: ' + best.dex)
console.log('')
console.log('  ставка            ' + (best.fee * 100).toFixed(3) + '%')
console.log('  σ/день            ' + (best.sigma * 100).toFixed(2) + '%')
console.log('  дрейф/день        ' + (best.drift * 100).toFixed(2) + '%')
console.log('  ШИРИНА ПОЛОСЫ     ±' + (best.w * 100).toFixed(1) + '%')
console.log('  держится          ' + best.hold.toFixed(1) + ' дня' + (best.hold >= 1 && best.hold <= 3 ? '  <- в заданном окне' : ''))
console.log('  время в полосе    ' + (best.tin * 100).toFixed(0) + '%')
console.log('  ре-центров/мес    ' + (30 / best.hold).toFixed(1))
console.log('')
console.log('  глубина пула      ' + (best.Lpool / 1e6).toFixed(0) + ' (L, из цепи)')
console.log('  наша ликвидность  ' + (best.Lours / 1e6).toFixed(0))
console.log('  наша доля         ' + (best.share * 100).toFixed(3) + '%')
console.log('')
console.log('  объём/сутки       $' + best.vol24.toFixed(0))
console.log('  комиссий/мес      $' + best.income.toFixed(2))
console.log('  газ/мес           $' + best.gas.toFixed(2))
console.log('  ЧИСТО/мес         $' + best.net.toFixed(2))
console.log('  на $605 это       ' + ((best.net * 12) / C * 100).toFixed(1) + '% годовых')
console.log('')

console.log('=== ПРОВЕРКА, ЧТО ШИРИНА ДЕЙСТВИТЕЛЬНО ДАЁТ 1-3 ДНЯ ===')
console.log('')
for (const r of results.slice(0, 8)) {
  const ok = r.hold >= 1 && r.hold <= 3
  console.log(
    '  ' + r.name.padEnd(20) +
    ' ±' + (r.w * 100).toFixed(1).padStart(5) + '%' +
    '  ' + r.hold.toFixed(1).padStart(5) + ' дн  ' +
    (ok ? 'OK' : 'вне окна')
  )
}
console.log('')
console.log('=== ОГРАНИЧЕНИЯ РАСЧЁТА ===')
console.log('')
console.log('  1. Доля считается по активной ликвидности на текущем тике.')
console.log('     Когда цена уходит дальше, ликвидность пула меняется —')
console.log('     оценка приблизительная, но это уже не догадка, а данные цепи.')
console.log('  2. Объём предполагается неизменным. Если пара остынет —')
console.log('     доход упадёт пропорционально.')
console.log('  3. Дрейф не вычитается (правило CALC-RULES.md). Но если он')
console.log('     большой, цена уйдёт и не вернётся — см. колонку дрейф.')
console.log('  4. Это ЧУЖИЕ пулы. Войти в них можно только через их')
console.log('     менеджер позиций, наш DEX для этого не нужен.')