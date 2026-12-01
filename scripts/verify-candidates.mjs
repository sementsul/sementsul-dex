#!/usr/bin/env node
/**
 * ФИНАЛЬНАЯ ПРОВЕРКА BTW/USDT 0.3% и ANTB/WBNB 0.25%
 *
 * ROAM отпал: 6 трейдеров по 811 сделок в сутки — накрутка.
 * Здесь проверяем, выдержат ли два оставшихся кандидата.
 *
 * Что проверяем:
 *   1. Возраст пула и траекторию цены (мем-пул на 1-й неделе — не доход).
 *   2. Устойчивость объёма: сравнить последние 24 ч с предыдущими 30 днями.
 *   3. Реальный дрейф (не вычитаем по правилу, но показываем).
 *   4. Доход по МЕДИАНЕ объёма, а не по пиковому дню.
 */
import { readFileSync } from 'node:fs'

const cache = JSON.parse(readFileSync('scripts/.pair-scan-cache.json', 'utf8'))
const GT = 'https://api.geckoterminal.com/api/v2'

const TARGETS = [
  { name: 'BTW / USDT 0.3%', addr: null, fee: 0.003 },
  { name: 'ANTB / WBNB 0.25%', addr: null, fee: 0.0025 },
  { name: 'ANTB / USDT 0.25%', addr: null, fee: 0.0025 },
  { name: 'TAG / WBNB 0.05%', addr: null, fee: 0.0005 },
  { name: 'ZEC / USDT 0.3%', addr: null, fee: 0.003 },
  { name: 'B13B / USDT 0.05%', addr: null, fee: 0.0005 },
  { name: 'BLESS / WBNB 0.01%', addr: null, fee: 0.0001 },
]
for (const t of TARGETS) {
  const p = cache.find((r) => r.name === t.name)
  if (p) t.addr = p.addr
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

function fitWidth(list, sigma, target = 2) {
  let w = sigma * Math.sqrt(target)
  for (let k = 0; k < 40; k++) {
    const h = holdDays(list, w)
    if (h > 3) { w *= 0.93; continue }
    if (h < 1) { w *= 1.07; continue }
    return { w, hold: h }
  }
  return { w, hold: holdDays(list, w) }
}

console.log('=== ПРОВЕРКА КАНДИДАТОВ НА УСТОЙЧИВОСТЬ ===')
console.log('')

const rows = []
for (const t of TARGETS) {
  if (!t.addr) { console.log('  ' + t.name + ' — адрес не найден'); continue }
  try {
    const j = await jget(GT + '/networks/bsc/pools/' + t.addr)
    const a = j.data.attributes
    const created = new Date(a.pool_created_at)
    const ageDays = (Date.now() - created.getTime()) / 86400000

    const jj = await jget(GT + '/networks/bsc/pools/' + t.addr + '/ohlcv/hour?aggregate=1&limit=720&currency=usd')
    const list = (jj.data?.attributes?.ohlcv_list ?? []).map((c) => ({
      ts: c[0], o: Number(c[1]), h: Number(c[2]), l: Number(c[3]), c: Number(c[4]), v: Number(c[5]),
    })).filter((x) => isFinite(x.c) && x.c > 0)
    if (list.length < 100) { console.log('  ' + t.name + ' — мало свечей'); continue }

    const { sigma, drift } = sigmaOf(list)
    const fit = fitWidth(list, sigma)
    const tin = timeInBand(list, fit.w)

    // объём: медиана по суткам вместо среднего
    const dailyVols = []
    for (let i = 0; i + 24 <= list.length; i += 24) {
      dailyVols.push(list.slice(i, i + 24).reduce((s, c) => s + c.v, 0))
    }
    dailyVols.sort((x, y) => x - y)
    const medDaily = dailyVols[Math.floor(dailyVols.length / 2)]
    const minDaily = dailyVols[0]
    const maxDaily = dailyVols[dailyVols.length - 1]
    const vol24 = Number(a.volume_usd.h24)

    // свежесть: объём последних суток против медианы
    const freshness = vol24 / medDaily

    const priceFirst = list[list.length - 1].c
    const priceLast = list[0].c

    rows.push({
      ...t, ageDays, sigma, drift, ...fit, tin, medDaily, minDaily, maxDaily, vol24,
      freshness, tvl: Number(a.reserve_in_usd), priceMove: priceLast / priceFirst - 1,
      traders: Number(a.transactions.h24.unique_traders),
    })
  } catch (e) {
    console.log('  ' + t.name + ' — ошибка: ' + e.message)
  }
  await new Promise((s) => setTimeout(s, 500))
}

console.log('  пара                 возраст  σ/день  дрейф/30д  объём24ч   медиана/сут  свежесть')
console.log('  ' + '-'.repeat(94))
for (const r of rows) {
  console.log(
    '  ' + r.name.padEnd(20) +
    '  ' + r.ageDays.toFixed(0).padStart(4) + ' дн' +
    '  ' + (r.sigma * 100).toFixed(2).padStart(5) + '%' +
    '  ' + ((r.priceMove >= 0 ? '+' : '') + (r.priceMove * 100).toFixed(0) + '%').padStart(9) +
    '  $' + r.vol24.toFixed(0).padStart(9) +
    '  $' + r.medDaily.toFixed(0).padStart(9) +
    '  ' + r.freshness.toFixed(2).padStart(5) + 'x'
  )
}
console.log('')

console.log('=== ДОХОД ПО МЕДИАНЕ (а не по лучшему дню) ===')
console.log('')
console.log('  пара                 полоса   держится  в_полосе  объём/сут(мед)  доход/мес  газ/мес   ЧИСТО')
console.log('  ' + '-'.repeat(110))

const GAS = 320_000 * 0.05e-9 * 552.86
const out = []
for (const r of rows) {
  const C = 605
  // доля по глубине с учётом концентрации (концентрация = 1/(2w) для полного диапазона)
  const conc = 1 / (2 * r.w)
  const share = (C * conc) / (r.tvl + C * conc)
  const income = r.medDaily * r.fee * share * r.tin * 30
  const gas = (30 / r.hold) * GAS
  out.push({ ...r, share, income, gas, net: income - gas })
  console.log(
    '  ' + r.name.padEnd(20) +
    '  ±' + (r.w * 100).toFixed(1).padStart(5) + '%' +
    '  ' + r.hold.toFixed(1).padStart(5) + ' дн' +
    '  ' + (r.tin * 100).toFixed(0).padStart(5) + '%' +
    '  $' + r.medDaily.toFixed(0).padStart(11) +
    '  $' + income.toFixed(2).padStart(8) +
    '  $' + gas.toFixed(2).padStart(4) +
    '  $' + (income - gas).toFixed(2).padStart(8)
  )
}
console.log('')

out.sort((a, b) => b.net - a.net)
const best = out[0]

console.log('=== ПОБЕДИТЕЛЬ ПО МЕДИАНЕ ===')
console.log('')
console.log('  ' + best.name)
console.log('  адрес           ' + best.addr)
console.log('  возраст пула    ' + best.ageDays.toFixed(0) + ' дней')
console.log('  трейдеров/сут   ' + best.traders)
console.log('')
console.log('  σ/день          ' + (best.sigma * 100).toFixed(2) + '%')
console.log('  цена за 30 дн   ' + ((best.priceMove >= 0 ? '+' : '') + (best.priceMove * 100).toFixed(0)) + '%')
console.log('  полоса          ±' + (best.w * 100).toFixed(1) + '%')
console.log('  держится        ' + best.hold.toFixed(1) + ' дня')
console.log('  в полосе        ' + (best.tin * 100).toFixed(0) + '%')
console.log('  ре-центров/мес  ' + (30 / best.hold).toFixed(1))
console.log('')
console.log('  глубина пула    $' + best.tvl.toFixed(0))
console.log('  наша доля       ' + (best.share * 100).toFixed(2) + '%')
console.log('  объём медиана   $' + best.medDaily.toFixed(0) + '/сутки')
console.log('  объём минимум   $' + best.minDaily.toFixed(0) + '/сутки (худший день)')
console.log('')
console.log('  комиссий/мес    $' + best.income.toFixed(2))
console.log('  газ/мес         $' + best.gas.toFixed(2))
console.log('  ЧИСТО/мес       $' + best.net.toFixed(2))
console.log('  годовых         ' + ((best.net * 12) / 605 * 100).toFixed(0) + '%')
console.log('')

console.log('=== В ХУДШИЙ ДЕНЬ ===')
console.log('')
const worst = best.minDaily * best.fee * best.share * best.tin * 30
console.log('  при минимальном объёме за 30 дней:')
console.log('    комиссий/мес  $' + worst.toFixed(2))
console.log('    газ/мес       $' + best.gas.toFixed(2))
console.log('    ЧИСТО/мес     $' + (worst - best.gas).toFixed(2))
console.log('')

console.log('=== ЧТО МОЖЕТ ПОЙТИ НЕ ТАК ===')
console.log('')
console.log('  1. Объём может исчезнуть. Мем-пары живут неделями.')
console.log('     Проверка «свежести»: если объём24ч сильно выше медианы,')
console.log('     пара на пике и скоро остынет.')
for (const r of rows) {
  if (r.freshness > 1.5) console.log('     ' + r.name + ': ' + r.freshness.toFixed(1) + 'x медианы — на пике')
  else if (r.freshness < 0.6) console.log('     ' + r.name + ': ' + r.freshness.toFixed(1) + 'x медианы — остывает')
}
console.log('')
console.log('  2. Другие LP тоже концентрируются. Наша доля упадёт, если')
console.log('     кто-то встанет в ту же полосу с большим капиталом.')
console.log('  3. Дрейф не вычитается по правилу, но при большом минусе')
console.log('     цена уйдёт и не вернётся.')
console.log('  4. Это ЧУЖИЕ пулы. Войти можно только через их менеджер позиций.')