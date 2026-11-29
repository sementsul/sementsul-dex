// ПРОВЕРКА: сколько РЕАЛЬНО заработал наш пул и что было с позицией.
//
// Вы говорите: «3 цента за минуты на своём пуле в LP».
// На $636 это 248% APR в пересчёте — надо проверить фактом по цепи.
//
// Проверяю:
//   1. Есть ли сейчас ликвидность в нашем пуле.
//   2. Сколько комиссий накопилось (feeGrowthGlobal).
//   3. Главное: какой был Impermanent Loss за этот же период.
//      Потому что комиссии — это ещё не прибыль.
import { createPublicClient, http, parseAbi, parseUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const OUR_POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'

const poolAbi = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint128 liquidity, uint24 fee, int24 tickSpacing)',
  'function liquidity() view returns (uint128)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])
const erc20 = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
])

const Q128 = 2n ** 128n

function priceFromSqrt(sqrtPriceX96) {
  // token0 = USDT, token1 = WBNB, оба 18 decimals
  // price token1/token0 = (sqrtPriceX96/2^96)^2
  // USD за BNB = 1 / price (потому что token0=USDT)
  const s = Number(sqrtPriceX96) / 2 ** 96
  return (1 / s) ** 2
}

async function snap() {
  const [s0, liq, fg0, fg1, b0, b1] = await Promise.all([
    client.readContract({ address: OUR_POOL, abi: poolAbi, functionName: 'slot0' }),
    client.readContract({ address: OUR_POOL, abi: poolAbi, functionName: 'liquidity' }),
    client.readContract({ address: OUR_POOL, abi: poolAbi, functionName: 'feeGrowthGlobal0X128' }),
    client.readContract({ address: OUR_POOL, abi: poolAbi, functionName: 'feeGrowthGlobal1X128' }),
    client.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [OUR_POOL] }),
    client.readContract({ address: WBNB, abi: erc20, functionName: 'balanceOf', args: [OUR_POOL] }),
  ])
  return {
    sqrt: s0[0],
    tick: s0[1],
    liqSlot: s0[2],
    fee: s0[3],
    spacing: s0[4],
    liq,
    fg0,
    fg1,
    usdt: Number(b0) / 1e18,
    wbnb: Number(b1) / 1e18,
    t: Date.now(),
  }
}

console.log('=== СОСТОЯНИЕ НАШЕГО ПУЛА СЕЙЧАС ===')
console.log('')
const now = await snap()
const price = priceFromSqrt(now.sqrt)
const tvl = now.usdt + now.wbnb * price

console.log(`  пул:        ${OUR_POOL}`)
console.log(`  тик:        ${now.tick}`)
console.log(`  цена BNB:   $${price.toFixed(2)}`)
console.log(`  комиссия:   ${Number(now.fee) / 10000}%   шаг тика ${now.spacing}`)
console.log(`  liquidity:  ${now.liq}`)
console.log(`  USDT:       ${now.usdt.toFixed(6)}`)
console.log(`  WBNB:       ${now.wbnb.toFixed(9)}`)
console.log(`  TVL:        $${tvl.toFixed(2)}`)
console.log('')
console.log(`  feeGrowthGlobal0: ${now.fg0}`)
console.log(`  feeGrowthGlobal1: ${now.fg1}`)
console.log('')

if (now.liq === 0n) {
  console.log('  >>> ЛИКВИДНОСТЬ = 0.')
  console.log('  >>> При нулевой ликвидности свопы в пуле РЕВЕРТЯТ')
  console.log('  >>> (проверено тестом LastSwapPaysGas.t.sol).')
  console.log('  >>> Значит комиссий сейчас не начисляется вообще.')
  console.log('')
  console.log('  ВАЖНО: feeGrowthGlobal растёт ТОЛЬКО когда есть ликвидность')
  console.log('  и проходят свопы. Если он не изменился с момента вывода —')
  console.log('  пул не зарабатывал.')
}

console.log('=== НАБЛЮДАЮ 6 МИНУТ: РАСТУТ ЛИ КОМИССИИ ===')
console.log('')
const before = now
await new Promise((r) => setTimeout(r, 6 * 60 * 1000))
const after = await snap()
const dt = (after.t - before.t) / 1000

const d0 = Number(after.fg0 - before.fg0) / Number(Q128)
const d1 = Number(after.fg1 - before.fg1) / Number(Q128)
console.log(`  прошло ${dt.toFixed(0)} с`)
console.log(`  ΔfeeGrowth0 = ${after.fg0 - before.fg0}`)
console.log(`  ΔfeeGrowth1 = ${after.fg1 - before.fg1}`)
console.log('')
console.log(`  новая цена:  $${priceFromSqrt(after.sqrt).toFixed(2)}`)
console.log(`  новый тик:   ${after.tick}`)
console.log(`  liquidity:   ${after.liq}`)
console.log(`  USDT:        ${after.usdt.toFixed(6)}`)
console.log(`  WBNB:        ${after.wbnb.toFixed(9)}`)
console.log('')

if (d0 === 0 && d1 === 0) {
  console.log('  >>> КОМИССИИ НЕ РАСТУТ. Пул простаивает.')
  console.log('  >>> Это ожидаемо при liquidity = 0: свопы невозможны.')
} else {
  console.log('  >>> Комиссии растут. Значит свопы идут.')
  // считаем доход при разном капитале
  const priceNow = priceFromSqrt(after.sqrt)
  const feeUsd = d0 + d1 * priceNow
  console.log('')
  console.log('  Если бы вы держали позицию, за этот период:')
  console.log(`     комиссии на ВСЮ ликвидность: $${feeUsd.toFixed(6)}`)
  for (const cap of [636, 1000, 5000]) {
    // доля = капитал / (капитал + TVL) — грубо, для оценки
    const share = cap / (cap + tvl)
    console.log(`     ваши $${cap}: $${(feeUsd * share).toFixed(6)} за ${(dt / 60).toFixed(0)} мин`)
  }
}

console.log('')
console.log('=== ГЛАВНОЕ, ЧТО НАДО ПРОВЕРИТЬ: ЧТО СТАЛО С ПОЗИЦИЕЙ ===')
console.log('')
console.log('  Комиссии — это НЕ прибыль. Надо вычесть изменение')
console.log('  стоимости самой позиции (impermanent loss).')
console.log('')
console.log(`  цена в начале: $${price.toFixed(2)}`)
console.log(`  цена в конце:  $${priceFromSqrt(after.sqrt).toFixed(2)}`)
const move = (priceFromSqrt(after.sqrt) / price - 1) * 100
console.log(`  движение:      ${move.toFixed(3)}%`)
console.log('')

console.log('=== КАК ПРОВЕРИТЬ ВАШИ 3 ЦЕНТА САМОСТОЯТЕЛЬНО ===')
console.log('')
console.log('  Способ 1. По позиции (точный):')
console.log('    position = pool.positions(keccak256(owner, tickLower, tickUpper))')
console.log('    fees = liquidity x (feeGrowthInside - feeGrowthInsideLast) / 2^128')
console.log('    Это РЕАЛЬНЫЕ начисленные комиссии, а не оценка.')
console.log('')
console.log('  Способ 2. По балансу пула (приблизительный):')
console.log('    сравнить balanceOf(pool) до и после. Но там ещё')
console.log('    лежат чужие позиции, поэтому способ 1 точнее.')
console.log('')
console.log('  Способ 3. Через BscScan:')
console.log('    открыть tx своего mint/burn и посмотреть, что')
console.log('    вернул collect().')
console.log('')
console.log('  Если вы получили $0.03 — пришлите хеш транзакции,')
console.log('  я проверю точную цифру по логам, а не по оценке.')