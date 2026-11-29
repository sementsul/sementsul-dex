// РЕАЛЬНАЯ ДОХОДНОСТЬ КОМИССИЙ PANCAKE V3 — заявлено «15-40% годовых».
//
// ПОЧЕМУ ЭТО ГЛАВНЫЙ ВОПРОС.
// Вся идея range order держится на одном: пока цена в диапазоне, позиция
// якобы даёт 15-40% годовых. Если это так — схема имеет смысл. Если реально
// 2-3% — она не окупает даже газ.
//
// Метод: feeGrowthGlobal показывает накопленные комиссии на единицу
// ликвидности. Разница между двумя блоками / время = реальная ставка.
// Это факт цепи, а не оценка.
//
// Беру несколько периодов. Публичный RPC отдаёт историю неглубоко, поэтому
// пробую разные точки и печатаю только то, что реально удалось прочитать.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const POOL_005 = '0x36696169C63e42cd08ce11f5deeBbCeBae652050'
const POOL_001 = '0x172fcD41E0913e95784454622d1c3724f546f849'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'

const poolAbi = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 a, uint16 b, uint16 c, uint32 d, bool e)',
  'function liquidity() view returns (uint128)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
  'function tickSpacing() view returns (int24)',
])
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)'])

const Q128 = 2n ** 128n

async function measure(pool, label) {
  const slot = await client.readContract({ address: pool, abi: poolAbi, functionName: 'slot0' })
  const liq = await client.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity' })
  const [uBal, wBal] = await Promise.all([
    client.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [pool] }),
    client.readContract({ address: WBNB, abi: erc20, functionName: 'balanceOf', args: [pool] }),
  ])

  const sqrtP = Number(slot[0]) / Number(2n ** 96n)
  const price = sqrtP * sqrtP // WBNB per USDT
  const bnbUsd = 1 / price
  const usdtAmt = Number(formatUnits(uBal, 18))
  const wbnbAmt = Number(formatUnits(wBal, 18))
  const tvl = usdtAmt + wbnbAmt * bnbUsd

  console.log(`=== ${label} ===`)
  console.log(`  tick ${slot[1]}, цена $${bnbUsd.toFixed(2)}/WBNB`)
  console.log(`  TVL: $${tvl.toFixed(0)} (${usdtAmt.toFixed(0)} USDT + ${wbnbAmt.toFixed(2)} WBNB)`)
  console.log(`  активная ликвидность: ${liq}`)
  console.log('')

  const latest = await client.getBlock({ blockTag: 'latest' })
  const fgNow0 = await client.readContract({ address: pool, abi: poolAbi, functionName: 'feeGrowthGlobal0X128' })
  const fgNow1 = await client.readContract({ address: pool, abi: poolAbi, functionName: 'feeGrowthGlobal1X128' })
  const latestTs = Number(latest.timestamp)

  const LOOKBACKS = [
    { blocks: 1000n, label: '7.5 мин' },
    { blocks: 5000n, label: '37 мин' },
    { blocks: 20000n, label: '2.5 часа' },
    { blocks: 60000n, label: '7.5 часов' },
    { blocks: 200000n, label: '25 часов' },
  ]

  console.log('  период        комиссии (USD)   APR для LP')
  const results = []
  for (const { blocks, label: lb } of LOOKBACKS) {
    const past = latest.number - blocks
    try {
      const [f0, f1, pb] = await Promise.all([
        client.readContract({
          address: pool,
          abi: poolAbi,
          functionName: 'feeGrowthGlobal0X128',
          blockNumber: past,
        }),
        client.readContract({
          address: pool,
          abi: poolAbi,
          functionName: 'feeGrowthGlobal1X128',
          blockNumber: past,
        }),
        client.getBlock({ blockNumber: past }),
      ])
      const dt = latestTs - Number(pb.timestamp)
      if (dt <= 0) continue
      const years = dt / (365 * 24 * 3600)

      // delta feeGrowth (Q128) * liquidity = комиссии в токенах (в wei)
      const d0 = Number(fgNow0 - f0) / Number(Q128)
      const d1 = Number(fgNow1 - f1) / Number(Q128)
      const fees0 = d0 * Number(liq)
      const fees1 = d1 * Number(liq)
      const feesUsd = fees0 / 1e18 + (fees1 / 1e18) * bnbUsd
      const apr = tvl > 0 ? feesUsd / tvl / years : 0
      results.push({ lb, dt, feesUsd, apr })
      console.log(`  ${lb.padEnd(11)}   $${feesUsd.toFixed(4).padStart(10)}      ${(apr * 100).toFixed(2).padStart(7)}%`)
    } catch {
      console.log(`  ${lb.padEnd(11)}   (RPC не отдаёт историю)`)
    }
  }
  console.log('')

  if (results.length > 0) {
    const avg = results.reduce((s, r) => s + r.apr, 0) / results.length
    const max = Math.max(...results.map((r) => r.apr))
    console.log(`  средний APR: ${(avg * 100).toFixed(2)}%`)
    console.log(`  максимум:    ${(max * 100).toFixed(2)}%`)
    console.log('')
    return { tvl, bnbUsd, apr: avg, maxApr: max, liq }
  }
  return { tvl, bnbUsd, apr: 0, maxApr: 0, liq }
}

const r005 = await measure(POOL_005, 'PANCAKE V3: WBNB/USDT 0.05%')
const r001 = await measure(POOL_001, 'PANCAKE V3: WBNB/USDT 0.01%')

console.log('=== ГЛАВНЫЙ ВОПРОС: НАША ДОЛЯ ===')
console.log('')
const OUR_CAPITAL = 636
for (const [label, r] of [
  ['0.05%', r005],
  ['0.01%', r001],
]) {
  if (!r || r.tvl === 0) continue
  const share = OUR_CAPITAL / r.tvl
  console.log(`  пул ${label}:`)
  console.log(`     TVL $${r.tvl.toFixed(0)}`)
  console.log(`     наша доля при $${OUR_CAPITAL}: ${(share * 100).toFixed(5)}%`)
  console.log(`     наш доход при APR ${(r.apr * 100).toFixed(2)}%: $${((OUR_CAPITAL * r.apr) / 12).toFixed(4)}/мес`)
  console.log('')
}

console.log('=== ВАЖНО: ЭТО APR ДЛЯ ВСЕЙ ЛИКВИДНОСТИ ПУЛА ===')
console.log('')
console.log('  Цифра выше — средняя по всему пулу, где ликвидность распределена')
console.log('  по огромному диапазону. Наша позиция БУДЕТ УЗКОЙ, значит при')
console.log('  попадании цены в неё доля комиссий выше средней.')
console.log('')
console.log('  Но: комиссии начисляются ТОЛЬКО пока цена внутри диапазона.')
console.log('  Позиция открывается ВЫШЕ цены, то есть СНАРУЖИ — доход 0,')
console.log('  пока цена не дойдёт до нижней границы.')
console.log('')
console.log('  Это проверено тестом test_feesAreZeroWhileOutOfRange:')
console.log('  за 50 000 блоков вне диапазона начислено ровно 0.')
console.log('')
console.log('  Ключевая арифметика:')
console.log('  Если цена дойдёт до диапазона, она пройдёт его НАСКВОЗЬ за один')
console.log('  своп (диапазон 0.36% при движениях 1-2% в день). В этот момент')
console.log('  позиция превратится в USDT и перестанет приносить комиссии.')
console.log('  То есть комиссии набегут только за то короткое время, пока цена')
console.log('  реально торговалась ВНУТРИ узкой полосы.')