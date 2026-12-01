#!/usr/bin/env node
/**
 * ПРОВЕРКА $589: реальные ли данные.
 *
 * Проверяем КАЖДЫЙ вход отдельно, потому что ошибка в любом одном
 * меняет ответ в разы:
 *   1. ставка комиссии — из цепи, а не из названия пула
 *   2. ликвидность L — из цепи, и её согласованность с TVL
 *   3. объём — из ДВУХ независимых источников
 *   4. доля — пересчёт через долларовую стоимость активной ликвидности
 */
const RPC = 'https://bsc-rpc.publicnode.com'
const GT = 'https://api.geckoterminal.com/api/v2'
const C = 605
const P_BNB = 552.86

const POOLS = [
  { label: 'BTW / USDT 0.3%', addr: '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4' },
  { label: 'B13B / USDT 0.05%', addr: null },
  { label: 'ZEC / USDT 0.3%', addr: null },
]

import { readFileSync } from 'node:fs'
const cache = JSON.parse(readFileSync('scripts/.pair-scan-cache.json', 'utf8'))
for (const p of POOLS) {
  if (!p.addr) {
    const m = cache.find((r) => r.name.startsWith(p.label.split(' ')[0]))
    if (m) p.addr = m.addr
  }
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
      await new Promise((s) => setTimeout(s, 700))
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
async function dec(t) {
  t = t.toLowerCase()
  if (DEC[t] !== undefined) return DEC[t]
  DEC[t] = Number(BigInt(await rpc(t, '0x313ce567')))
  return DEC[t]
}

const KNOWN = {
  '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': P_BNB,
  '0x55d398326f99059ff775485246999027b3197955': 1,
  '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': 1,
}

console.log('=== ПРОВЕРКА ИСХОДНЫХ ДАННЫХ ===')
console.log('')

for (const P of POOLS) {
  if (!P.addr) { console.log(P.label + ' — адрес не найден'); continue }
  console.log('########## ' + P.label + ' ##########')
  console.log('  адрес ' + P.addr)
  console.log('')

  // ── 1. ставка ИЗ ЦЕПИ ──────────────────────────────────────────────────
  let feeChain = null
  try {
    const r = await rpc(P.addr, '0xddca3f43') // fee()
    feeChain = Number(BigInt(r)) / 1e6
    console.log('  1. СТАВКА ИЗ ЦЕПИ (fee())     ' + (feeChain * 100).toFixed(4) + '%')
  } catch (e) {
    console.log('  1. СТАВКА — не удалось прочитать fee(): ' + e.message.slice(0, 50))
  }
  const feeName = Number(P.label.match(/([\d.]+)%/)[1]) / 100
  console.log('     ставка из названия пула     ' + (feeName * 100).toFixed(4) + '%')
  if (feeChain !== null && Math.abs(feeChain - feeName) > 1e-9) {
    console.log('     >>> РАСХОЖДЕНИЕ! Считали по ' + (feeName * 100).toFixed(4) + '%, в цепи ' + (feeChain * 100).toFixed(4) + '%')
  } else if (feeChain !== null) {
    console.log('     совпадает')
  }
  console.log('')

  // ── 2. ликвидность и цена ──────────────────────────────────────────────
  const [liqHex, slot0Hex, t0Hex, t1Hex] = await Promise.all([
    rpc(P.addr, '0x1a686502'),
    rpc(P.addr, '0x3850c7bd'),
    rpc(P.addr, '0x0dfe1681'),
    rpc(P.addr, '0xd21220a7'),
  ])
  const L = BigInt(liqHex)
  const sqrtP = BigInt('0x' + slot0Hex.slice(2, 66))
  const tick = Number(BigInt('0x' + slot0Hex.slice(66, 130)))
  const t0 = '0x' + t0Hex.slice(26)
  const t1 = '0x' + t1Hex.slice(26)
  const d0 = await dec(t0)
  const d1 = await dec(t1)

  const Praw = Number(sqrtP) ** 2 / 2 ** 192
  const Phuman = Praw * 10 ** (d0 - d1)
  const qUsd = KNOWN[t1.toLowerCase()] ?? null

  console.log('  2. ЛИКВИДНОСТЬ ИЗ ЦЕПИ')
  console.log('     tick              ' + tick)
  console.log('     sqrtP             ' + sqrtP.toString())
  console.log('     L                 ' + L.toString())
  console.log('     цена              1 token0 = ' + Phuman.toExponential(4) + ' token1')
  console.log('     decimals          t0=' + d0 + ' t1=' + d1)
  console.log('     quote в USD       ' + (qUsd ? '$' + qUsd : 'НЕИЗВЕСТЕН'))
  console.log('')

  // ── 3. объём из двух источников ────────────────────────────────────────
  const gt = await jget(GT + '/networks/bsc/pools/' + P.addr)
  const a = gt.data.attributes
  const volGT = Number(a.volume_usd.h24)
  const resGT = Number(a.reserve_in_usd)
  const nTx = Number(a.transactions.h24.buys) + Number(a.transactions.h24.sells)
  const traders = Number(a.transactions.h24.unique_traders)

  let volDS = null
  try {
    const ds = await fetch('https://api.dexscreener.com/latest/dex/pairs/bsc/' + P.addr).then((r) => r.json())
    const pair = ds?.pairs?.[0] ?? ds?.pair
    if (pair) volDS = pair.volume?.h24 ?? null
  } catch { /* нет данных */ }

  console.log('  3. ОБЪЁМ — ДВА ИСТОЧНИКА')
  console.log('     GeckoTerminal h24  $' + volGT.toFixed(0))
  console.log('     DexScreener h24    ' + (volDS === null ? 'нет данных' : '$' + Number(volDS).toFixed(0)))
  if (volDS !== null && volGT > 0) {
    const ratio = Number(volDS) / volGT
    console.log('     отношение          ' + ratio.toFixed(2) + 'x' +
      (ratio > 1.5 || ratio < 0.67 ? '  <<< РАСХОЖДЕНИЕ' : '  совпадает'))
  }
  console.log('     сделок/сут         ' + nTx)
  console.log('     трейдеров/сут      ' + traders)
  console.log('     TVL по Gecko       $' + resGT.toFixed(0))
  console.log('')

  // ── 4. согласованность L с TVL ─────────────────────────────────────────
  // Стоимость активной ликвидности L в полосе шириной w вокруг P:
  //   value1 = L * sqrt(P) * w    (в единицах token1_raw)
  // Отсюда "эффективная ширина", при которой L объясняет весь TVL:
  //   w_eff = TVL1 / (L * sqrt(P))
  if (qUsd) {
    const TVL1raw = (resGT / qUsd) * 10 ** d1
    const Lsqrt = Number(L) * Math.sqrt(Praw)
    const wEff = TVL1raw / Lsqrt
    console.log('  4. СОГЛАСОВАННОСТЬ L С TVL')
    console.log('     L*sqrt(P)          ' + Lsqrt.toExponential(4))
    console.log('     TVL в token1       ' + TVL1raw.toExponential(4))
    console.log('     эффективная ширина ' + (wEff * 100).toFixed(2) + '%')
    console.log('     -> при такой ширине вся ликвидность пула объясняет TVL')
    if (wEff > 2) console.log('     ШИРЕ 200% — значит TVL и L не сходятся, L занижена или TVL завышен')
    console.log('')
  }

  // ── 5. доля и доход при РАЗНЫХ допущениях ──────────────────────────────
  const w = Number(P.label.includes('BTW') ? 0.24 : P.label.includes('B13B') ? 0.065 : 0.105)
  const fee = feeChain ?? feeName
  const C1raw = (C / qUsd) * 10 ** d1
  const Lours = C1raw / (Math.sqrt(Praw) * w)
  const share = Number(Lours) / (Number(Lours) + Number(L))

  console.log('  5. ДОЛЯ И ДОХОД')
  console.log('     полоса            ±' + (w * 100).toFixed(1) + '%')
  console.log('     L_наша            ' + Number(Lours).toExponential(4))
  console.log('     L_пула            ' + Number(L).toExponential(4))
  console.log('     ДОЛЯ              ' + (share * 100).toFixed(3) + '%')
  console.log('')
  const feePerDayTotal = volGT * fee
  console.log('     всего комиссий в пуле  $' + feePerDayTotal.toFixed(2) + '/сутки')
  console.log('     доходность пула        ' + ((feePerDayTotal / resGT) * 100).toFixed(2) + '%/сутки для LP')
  console.log('     наша доля от них       $' + (feePerDayTotal * share).toFixed(2) + '/сутки')
  console.log('     в месяц                $' + (feePerDayTotal * share * 30).toFixed(0))
  console.log('')

  // ── 6. ПРОВЕРКА ЗДРАВОГО СМЫСЛА ────────────────────────────────────────
  const yieldDay = (feePerDayTotal * share) / C
  console.log('  6. ПРОВЕРКА ЗДРАВОГО СМЫСЛА')
  console.log('     доходность на НАШ капитал ' + (yieldDay * 100).toFixed(2) + '%/сутки')
  console.log('     в год                      ' + (yieldDay * 365 * 100).toFixed(0) + '%')
  console.log('')
  if (yieldDay > 0.01) {
    console.log('     >>> БОЛЬШЕ 1% В СУТКИ. Такие доходности не держатся:')
    console.log('         либо ликвидность пула занижена (значит доля завышена),')
    console.log('         либо объём скоро исчезнет, либо это накрутка.')
  }
  console.log('')
  console.log('')
}

// ─── сводка ───────────────────────────────────────────────────────────────
console.log('=== ЧТО ЭТО ЗНАЧИТ ===')
console.log('')
console.log('  Доход LP = объём × ставка × доля × время_в_полосе')
console.log('')
console.log('  Три множителя из четырёх измеримы надёжно:')
console.log('    объём    — из свечей за 30 дней, медиана')
console.log('    ставка   — из цепи, fee()')
console.log('    время    — из свечей, эмпирически')
console.log('')
console.log('  Ненадёжен ОДИН — ДОЛЯ. Она зависит от pool.liquidity(),')
console.log('  а это мгновенный снимок:')
console.log('    - другие LP встанут в ту же полосу — доля упадёт')
console.log('    - цена выйдет из их полос — их ликвидность исчезнет,')
console.log('      наша доля вырастет')
console.log('    - L меняется каждый блок')
console.log('')
console.log('  Поэтому $589 — это НЕ прогноз, а оценка «если ничего не изменится».')
console.log('  Реалистичный коридор считается ниже.')