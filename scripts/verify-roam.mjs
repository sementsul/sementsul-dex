#!/usr/bin/env node
/**
 * ПРОВЕРКА ROAM/USDT — цифра $2078/мес выглядит нереально.
 * Разбираем, откуда она взялась и где обман.
 */
const RPC = 'https://bsc-rpc.publicnode.com'
const POOL = '0x30d59a44930b3994c116846efe55fc8fcf608aa8'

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

const [liqHex, slot0Hex, t0Hex, t1Hex] = await Promise.all([
  rpc(POOL, '0x1a686502'),
  rpc(POOL, '0x3850c7bd'),
  rpc(POOL, '0x0dfe1681'),
  rpc(POOL, '0xd21220a7'),
])
const L = BigInt(liqHex)
const sqrtP = BigInt('0x' + slot0Hex.slice(2, 66))
const tick = Number(BigInt('0x' + slot0Hex.slice(66, 130)))
const t0 = '0x' + t0Hex.slice(26)
const t1 = '0x' + t1Hex.slice(26)

const d0 = Number(BigInt(await rpc(t0, '0x313ce567')))
const d1 = Number(BigInt(await rpc(t1, '0x313ce567')))

console.log('=== ROAM / USDT — ПРОВЕРКА В ЦЕПИ ===')
console.log('')
console.log('  пул      ' + POOL)
console.log('  token0   ' + t0 + '  decimals ' + d0)
console.log('  token1   ' + t1 + '  decimals ' + d1)
console.log('  tick     ' + tick)
console.log('  L        ' + L.toString())
console.log('')

// цена: token1_raw на token0_raw
const Praw = Number(sqrtP) ** 2 / 2 ** 192
// цена в человеческих единицах: (token1/10^d1) за (token0/10^d0)
const Phuman = Praw * 10 ** (d0 - d1)
console.log('  цена     ' + Phuman.toExponential(6) + ' USDT за 1 ROAM')
console.log('  обратная ' + (1 / Phuman).toExponential(6) + ' ROAM за 1 USDT')
console.log('')

// сколько стоит активная ликвидность в полосе ±2.1%
const w = 0.021
// C = L * sqrt(P) * w  — в единицах token1_raw
const C1raw = Number(L) * Math.sqrt(Praw) * w
const C1 = C1raw / 10 ** d1
console.log('  ВНИМАНИЕ: активная ликвидность в полосе ±' + (w * 100).toFixed(1) + '%')
console.log('  стоит ' + C1.toFixed(2) + ' USDT')
console.log('')
console.log('  То есть в этой полосе лежит всего $' + C1.toFixed(0) + '.')
console.log('  Наши $605 сделали бы нас хозяевами пула.')
console.log('')

// сколько объёма реально прошло: смотрим счётчик транзакций через события невозможно,
// но можно оценить по GeckoTerminal
const r = await fetch('https://api.geckoterminal.com/api/v2/networks/bsc/pools/' + POOL, { headers: { accept: 'application/json' } })
const j = await r.json()
const a = j.data.attributes
console.log('=== ДАННЫЕ GECKOTERMINAL ===')
console.log('')
console.log('  volume h24      $' + Number(a.volume_usd.h24).toFixed(0))
console.log('  volume h6       $' + Number(a.volume_usd.h6).toFixed(0))
console.log('  volume h1       $' + Number(a.volume_usd.h1).toFixed(0))
console.log('  reserve_in_usd  $' + Number(a.reserve_in_usd).toFixed(0))
console.log('  fdv             $' + Number(a.fdv_usd ?? 0).toFixed(0))
console.log('  создан          ' + a.pool_created_at)
console.log('')
const t = a.transactions.h24
console.log('  транзакций h24  ' + (Number(t.buys) + Number(t.sells)) + '  (покупок ' + t.buys + ', продаж ' + t.sells + ')')
console.log('  трейдеров h24   ' + t.unique_traders)
console.log('  средняя сделка  $' + (Number(a.volume_usd.h24) / Math.max(1, Number(t.buys) + Number(t.sells))).toFixed(2))
console.log('')

const t6 = a.transactions.h6
console.log('  транзакций h6   ' + (Number(t6.buys) + Number(t6.sells)))
console.log('  объём h6        $' + Number(a.volume_usd.h6).toFixed(0))
console.log('')

console.log('=== ПРОВЕРКА: ЭТО РЕАЛЬНЫЙ ОБЪЁМ ИЛИ НАКРУТКА ===')
console.log('')
const vol24 = Number(a.volume_usd.h24)
const nTx = Number(t.buys) + Number(t.sells)
console.log('  объём/сутки     $' + vol24.toFixed(0))
console.log('  сделок/сутки    ' + nTx)
console.log('  средняя сделка  $' + (vol24 / Math.max(1, nTx)).toFixed(2))
console.log('  оборот (объём/глубина) ' + (vol24 / Number(a.reserve_in_usd)).toFixed(1) + 'x')
console.log('')
console.log('  Проверка на накрутку:')
console.log('    оборот > 20x   — подозрительно');
console.log('    оборот > 50x   — почти наверняка накрутка');
console.log('    средняя сделка больше глубины — прокрутка');
console.log('')
if (vol24 / Number(a.reserve_in_usd) > 20) {
  console.log('  >>> ОБОРОТ ' + (vol24 / Number(a.reserve_in_usd)).toFixed(1) + 'x — ЭТО НАКРУТКА')
} else {
  console.log('  оборот в норме')
}
console.log('')

// проверка цены на дрейф
const rr = await fetch('https://api.geckoterminal.com/api/v2/networks/bsc/pools/' + POOL + '/ohlcv/hour?aggregate=1&limit=720&currency=usd', { headers: { accept: 'application/json' } })
const jj = await rr.json()
const list = jj.data?.attributes?.ohlcv_list ?? []
if (list.length > 10) {
  const first = Number(list[list.length - 1][4])
  const last = Number(list[0][4])
  console.log('=== ЦЕНА ЗА 30 ДНЕЙ ===')
  console.log('')
  console.log('  свечей          ' + list.length)
  console.log('  цена в начале   ' + first.toExponential(4))
  console.log('  цена сейчас     ' + last.toExponential(4))
  console.log('  изменение       ' + ((last / first - 1) * 100).toFixed(1) + '%')
  console.log('')

  // посчитаем реальный объём по свечам (сумма volume в USD)
  let sumVol = 0, nz = 0
  for (const c of list) {
    const v = Number(c[5])
    if (v > 0) { sumVol += v; nz++ }
  }
  console.log('  сумма объёма по свечам $' + sumVol.toFixed(0))
  console.log('  свечей с объёмом       ' + nz + ' из ' + list.length)
  console.log('  средний объём/час      $' + (sumVol / list.length).toFixed(2))
  console.log('  максимум за час        $' + Math.max(...list.map((c) => Number(c[5]))).toFixed(0))
  console.log('')
  console.log('  Если объём сосредоточен в 1-2 свечах — это разовый выброс,')
  console.log('  а не постоянный поток. Доход считать по медиане, не по сумме.')
  console.log('')
  const vols = list.map((c) => Number(c[5])).sort((x, y) => x - y)
  const med = vols[Math.floor(vols.length / 2)]
  console.log('  медианный объём/час    $' + med.toFixed(2))
  console.log('  медианный объём/сутки  $' + (med * 24).toFixed(0))
  console.log('  -> доход на $605 при медиане, а не при среднем:')
  console.log('     комиссий/сутки $' + (med * 24 * 0.0001 * 0.72).toFixed(2))
  console.log('     комиссий/мес   $' + (med * 24 * 0.0001 * 0.72 * 30).toFixed(2))
}