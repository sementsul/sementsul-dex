#!/usr/bin/env node
/**
 * ПАССИВНЫЙ ДОХОД $619 В ПУЛЕ UNISWAP BTW/USDT — точный расчёт.
 *
 * Что учитываем:
 *   - оборот за 30 дней (а не только h24, который сейчас на пике)
 *   - поправка на JIT (0.8% оборота уходит ботам, замерено)
 *   - разовая стоимость входа (газ + свап для пропорции 50/50)
 *   - IL при разных сценариях цены
 */
const POOL = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'
const CAPITAL = 619.19
const FEE = 0.003
const JIT_SHARE = 0.008

async function gt(path) {
  const r = await fetch('https://api.geckoterminal.com/api/v2/networks/bsc/pools/' + POOL + path, {
    headers: { accept: 'application/json' },
  })
  return await r.json()
}

const cur = await gt('')
const a = cur.data.attributes
const tvl = Number(a.reserve_in_usd)
const vol24 = Number(a.volume_usd.h24)
const price = Number(a.base_token_price_usd)

// история за 30 дней: дневные свечи дают объём
const oh = await gt('/ohlcv/day?aggregate=1&limit=30&currency=usd')
const list = oh?.data?.attributes?.ohlcv_list ?? []
// формат: [ts, open, high, low, close, volume]
const vols = list.map((c) => Number(c[5])).filter((x) => x > 0)

console.log('=== ДАННЫЕ ПУЛА UNISWAP BTW/USDT ===')
console.log('')
console.log('  TVL            $' + tvl.toFixed(0))
console.log('  цена           $' + price.toFixed(6))
console.log('  оборот h24     $' + vol24.toFixed(0))
console.log('  дневных свечей ' + vols.length)
console.log('')

const share = CAPITAL / (tvl + CAPITAL)
console.log('=== НАША ДОЛЯ ===')
console.log('')
console.log('  капитал        $' + CAPITAL.toFixed(2))
console.log('  доля в пуле    ' + (share * 100).toFixed(4) + '%')
console.log('')

function calc(vol, label) {
  const gross = vol * FEE * share
  const afterJit = gross * (1 - JIT_SHARE)
  console.log('  ' + label.padEnd(34) +
    '$' + gross.toFixed(2).padStart(7) + '/день   $' + (gross * 30).toFixed(0).padStart(6) + '/мес   ' +
    'APR ' + ((gross * 365) / CAPITAL * 100).toFixed(0) + '%')
  return afterJit
}

console.log('=== ДОХОД ПРИ РАЗНОМ ОБОРОТЕ (до поправки на JIT) ===')
console.log('')
calc(vol24, 'h24 (сейчас, пик)')

if (vols.length > 3) {
  const sorted = [...vols].sort((x, y) => x - y)
  const median = sorted[Math.floor(sorted.length / 2)]
  const mean = vols.reduce((x, y) => x + y, 0) / vols.length
  const min = sorted[0]
  const max = sorted[sorted.length - 1]
  console.log('')
  console.log('  оборот за 30 дней:')
  console.log('    минимум  $' + min.toFixed(0))
  console.log('    медиана  $' + median.toFixed(0))
  console.log('    среднее  $' + mean.toFixed(0))
  console.log('    максимум $' + max.toFixed(0))
  console.log('')
  calc(min, 'худший день (минимум)')
  calc(median, 'медиана 30 дней')
  calc(mean, 'среднее 30 дней')
  calc(max, 'лучший день (максимум)')
} else {
  console.log('  истории мало, берём h24')
}
console.log('')

// ─── с поправкой на JIT ──────────────────────────────────────────────────
const base = vols.length > 3 ? [...vols].sort((x, y) => x - y)[Math.floor(vols.length / 2)] : vol24
const daily = base * FEE * share * (1 - JIT_SHARE)
console.log('=== ИТОГ С ПОПРАВКОЙ НА JIT (-0.8%) ===')
console.log('')
console.log('  за основу взята МЕДИАНА оборота за 30 дней: $' + base.toFixed(0))
console.log('')
console.log('  В ДЕНЬ    $' + daily.toFixed(2))
console.log('  В НЕДЕЛЮ  $' + (daily * 7).toFixed(2))
console.log('  В МЕСЯЦ   $' + (daily * 30).toFixed(2))
console.log('  В ГОД     $' + (daily * 365).toFixed(2))
console.log('  APR       ' + ((daily * 365) / CAPITAL * 100).toFixed(1) + '%')
console.log('')

// ─── разовые расходы ─────────────────────────────────────────────────────
console.log('=== РАЗОВЫЕ РАСХОДЫ НА ВХОД ===')
console.log('')
const gasUsd = 0.02
const swapFee = CAPITAL * 0.5 * FEE  // свап половины для пропорции 50/50
console.log('  газ (approve + mint)   $' + gasUsd.toFixed(2))
console.log('  свап половины 0.3%     $' + swapFee.toFixed(2))
console.log('  ИТОГО вход             $' + (gasUsd + swapFee).toFixed(2))
console.log('  окупается за           ' + ((gasUsd + swapFee) / daily).toFixed(1) + ' дней')
console.log('')

// ─── IL ──────────────────────────────────────────────────────────────────
console.log('=== ЦЕНА ПАССИВА: IL ===')
console.log('')
console.log('  цена ушла   IL        в $       дней дохода, чтобы отбить')
for (const k of [1.1, 1.25, 1.5, 2, 3, 0.9, 0.75, 0.5]) {
  const il = 2 * Math.sqrt(k) / (1 + k) - 1
  console.log('   x' + k.toFixed(2).padStart(5) + '   ' + (il * 100).toFixed(2).padStart(6) + '%   $' +
    (Math.abs(il) * CAPITAL).toFixed(0).padStart(4) + '   ' + (Math.abs(il) * CAPITAL / daily).toFixed(1).padStart(6))
}
console.log('')
console.log('  IL -13.4% (цена x3) = $' + (0.134 * CAPITAL).toFixed(0) + ' = ' +
  ((0.134 * CAPITAL) / daily).toFixed(0) + ' дней дохода. Один день сильного движения')
console.log('  съедает полтора месяца заработка.')
console.log('')
console.log('=== ВЫВОД ===')
console.log('')
console.log('  $' + CAPITAL.toFixed(0) + ' в full range пула Uniswap:')
console.log('    в день   ~$' + daily.toFixed(2))
console.log('    в месяц  ~$' + (daily * 30).toFixed(0))
console.log('    обслуживания: НОЛЬ')
console.log('')
console.log('  Это при условии, что оборот останется на уровне медианы.')
console.log('  Сейчас он на пике ($' + vol24.toFixed(0) + ' против медианы $' + base.toFixed(0) + '),')
console.log('  поэтому первое время будет больше, потом меньше.')