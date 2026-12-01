#!/usr/bin/env node
/**
 * СВОЙ ПУЛ BTW/USDT — что реально получится.
 *
 * ─── ИСПРАВЛЕНА ОШИБКА ПРОШЛОЙ ВЕРСИИ ───────────────────────────────────
 * Проскальзывание нашего пула считалось как X/(2C). Это неверно:
 * потеряна ширина полосы, и результат не зависел от неё — явный признак ошибки.
 *
 * Точный вывод для капитала C в полосе ±w:
 *   L = C / (sqrt(P)·w)                из  V_quote = L·sqrt(P)·w
 *   sqrt(P')/sqrt(P) = 1 + X·w/C       при добавлении X котируемого токена
 *   издержки (в долях суммы) = w·X/C
 *
 *   Ёмкость в одну сторону = C/2 — от w НЕ зависит.
 *
 * Для полнодиапазонного пула: издержки = 2·X/TVL.
 * Обе формулы согласованы с проверенным cost = f·S + (w/C)·S².
 */
const RPC = 'https://bsc-rpc.publicnode.com'
const FACTORY = '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'
const UNI_POOL = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'
const GT = 'https://api.geckoterminal.com/api/v2'
const C = 605
const P_BNB = 552.86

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
      await new Promise((s) => setTimeout(s, 600))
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

// symbol() может вернуть string ИЛИ bytes32 — обрабатываем оба
async function sym(addr) {
  try {
    const r = await rpc(addr, '0x95d89b41')
    const body = r.slice(2)
    const first = BigInt('0x' + body.slice(0, 64))
    if (first === 32n) {
      const len = Number(BigInt('0x' + body.slice(64, 128)))
      return Buffer.from(body.slice(128, 128 + len * 2), 'hex').toString('utf8').replace(/\0/g, '')
    }
    return Buffer.from(body.slice(0, 64), 'hex').toString('utf8').replace(/\0/g, '')
  } catch { return '?' }
}

console.log('=== СВОЙ ПУЛ BTW/USDT ===')
console.log('')

// ─── тиры ─────────────────────────────────────────────────────────────────
const len = Number(BigInt(await rpc(FACTORY, '0x11b32601')))
const pad = (n) => n.toString(16).padStart(64, '0')
const tiers = []
for (let i = 0; i < len; i++) {
  const fee = Number(BigInt(await rpc(FACTORY, '0x230ed44a' + pad(i))))
  const sp = Number(BigInt(await rpc(FACTORY, '0x35fb8cf4' + pad(fee))))
  tiers.push({ fee, sp })
}
console.log('=== ТИРЫ НАШЕЙ ФАБРИКИ (из цепи) ===')
console.log('')
for (let i = 0; i < tiers.length; i++) {
  console.log('  [' + i + '] ' + (tiers[i].fee / 1e4).toFixed(3) + '%   tickSpacing=' + tiers[i].sp)
}
console.log('')
console.log('  тира 0.3% НЕТ. Ближайшие: 0.25% и 1%.')
console.log('')

// ─── чужой пул ────────────────────────────────────────────────────────────
const [liqHex, slot0Hex, t0Hex, t1Hex] = await Promise.all([
  rpc(UNI_POOL, '0x1a686502'),
  rpc(UNI_POOL, '0x3850c7bd'),
  rpc(UNI_POOL, '0x0dfe1681'),
  rpc(UNI_POOL, '0xd21220a7'),
])
const sqrtP = Number(BigInt('0x' + slot0Hex.slice(2, 66)))
const Praw = sqrtP ** 2 / 2 ** 192
const t0 = '0x' + t0Hex.slice(26)
const t1 = '0x' + t1Hex.slice(26)
const sym0 = await sym(t0)
const sym1 = await sym(t1)
const dec0 = Number(BigInt(await rpc(t0, '0x313ce567')))
const dec1 = Number(BigInt(await rpc(t1, '0x313ce567')))
const PRICE = Praw * 10 ** (dec0 - dec1)

const meta = await jget(GT + '/networks/bsc/pools/' + UNI_POOL)
const ma = meta.data.attributes
const TVL_UNI = Number(ma.reserve_in_usd)
const VOL_UNI = Number(ma.volume_usd.h24)
const FEE_UNI = 0.003

console.log('=== ЧУЖОЙ ПУЛ (ЭТАЛОН) ===')
console.log('')
console.log('  ' + sym0 + ' / ' + sym1 + '   ' + UNI_POOL + '  (Uniswap)')
console.log('  цена        1 ' + sym0 + ' = ' + PRICE.toPrecision(6) + ' ' + sym1)
console.log('  TVL         $' + TVL_UNI.toFixed(0))
console.log('  объём h24   $' + VOL_UNI.toFixed(0))
console.log('  ставка      ' + (FEE_UNI * 100).toFixed(2) + '%')
console.log('')

const ourCost = (S, w, f) => f + (w * S) / C
const uniCost = (S) => FEE_UNI + (2 * S) / TVL_UNI

console.log('=== ИЗДЕРЖКИ ТРЕЙДЕРА (комиссия + проскальзывание) ===')
console.log('')
const BANDS = [0.0025, 0.005, 0.01, 0.02, 0.05, 0.10, 0.24]
const SIZES = [10, 30, 100, 200, 302]

for (const fee of [0.0025, 0.01]) {
  console.log('  --- наш тир ' + (fee * 100).toFixed(2) + '% ---')
  console.log('')
  console.log('  полоса  ' + SIZES.map((s) => ('$' + s).padStart(11)).join('') + '   ёмкость')
  console.log('  ' + '-'.repeat(96))
  for (const w of BANDS) {
    const cap = C / 2
    const cells = SIZES.map((S) => {
      if (S > cap) return '  не пройдёт'
      const c = ourCost(S, w, fee)
      const u = uniCost(S)
      return ((c * 100).toFixed(2) + '%' + (c < u ? '✓' : ' ')).padStart(11)
    })
    console.log('  ±' + (w * 100).toFixed(2).padStart(5) + '%' + cells.join('') + '   $' + cap.toFixed(0))
  }
  console.log('  ' + '-'.repeat(96))
  console.log('  Uniswap ' + SIZES.map((S) => ((uniCost(S) * 100).toFixed(2) + '%').padStart(11)).join('') + '   $' + TVL_UNI.toFixed(0))
  console.log('')
  console.log('  ✓ = наш пул дешевле для трейдера')
  console.log('')
}

console.log('=== ПРИ КАКОЙ ШИРИНЕ МЫ ВЫИГРЫВАЕМ ===')
console.log('')
console.log('  Условие: f_ours + w·S/C  <  0.003 + 2·S/TVL')
console.log('')
console.log('  сумма сделки   макс. ширина для тира 0.25%   для тира 1%')
console.log('  ' + '-'.repeat(64))
for (const S of [10, 30, 50, 100, 200, 302]) {
  const w25 = ((0.003 - 0.0025 + (2 * S) / TVL_UNI) * C) / S
  const w1000 = ((0.003 - 0.01 + (2 * S) / TVL_UNI) * C) / S
  console.log(
    '  $' + String(S).padEnd(12) +
    (w25 > 0 ? '±' + (w25 * 100).toFixed(2) + '%' : 'невозможно').padStart(20) +
    (w1000 > 0 ? '±' + (w1000 * 100).toFixed(2) + '%' : ' невозможно').padStart(18)
  )
}
console.log('')
console.log('  Тир 1% проигрывает при любой ширине: 1% комиссии больше,')
console.log('  чем 0.3% + всё проскальзывание в чужом пуле.')
console.log('  Тир 0.25% выигрывает при полосе примерно до ±1.2%.')
console.log('')

// ─── выживание узкой полосы ─────────────────────────────────────────────
const jj = await jget(GT + '/networks/bsc/pools/' + UNI_POOL + '/ohlcv/hour?aggregate=1&limit=720&currency=usd')
const list = (jj.data?.attributes?.ohlcv_list ?? []).map((c) => ({
  ts: c[0], c: Number(c[4]), h: Number(c[2]), l: Number(c[3]), v: Number(c[5]),
})).filter((x) => isFinite(x.c) && x.c > 0)

function holdHours(w) {
  const chron = [...list].reverse()
  let center = chron[0].c, start = 0
  const holds = []
  for (let i = 1; i < chron.length; i++) {
    if (Math.abs(chron[i].c / center - 1) > w) {
      holds.push(i - start)
      center = chron[i].c
      start = i
    }
  }
  holds.push(Math.max(1, chron.length - start))
  return holds.reduce((a, b) => a + b, 0) / holds.length
}

console.log('=== ВЫЖИВАЕТ ЛИ УЗКАЯ ПОЛОСА ===')
console.log('')
console.log('  BTW движется на 17% в сутки.')
console.log('')
console.log('  полоса   держится   ре-центров/сутки   газ/мес')
console.log('  ' + '-'.repeat(56))
const GAS = 320_000 * 0.05e-9 * P_BNB
for (const w of [0.0025, 0.005, 0.01, 0.02, 0.05, 0.10, 0.24]) {
  const h = holdHours(w)
  const perDay = 24 / h
  const gas = perDay * 30 * GAS
  console.log(
    '  ±' + (w * 100).toFixed(2).padStart(5) + '%' +
    '   ' + (h >= 1 ? h.toFixed(1) + ' ч' : (h * 60).toFixed(0) + ' мин').padStart(8) +
    '       ' + perDay.toFixed(1).padStart(6) +
    '          $' + gas.toFixed(2).padStart(6)
  )
}
console.log('')
console.log('  Газ копеечный, но каждый ре-центр — это действие или бот,')
console.log('  и в момент выхода из полосы комиссии не собираются вообще.')
console.log('')

console.log('=== ДОХОД СВОЕГО ПУЛА ===')
console.log('')
console.log('  В своём пуле 100% комиссий, но объём — только наш.')
console.log('')
console.log('  цель/мес   тир 0.25% нужен объём   тир 1% нужен объём')
console.log('  ' + '-'.repeat(58))
for (const target of [5, 19.41, 50, 100, 167]) {
  console.log('  $' + String(target).padEnd(9) +
    '$' + ((target / 30) / 0.0025).toFixed(0).padStart(12) + '/день' +
    '$' + ((target / 30) / 0.01).toFixed(0).padStart(18) + '/день')
}
console.log('')
console.log('  Через пул Uniswap сейчас идёт $' + VOL_UNI.toFixed(0) + '/день.')
console.log('')

console.log('=== ИТОГ ===')
console.log('')
console.log('  1. Тира 0,3% у нас нет. Есть 0,25% и 1%.')
console.log('')
console.log('  2. При широкой полосе свой пул проигрывает катастрофически:')
console.log('     ±24% на $605 даёт издержки 4% на сделку $100 против 0,45% у Uniswap.')
console.log('     В 9 раз хуже. Никто к нам не пойдёт.')
console.log('')
console.log('  3. При УЗКОЙ полосе (±1%) свой пул дешевле Uniswap для сделок')
console.log('     примерно до $100. Это единственная рабочая конфигурация.')
console.log('')
console.log('  4. Но ±1% на BTW вылетает за час. Нужен бот, двигающий полосу.')
console.log('')
console.log('  5. Ёмкость $302 в одну сторону не обходится никакой шириной.')
console.log('     Сделка на $500 к нам физически не пройдёт.')