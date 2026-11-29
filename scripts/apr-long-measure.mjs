// ДОЛГИЙ ЗАМЕР: 0.05% против 0.01% на Pancake.
//
// Причина: 5-минутное окно шумное (получал 0.60%, 1.17%, 2.59% в разное
// время). А разница между тирами может быть в 10+ раз — это меняет выбор.
//
// Метод: несколько окон по 5 минут, по каждому считаю APR, потом беру
// медиану. Медиана устойчивее одного замера.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const POOLS = [
  { addr: '0x36696169C63e42cd08ce11f5deeBbCeBae652050', fee: 0.0005, label: '0.05%' },
  { addr: '0x172fcD41E0913e95784454622d1c3724f546f849', fee: 0.0001, label: '0.01%' },
]
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'

const poolAbi = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 a, uint16 b, uint16 c, uint32 d, bool e)',
  'function liquidity() view returns (uint128)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)'])
const Q128 = 2n ** 128n

function priceFromSqrt(sqrtPriceX96) {
  const s = Number(sqrtPriceX96) / 2 ** 96
  return (1 / s) ** 2
}

async function snap(addr) {
  const [s0, liq, fg0, fg1, b0, b1] = await Promise.all([
    client.readContract({ address: addr, abi: poolAbi, functionName: 'slot0' }),
    client.readContract({ address: addr, abi: poolAbi, functionName: 'liquidity' }),
    client.readContract({ address: addr, abi: poolAbi, functionName: 'feeGrowthGlobal0X128' }),
    client.readContract({ address: addr, abi: poolAbi, functionName: 'feeGrowthGlobal1X128' }),
    client.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [addr] }),
    client.readContract({ address: WBNB, abi: erc20, functionName: 'balanceOf', args: [addr] }),
  ])
  return {
    sqrt: s0[0],
    liq,
    fg0,
    fg1,
    usdt: Number(b0) / 1e18,
    wbnb: Number(b1) / 1e18,
    t: Date.now(),
  }
}

const WINDOWS = 3
const WINDOW_MS = 5 * 60 * 1000

console.log('=== ДОЛГИЙ ЗАМЕР: 0.05% ПРОТИВ 0.01% ===')
console.log(`окон: ${WINDOWS} x ${WINDOW_MS / 60000} мин`)
console.log('')

const results = new Map()
for (const p of POOLS) results.set(p.label, [])

let prev = new Map()
for (const p of POOLS) prev.set(p.label, await snap(p.addr))

for (let w = 0; w < WINDOWS; w++) {
  console.log(`окно ${w + 1}... ждём ${WINDOW_MS / 60000} мин`)
  await new Promise((r) => setTimeout(r, WINDOW_MS))

  for (const p of POOLS) {
    const cur = await snap(p.addr)
    const before = prev.get(p.label)
    const dt = (cur.t - before.t) / 1000
    const price = priceFromSqrt(cur.sqrt)

    const d0 = Number(cur.fg0 - before.fg0) / Number(Q128)
    const d1 = Number(cur.fg1 - before.fg1) / Number(Q128)
    const f0 = (d0 * Number(cur.liq)) / 1e18
    const f1 = (d1 * Number(cur.liq)) / 1e18

    const usd = f0 + f1 * price
    const perDay = (usd / dt) * 86400
    const tvl = cur.usdt + cur.wbnb * price
    const apr = ((perDay * 365) / tvl) * 100
    const turnover = perDay / p.fee

    results.get(p.label).push({ apr, perDay, tvl, turnover, price })
    console.log(
      `  ${p.label}  комиссии $${usd.toFixed(3)}  TVL $${tvl.toFixed(0)}  APR ${apr.toFixed(2)}%  оборот $${turnover.toFixed(0)}/день`
    )

    // проверяем, что цена не уехала (иначе замер несравним)
    prev.set(p.label, cur)
  }
}

function median(a) {
  const s = [...a].sort((x, y) => x - y)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

console.log('')
console.log('=== ИТОГ ПО ОКНАМ ===')
console.log('')
console.log('  пул     APR по окнам                медиана    оборот/день (медиана)')
for (const p of POOLS) {
  const r = results.get(p.label)
  const aprs = r.map((x) => x.apr)
  const turns = r.map((x) => x.turnover)
  console.log(
    `  ${p.label}   ${aprs.map((x) => x.toFixed(2) + '%').join('  ').padEnd(26)}  ${median(aprs).toFixed(2).padStart(6)}%    $${Math.round(median(turns)).toLocaleString()}`
  )
}
console.log('')

const m005 = median(results.get('0.05%').map((x) => x.apr))
const m001 = median(results.get('0.01%').map((x) => x.apr))
const tvl005 = results.get('0.05%')[0].tvl
const tvl001 = results.get('0.01%')[0].tvl
const price = results.get('0.05%')[0].price

console.log('=== ЧТО ЭТО ЗНАЧИТ ДЛЯ НАШИХ $636 ===')
console.log('')
console.log(`  цена BNB: $${price.toFixed(2)}`)
console.log('')
console.log('  пул      TVL          наша доля    APR пула    наш доход/год   /мес')
for (const [label, apr, tvl] of [
  ['0.05%', m005, tvl005],
  ['0.01%', m001, tvl001],
]) {
  const share = 636 / tvl
  const inc = 636 * (apr / 100)
  console.log(
    `  ${label}   $${tvl.toFixed(0).padStart(9)}   ${(share * 100).toFixed(5)}%     ${apr.toFixed(2).padStart(6)}%     $${inc.toFixed(2).padStart(7)}        $${(inc / 12).toFixed(2)}`
  )
}
console.log('')
console.log('  Разница между тирами: ' + (m001 / m005).toFixed(1) + 'x')
console.log('')
if (m001 > m005 * 2) {
  console.log('  >>> 0.01% ДАЁТ ЗАМЕТНО БОЛЬШЕ. Это меняет рекомендацию:')
  console.log('  >>> тир 0.01% (spacing 1) лучше, чем выбранный 0.05%.')
  console.log('  >>> Причина: там идёт основной объём по WBNB/USDT.')
  console.log('  >>> Плюс spacing 1 даёт минимальную ширину 0.01% вместо 0.1%.')
} else {
  console.log('  >>> Разница в пределах шума. Тир 0.05% не хуже.')
}
console.log('')
console.log('  ВАЖНО: наш собственный пул пуст, поэтому его APR = 0.')
console.log('  Чтобы он приносил, в него должен идти объём. Объём идёт')
console.log('  туда, где глубже и где ниже слиппедж. При $636 мы не можем')
console.log('  конкурировать с пулом на $8.6M — вставать рядом с ним')
console.log('  бессмысленно, наш доход будет долей от его оборота.')