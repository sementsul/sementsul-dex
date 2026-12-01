#!/usr/bin/env node
/**
 * ФИНАЛ: пересчёт по НАСТОЯЩЕЙ ликвидности из цепи.
 *
 * ─── ИСПРАВЛЕНА ОШИБКА В ПРЕДЫДУЩЕМ РАСЧЁТЕ ─────────────────────────────
 * В verify-candidates.mjs доля считалась как
 *     conc = 1/(2w),  share = C*conc/(TVL + C*conc)
 * Это НЕВЕРНО. Правильный вывод:
 *
 *   Стоимость позиции в token1 при цене P и полосе ±w:
 *       V1 = L * sqrt(P) * w        (для малых w, проверено разложением)
 *   значит  L_ours = C1 / (sqrt(P) * w)
 *
 *   Для полнодиапазонной позиции (w = 1): L_full = TVL1 / sqrt(P)
 *
 *   Доля = L_ours / (L_ours + L_pool)
 *   Если бы весь пул был полнодиапазонным:
 *       доля = C / (C + TVL*w)
 *   а НЕ C/(C + 2*TVL*w). Прошлая формула занижала TVL вдвое
 *   и завышала нашу долю.
 *
 * Но ещё точнее — брать L_pool прямо из цепи: pool.liquidity().
 * Это ровно сумма всех позиций, покрывающих текущую цену.
 * TVL для этого не годится: в V3 почти вся ликвидность сконцентрирована,
 * и из одного TVL активную L не вывести.
 */
import { readFileSync } from 'node:fs'

const RPC = 'https://bsc-rpc.publicnode.com'
const GT = 'https://api.geckoterminal.com/api/v2'
const C = 605
const P_BNB = 552.86
const GAS = 320_000 * 0.05e-9 * P_BNB

const cache = JSON.parse(readFileSync('scripts/.pair-scan-cache.json', 'utf8'))

const NAMES = [
  'BTW / USDT 0.3%',
  'ANTB / WBNB 0.25%',
  'ANTB / USDT 0.25%',
  'ZEC / USDT 0.3%',
  'B13B / USDT 0.05%',
  'TAG / WBNB 0.05%',
  'BLESS / WBNB 0.01%',
]

const KNOWN_USD = {
  '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': P_BNB, // WBNB
  '0x55d398326f99059ff775485246999027b3197955': 1,     // USDT
  '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': 1,     // USDC
}

async function rpc(to, data) {
  for (let a = 0; a < 4; a++) {
    try {
      const r = await fetch(RPC, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
      })
      const j = await r.json()
      if (j.error) throw new Error(j.error.message)
      return j.result
    } catch (e) {
      if (a === 3) throw e
      await new Promise((s) => setTimeout(s, 800))
    }
  }
}

async function jget(url) {
  for (let a = 0; a < 5; a++) {
    const r = await fetch(url, { headers: { accept: 'application/json' } })
    if (r.status === 429) { await new Promise((s) => setTimeout(s, 2500 * (a + 1))); continue }
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return await r.json()
  }
  throw new Error('429')
}

const DEC = {}
async function dec(token) {
  const t = token.toLowerCase()
  if (DEC[t] !== undefined) return DEC[t]
  DEC[t] = Number(BigInt(await rpc(t, '0x313ce567')))
  return DEC[t]
}

async function poolState(addr) {
  const [liqHex, slot0Hex, t0Hex, t1Hex] = await Promise.all([
    rpc(addr, '0x1a686502'),
    rpc(addr, '0x3850c7bd'),
    rpc(addr, '0x0dfe1681'),
    rpc(addr, '0xd21220a7'),
  ])
  return {
    L: BigInt(liqHex),
    sqrtP: BigInt('0x' + slot0Hex.slice(2, 66)),
    t0: '0x' + t0Hex.slice(26),
    t1: '0x' + t1Hex.slice(26),
  }
}

function sigmaOf(list) {
  const cl = list.map((x) => x.c)
  const rets = []
  for (let i = 1; i < cl.length; i++) rets.push(Math.log(cl[i] / cl[i - 1]))
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length
  const v = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1)
  return { sigma: Math.sqrt(v) * Math.sqrt(24), drift: mean * 24 }
}

function holdDays(list, w) {
  const cl = list.map((x) => x.c)
  let center = cl[0], start = 0
  const holds = []
  for (let i = 1; i < cl.length; i++) {
    if (Math.abs(cl[i] / center - 1) > w) { holds.push((i - start) / 24); center = cl[i]; start = i }
  }
  holds.push((cl.length - 1 - start) / 24)
  return holds.reduce((a, b) => a + b, 0) / holds.length
}

function timeInBand(list, w) {
  const cl = list.map((x) => x.c)
  let center = cl[0], inside = 0
  for (let i = 1; i < cl.length; i++) {
    if (Math.abs(cl[i] / center - 1) > w) center = cl[i]
    else inside++
  }
  return inside / (cl.length - 1)
}

function fitWidth(list, sigma) {
  let w = sigma * Math.sqrt(2)
  for (let k = 0; k < 50; k++) {
    const h = holdDays(list, w)
    if (h > 3) { w *= 0.93; continue }
    if (h < 1) { w *= 1.07; continue }
    return { w, hold: h }
  }
  return { w, hold: holdDays(list, w) }
}

console.log('=== ПЕРЕСЧЁТ ПО ЛИКВИДНОСТИ ИЗ ЦЕПИ ===')
console.log('')
console.log('  капитал $' + C + ', газ на ре-центр $' + GAS.toFixed(4))
console.log('  доля = L_наша / (L_наша + L_пула), L_наша = C1 / (sqrt(P)·w)')
console.log('')

const rows = []
for (const name of NAMES) {
  const p = cache.find((r) => r.name === name)
  if (!p) { console.log('  ' + name + ' — нет в кэше'); continue }
  try {
    const meta = await jget(GT + '/networks/bsc/pools/' + p.addr)
    const a = meta.data.attributes
    const ageDays = (Date.now() - new Date(a.pool_created_at).getTime()) / 86400000

    const st = await poolState(p.addr)
    if (st.L === 0n) { console.log('  ' + name + ' — L = 0, пул пуст'); continue }

    const qUsd = KNOWN_USD[st.t1.toLowerCase()]
    if (!qUsd) { console.log('  ' + name + ' — quote ' + st.t1 + ' не в списке'); continue }
    const d1 = await dec(st.t1)

    const Praw = Number(st.sqrtP) ** 2 / 2 ** 192
    const C1raw = (C / qUsd) * 10 ** d1

    const jj = await jget(GT + '/networks/bsc/pools/' + p.addr + '/ohlcv/hour?aggregate=1&limit=720&currency=usd')
    const list = (jj.data?.attributes?.ohlcv_list ?? []).map((c) => ({
      ts: c[0], o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5]),
    })).filter((x) => isFinite(x.c) && x.c > 0)
    if (list.length < 100) { console.log('  ' + name + ' — мало свечей'); continue }

    const { sigma, drift } = sigmaOf(list)
    const fit = fitWidth(list, sigma)
    const tin = timeInBand(list, fit.w)

    const dailyVols = []
    for (let i = 0; i + 24 <= list.length; i += 24) {
      dailyVols.push(list.slice(i, i + 24).reduce((s, c) => s + c.v, 0))
    }
    dailyVols.sort((x, y) => x - y)
    const medDaily = dailyVols[Math.floor(dailyVols.length / 2)]
    const minDaily = dailyVols[0]
    const vol24 = Number(a.volume_usd.h24)
    const nTx = Number(a.transactions.h24.buys) + Number(a.transactions.h24.sells)
    const traders = Number(a.transactions.h24.unique_traders)

    const Lours = C1raw / (Math.sqrt(Praw) * fit.w)
    const Lpool = Number(st.L)
    const share = Lours / (Lours + Lpool)

    // реальное TVL по цене и ликвидности для контроля
    const tvl = Number(a.reserve_in_usd)

    const fee = Number(name.match(/([\d.]+)%/)[1]) / 100
    const income = medDaily * fee * share * tin * 30
    const gas = (30 / fit.hold) * GAS
    const worst = minDaily * fee * share * tin * 30

    rows.push({
      name, addr: p.addr, ageDays, sigma, drift, w: fit.w, hold: fit.hold, tin,
      medDaily, minDaily, vol24, fee, share, Lpool, Lours, tvl, traders, nTx,
      income, gas, net: income - gas, worst, worstNet: worst - gas,
      perTrader: nTx / Math.max(1, traders),
      priceMove: list[0].c / list[list.length - 1].c - 1,
    })
  } catch (e) {
    console.log('  ' + name + ' — ошибка: ' + e.message.slice(0, 70))
  }
  await new Promise((s) => setTimeout(s, 400))
}

console.log('  пара                 возраст  трейд/сут  возраст_пула  L_пула        L_наша        доля')
console.log('  ' + '-'.repeat(100))
for (const r of rows) {
  console.log(
    '  ' + r.name.padEnd(20) +
    '  ' + r.ageDays.toFixed(0).padStart(4) + ' дн' +
    '  ' + String(r.nTx).padStart(8) +
    '  ' + String(r.traders).padStart(8) + ' чел' +
    '  ' + (r.Lpool / 1e6).toFixed(1).padStart(11) +
    '  ' + (r.Lours / 1e6).toFixed(1).padStart(11) +
    '  ' + (r.share * 100).toFixed(3).padStart(6) + '%'
  )
}
console.log('')

rows.sort((a, b) => b.net - a.net)

console.log('=== ДОХОД ===')
console.log('')
console.log('  пара                 полоса   держ.  в_пол.  объём(мед)   доход/мес   худший   ЧИСТО    годовых')
console.log('  ' + '-'.repeat(108))
for (const r of rows) {
  console.log(
    '  ' + r.name.padEnd(20) +
    '  ±' + (r.w * 100).toFixed(1).padStart(5) + '%' +
    '  ' + r.hold.toFixed(1).padStart(4) + 'д' +
    '  ' + (r.tin * 100).toFixed(0).padStart(4) + '%' +
    '  $' + r.medDaily.toFixed(0).padStart(9) +
    '  $' + r.income.toFixed(0).padStart(8) +
    '  $' + r.worst.toFixed(0).padStart(6) +
    '  $' + r.net.toFixed(0).padStart(6) +
    '  ' + ((r.net * 12) / C * 100).toFixed(0).padStart(6) + '%'
  )
}
console.log('')

// ─── проверка на накрутку ────────────────────────────────────────────────
console.log('=== ПРОВЕРКА НА НАКРУТКУ ===')
console.log('')
console.log('  норма: 1-5 сделок на трейдера. Бот/ММ: 50-500. Накрутка: >500.')
console.log('')
for (const r of rows) {
  const v = r.perTrader > 500 ? 'НАКРУТКА' : r.perTrader > 50 ? 'бот/ММ' : 'похоже на реальное'
  console.log('  ' + r.name.padEnd(20) + ' ' + r.perTrader.toFixed(0).padStart(6) + ' сделок/чел   ' + v)
}
console.log('')

// ─── проверка на молодость пула ─────────────────────────────────────────
console.log('=== ВОЗРАСТ ПУЛА ===')
console.log('')
console.log('  Моложе 30 дней — «медиана за 30 дней» на самом деле короче,')
console.log('  и объём может быть стартовым всплеском, а не потоком.')
console.log('')
for (const r of rows) {
  const v = r.ageDays < 30 ? 'МОЛОДОЙ — данных меньше месяца' : r.ageDays < 90 ? 'недавний' : 'зрелый'
  console.log('  ' + r.name.padEnd(20) + ' ' + r.ageDays.toFixed(0).padStart(4) + ' дн   ' + v)
}
console.log('')

// ─── свежесть ───────────────────────────────────────────────────────────
console.log('=== СВЕЖЕСТЬ ОБЪЁМА (последние сутки против медианы) ===')
console.log('')
for (const r of rows) {
  const f = r.vol24 / r.medDaily
  const v = f > 2 ? 'на пике — скоро остынет' : f > 1.3 ? 'выше нормы' : f < 0.7 ? 'остывает' : 'стабильно'
  console.log('  ' + r.name.padEnd(20) + ' ' + f.toFixed(2).padStart(5) + 'x   ' + v)
}
console.log('')

// ─── итог ───────────────────────────────────────────────────────────────
const good = rows.filter((r) => r.perTrader < 500 && r.ageDays >= 30)
good.sort((a, b) => b.net - a.net)

console.log('=== ИТОГ: ПРОШЛИ ВСЕ ПРОВЕРКИ ===')
console.log('')
if (good.length === 0) {
  console.log('  НИ ОДНА пара не прошла все фильтры одновременно.')
} else {
  console.log('  пара                 полоса   держ.  доход/мес   худший   ЧИСТО')
  console.log('  ' + '-'.repeat(72))
  for (const r of good) {
    console.log(
      '  ' + r.name.padEnd(20) +
      '  ±' + (r.w * 100).toFixed(1).padStart(5) + '%' +
      '  ' + r.hold.toFixed(1).padStart(4) + 'д' +
      '  $' + r.income.toFixed(0).padStart(8) +
      '  $' + r.worst.toFixed(0).padStart(6) +
      '  $' + r.net.toFixed(0).padStart(6)
    )
  }
  console.log('')
  const b = good[0]
  console.log('  ЛУЧШАЯ: ' + b.name)
  console.log('  адрес   ' + b.addr)
  console.log('')
  console.log('  полоса            ±' + (b.w * 100).toFixed(1) + '%')
  console.log('  двигать раз в     ' + b.hold.toFixed(1) + ' дня')
  console.log('  время в полосе    ' + (b.tin * 100).toFixed(0) + '%')
  console.log('  наша доля         ' + (b.share * 100).toFixed(3) + '%')
  console.log('  комиссий/мес      $' + b.income.toFixed(0))
  console.log('  ЧИСТО/мес         $' + b.net.toFixed(0))
  console.log('  в худший день     $' + b.worstNet.toFixed(0) + '/мес')
}
console.log('')