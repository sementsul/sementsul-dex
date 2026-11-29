// Полная картина: какие пулы есть, сколько в них денег.
//
// Нужно, чтобы честно ответить на «сколько даст flash-заём». Если новых
// пулов нет или они пустые, то flash на них не даст ничего, сколько бы
// красиво ни звучала механика.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const V3_FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const V2_FACTORY = '0x6f950C2212754f54Cf4e99EBA6c3F699725B89b6'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const v3Abi = parseAbi([
  'function allPoolsLength() view returns (uint256)',
  'function allPools(uint256) view returns (address)',
  'function feeTiers(uint256) view returns (uint24)',
  'function feeTiersLength() view returns (uint256)',
  'function isPool(address) view returns (bool)',
])
const poolAbi = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint128 liquidity, uint24 fee, int24 tickSpacing)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])
const v2Abi = parseAbi([
  'function allPairsLength() view returns (uint256)',
  'function allPairs(uint256) view returns (address)',
])
const pairAbi = parseAbi([
  'function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])
const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)'])

async function tokenInfo(addr) {
  try {
    const [d, s] = await Promise.all([
      client.readContract({ address: addr, abi: erc, functionName: 'decimals' }),
      client.readContract({ address: addr, abi: erc, functionName: 'symbol' }),
    ])
    return { decimals: Number(d), symbol: s }
  } catch {
    return { decimals: 18, symbol: '???' }
  }
}

console.log('=== V3: ПУЛЫ ===')
const tiersLen = await client.readContract({ address: V3_FACTORY, abi: v3Abi, functionName: 'feeTiersLength' })
const tiers = []
for (let i = 0; i < Number(tiersLen); i++) {
  tiers.push(await client.readContract({ address: V3_FACTORY, abi: v3Abi, functionName: 'feeTiers', args: [BigInt(i)] }))
}
console.log(`  включённых тиров: ${tiers.length} → ${tiers.map((t) => Number(t) / 10000 + '%').join(', ')}`)

const poolsLen = await client.readContract({ address: V3_FACTORY, abi: v3Abi, functionName: 'allPoolsLength' })
console.log(`  создано пулов: ${Number(poolsLen)}`)
console.log('')

let v3Total = 0
for (let i = 0; i < Number(poolsLen); i++) {
  const pool = await client.readContract({ address: V3_FACTORY, abi: v3Abi, functionName: 'allPools', args: [BigInt(i)] })
  const [s0, t0, t1] = await Promise.all([
    client.readContract({ address: pool, abi: poolAbi, functionName: 'slot0' }),
    client.readContract({ address: pool, abi: poolAbi, functionName: 'token0' }),
    client.readContract({ address: pool, abi: poolAbi, functionName: 'token1' }),
  ])
  const [i0, i1] = await Promise.all([tokenInfo(t0), tokenInfo(t1)])
  const b0 = await client.readContract({ address: t0, abi: erc, functionName: 'balanceOf', args: [pool] })
  const b1 = await client.readContract({ address: t1, abi: erc, functionName: 'balanceOf', args: [pool] })
  const a0 = Number(formatUnits(b0, i0.decimals))
  const a1 = Number(formatUnits(b1, i1.decimals))

  // Оценка в USD: цена = token1/token0. Если один из них USDT/WBNB — считаем.
  const sqrtP = Number(s0[0]) / 2 ** 96
  const price = sqrtP ** 2
  const isStable = (a) => a.toLowerCase() === USDT.toLowerCase()
  let usd0 = 0
  let usd1 = 0
  if (isStable(t0)) {
    usd0 = a0
    usd1 = a1 * price
  } else if (isStable(t1)) {
    usd1 = a1
    usd0 = a0 / price
  } else {
    usd0 = 0
    usd1 = 0
  }
  const total = usd0 + usd1
  v3Total += total

  console.log(`  #${i} ${i0.symbol}/${i1.symbol} ${Number(s0[3]) / 10000}%`)
  console.log(`     адрес: ${pool}`)
  console.log(`     ликвидность L: ${s0[2].toString()}`)
  console.log(`     балансы: ${a0.toFixed(6)} ${i0.symbol} + ${a1.toFixed(6)} ${i1.symbol}`)
  console.log(`     ≈ $${total.toFixed(2)}${total === 0 ? '  ← не в паре с USDT, оценка невозможна' : ''}`)
  console.log('')
}
console.log(`  ИТОГО в V3: ≈ $${v3Total.toFixed(2)}`)
console.log('')

console.log('=== V2: ПАРЫ ===')
try {
  const v2Len = await client.readContract({ address: V2_FACTORY, abi: v2Abi, functionName: 'allPairsLength' })
  console.log(`  создано пар: ${Number(v2Len)}`)
  let v2Total = 0
  for (let i = 0; i < Number(v2Len); i++) {
    const pair = await client.readContract({ address: V2_FACTORY, abi: v2Abi, functionName: 'allPairs', args: [BigInt(i)] })
    const [res, t0, t1] = await Promise.all([
      client.readContract({ address: pair, abi: pairAbi, functionName: 'getReserves' }),
      client.readContract({ address: pair, abi: pairAbi, functionName: 'token0' }),
      client.readContract({ address: pair, abi: pairAbi, functionName: 'token1' }),
    ])
    const [i0, i1] = await Promise.all([tokenInfo(t0), tokenInfo(t1)])
    const a0 = Number(formatUnits(res[0], i0.decimals))
    const a1 = Number(formatUnits(res[1], i1.decimals))
    const isStable = (a) => a.toLowerCase() === USDT.toLowerCase()
    let usd = 0
    if (isStable(t0)) usd = a0 * 2
    else if (isStable(t1)) usd = a1 * 2
    v2Total += usd
    console.log(`  #${i} ${i0.symbol}/${i1.symbol}: ${a0.toFixed(4)} + ${a1.toFixed(4)}  ≈ $${usd.toFixed(2)}`)
    console.log(`     ${pair}`)
  }
  console.log('')
  console.log(`  ИТОГО в V2: ≈ $${v2Total.toFixed(2)}`)
} catch (e) {
  console.log('  ошибка чтения V2:', String(e.shortMessage || e.message).slice(0, 80))
}

console.log('')
console.log('=== ЧТО ЭТО ЗНАЧИТ ДЛЯ FLASH ===')
console.log(`  Всего денег в наших пулах: ≈ $${v3Total.toFixed(2)}`)
console.log('')
console.log('  Flash-заём даёт комиссию с оборота. Если весь оборот — это')
console.log('  весь пул, то максимум комиссии за один заём:')
console.log(`  $${v3Total.toFixed(2)} × 0.05% = $${(v3Total * 0.0005).toFixed(6)}`)
console.log('')
console.log('  И это при условии, что кто-то займёт ВСЁ и вернёт. Таких не будет.')
console.log('  Реально — доли цента за заём.')