// ПРОВЕРКА PANCAKE V3: адреса, пул, реальная доходность комиссий.
//
// Идея из вопроса: когда наш пул становится односторонним, отправить
// оставшийся BNB в односторонний диапазон PancakeSwap V3 и собирать комиссии.
//
// Проверяем три вещи по данным цепи:
//   1. Существует ли NonfungiblePositionManager и тот ли это протокол.
//   2. Какая РЕАЛЬНАЯ доходность комиссий у пула WBNB/USDT на Pancake V3 —
//      заявлено «15-40% годовых», это надо измерить, а не поверить.
//   3. Сколько сейчас стоит ликвидность в этом пуле.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const NPM = '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364'
const PANCAKE_FACTORY = '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865'
const POOL_005 = '0x36696169C63e42cd08ce11f5deeBbCeBae652050'
const POOL_001 = '0x172fcD41E0913e95784454622d1c3724f546f849'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'

const npmAbi = parseAbi([
  'function factory() view returns (address)',
  'function WETH9() view returns (address)',
  'function name() view returns (string)',
  'function symbol() view returns (string)',
])

const poolAbi = parseAbi([
  'function factory() view returns (address)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)',
  'function tickSpacing() view returns (int24)',
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint32 feeProtocol, bool unlocked)',
  'function liquidity() view returns (uint128)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])

const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)'])

console.log('=== 1. NONFUNGIBLE POSITION MANAGER ===')
console.log('')
try {
  const [factory, weth, name, symbol] = await Promise.all([
    client.readContract({ address: NPM, abi: npmAbi, functionName: 'factory' }),
    client.readContract({ address: NPM, abi: npmAbi, functionName: 'WETH9' }),
    client.readContract({ address: NPM, abi: npmAbi, functionName: 'name' }),
    client.readContract({ address: NPM, abi: npmAbi, functionName: 'symbol' }),
  ])
  console.log(`  адрес: ${NPM}`)
  console.log(`  name: ${name} (${symbol})`)
  console.log(`  factory: ${factory}`)
  console.log(`  WETH9:   ${weth}`)
  console.log(`  это Pancake V3 factory? ${factory.toLowerCase() === PANCAKE_FACTORY.toLowerCase() ? 'ДА' : 'НЕТ'}`)
  console.log(`  WETH9 это WBNB? ${weth.toLowerCase() === WBNB.toLowerCase() ? 'ДА' : 'НЕТ'}`)
} catch (e) {
  console.log(`  НЕ НАЙДЕН по адресу ${NPM}`)
  console.log(`  ${String(e.shortMessage || e.message).split('\n')[0].slice(0, 80)}`)
}

console.log('')
console.log('=== 2. ПУЛ WBNB/USDT НА PANCAKE V3 ===')
console.log('')

for (const [label, addr] of [
  ['0.05%', POOL_005],
  ['0.01%', POOL_001],
]) {
  try {
    const [t0, t1, fee, spacing, slot, liq] = await Promise.all([
      client.readContract({ address: addr, abi: poolAbi, functionName: 'token0' }),
      client.readContract({ address: addr, abi: poolAbi, functionName: 'token1' }),
      client.readContract({ address: addr, abi: poolAbi, functionName: 'fee' }),
      client.readContract({ address: addr, abi: poolAbi, functionName: 'tickSpacing' }),
      client.readContract({ address: addr, abi: poolAbi, functionName: 'slot0' }),
      client.readContract({ address: addr, abi: poolAbi, functionName: 'liquidity' }),
    ])
    const sqrtP = Number(slot[0]) / Number(2n ** 96n)
    const price = sqrtP * sqrtP
    console.log(`  тир ${label}: ${addr}`)
    console.log(`     token0: ${t0} ${t0.toLowerCase() === USDT.toLowerCase() ? '(USDT)' : ''}`)
    console.log(`     token1: ${t1} ${t1.toLowerCase() === WBNB.toLowerCase() ? '(WBNB)' : ''}`)
    console.log(`     fee: ${fee}, spacing: ${spacing}`)
    console.log(`     tick: ${slot[1]}`)
    console.log(`     цена (USDT за WBNB): ${(1 / price).toFixed(2)}`)
    console.log(`     активная ликвидность: ${liq}`)
    console.log('')
  } catch (e) {
    console.log(`  ${label}: ошибка ${String(e.shortMessage || e.message).slice(0, 60)}`)
  }
}

console.log('=== 3. РЕАЛЬНАЯ ДОХОДНОСТЬ КОМИССИЙ ===')
console.log('')
console.log('  Метод: feeGrowthGlobal показывает, сколько комиссий накопилось')
console.log('  на единицу ликвидности. Берём два момента времени и считаем')
console.log('  реальный APR. Это факт цепи, а не оценка.')
console.log('')

const latestBlock = await client.getBlock({ blockTag: 'latest' })
const latestNum = latestBlock.number
const gasPrice = await client.getGasPrice()

// Сколько блоков назад смотреть. 0.45 с на блок.
const LOOKBACKS = [
  { blocks: 2000n, label: '15 мин' },
  { blocks: 20000n, label: '2.5 часа' },
  { blocks: 80000n, label: '10 часов' },
]

async function tryHistorical(pool, feeGrowthName, blockNumber) {
  try {
    return await client.readContract({
      address: pool,
      abi: poolAbi,
      functionName: feeGrowthName,
      blockNumber,
    })
  } catch {
    return null
  }
}

// Балансы пула = TVL
const [poolUsdt, poolWbnb, curLiq] = await Promise.all([
  client.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [POOL_005] }),
  client.readContract({ address: WBNB, abi: erc20, functionName: 'balanceOf', args: [POOL_005] }),
  client.readContract({ address: POOL_005, abi: poolAbi, functionName: 'liquidity' }),
])

const usdtAmt = Number(formatUnits(poolUsdt, 18))
const wbnbAmt = Number(formatUnits(poolWbnb, 18))
// Цена из slot0
const slotNow = await client.readContract({ address: POOL_005, abi: poolAbi, functionName: 'slot0' })
const sqrtPNow = Number(slotNow[0]) / Number(2n ** 96n)
const priceNow = sqrtPNow * sqrtPNow
const bnbUsd = 1 / priceNow
const tvlUsd = usdtAmt + wbnbAmt * bnbUsd

console.log(`  TVL пула 0.05%: ${usdtAmt.toFixed(0)} USDT + ${wbnbAmt.toFixed(2)} WBNB`)
console.log(`  цена: $${bnbUsd.toFixed(2)} за WBNB`)
console.log(`  TVL: $${tvlUsd.toFixed(0)}`)
console.log('')

const feeGrowthNow0 = await client.readContract({ address: POOL_005, abi: poolAbi, functionName: 'feeGrowthGlobal0X128' })
const feeGrowthNow1 = await client.readContract({ address: POOL_005, abi: poolAbi, functionName: 'feeGrowthGlobal1X128' })

let gotAny = false
for (const { blocks, label } of LOOKBACKS) {
  const past = latestNum - blocks
  const fg0 = await tryHistorical(POOL_005, 'feeGrowthGlobal0X128', past)
  const fg1 = await tryHistorical(POOL_005, 'feeGrowthGlobal1X128', past)
  if (fg0 === null || fg1 === null) {
    console.log(`  ${label}: исторические данные недоступны на этом RPC`)
    continue
  }
  gotAny = true
  const pastBlock = await client.getBlock({ blockNumber: past })
  const dt = Number(latestBlock.timestamp - pastBlock.timestamp)
  const years = dt / (365 * 24 * 3600)

  const d0 = Number(feeGrowthNow0 - fg0) / 2 ** 128
  const d1 = Number(feeGrowthNow1 - fg1) / 2 ** 128
  // комиссии в токенах = delta * liquidity
  const fees0 = d0 * Number(curLiq)
  const fees1 = d1 * Number(curLiq)
  const feesUsd = (fees0 / 1e18) * 1 + (fees1 / 1e18) * bnbUsd
  const apr = tvlUsd > 0 ? (feesUsd / tvlUsd) / years : 0

  console.log(`  за ${label} (${dt} с):`)
  console.log(`     комиссии: ${(fees0 / 1e18).toFixed(4)} USDT + ${(fees1 / 1e18).toFixed(6)} WBNB`)
  console.log(`     в долларах: $${feesUsd.toFixed(2)}`)
  console.log(`     APR для LP: ${(apr * 100).toFixed(2)}%`)
  console.log('')
}

if (!gotAny) {
  console.log('  Вывод: RPC не отдаёт исторические feeGrowth. Считаем иначе —')
  console.log('  через объём. Но и без этого видно главное: TVL пула огромный,')
  console.log('  а наши $636 в нём — капля.')
}

console.log('')
console.log('=== 4. ДОЛЯ НАШЕГО КАПИТАЛА В ЭТОМ ПУЛЕ ===')
const ourCapital = 636
console.log(`  TVL пула: $${tvlUsd.toFixed(0)}`)
console.log(`  наш капитал: $${ourCapital}`)
const share = ourCapital / tvlUsd
console.log(`  наша доля: ${(share * 100).toFixed(4)}%`)
console.log('')
console.log('  Если бы позиция была В ДИАПАЗОНЕ и приносила весь объём пула,')
console.log('  наш доход был бы пропорционален доле. Но наша позиция будет')
console.log('  УЗКОЙ и ВНЕ текущей цены — она не получает ничего, пока цена')
console.log('  не войдёт в неё.')