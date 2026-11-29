// Правильная оценка TVL: цена из slot0, а не «сколько чего лежит».
//
// В прошлом скрипте я оценил пул в $0.07 — это ошибка. Причина: цена
// token1/token0 у нас равна 0.001786 (WBNB за USDT), и я умножал WBNB на
// эту цену вместо того, чтобы ДЕЛИТЬ. Из-за этого $636 превратились в $1.1.
//
// Разбираемся аккуратно:
//   token0 = USDT, token1 = WBNB
//   price = token1/token0 = сколько WBNB за 1 USDT = 0.001786
//   значит 1 WBNB = 1/0.001786 = 559.86 USDT
//   TVL = USDT + WBNB × (1/price) = 0.0657 + 1.136 × 559.86 = $636
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const POOLS = {
  v3: '0x37c7702B589c69D1e4f4ad32E19f372ED6780278',
  v2: '0x64Dbdff7478fb32A61d8BbA84a29983412FFeb18',
}
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)'])
const v3Abi = parseAbi([
  'function slot0() view returns (uint160, int24, uint128, uint24, int24)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])
const v2Abi = parseAbi([
  'function getReserves() view returns (uint112, uint112, uint32)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])

// Живая цена WBNB на Pancake для сверки
const PANCAKE_POOL = '0x36696169C63e42cd08ce11f5deeBbCeBae652050'
const PANCAKE_USDT = '0x55d398326f99059fF775485246999027B3197955'

async function readBal(addr, token) {
  const [b, d] = await Promise.all([
    client.readContract({ address: token, abi: erc, functionName: 'balanceOf', args: [addr] }),
    client.readContract({ address: token, abi: erc, functionName: 'decimals' }),
  ])
  return Number(formatUnits(b, Number(d)))
}

console.log('=== НАШ ПУЛ V3 ===')
const v3 = POOLS.v3
const [s0, t0, t1] = await Promise.all([
  client.readContract({ address: v3, abi: v3Abi, functionName: 'slot0' }),
  client.readContract({ address: v3, abi: v3Abi, functionName: 'token0' }),
  client.readContract({ address: v3, abi: v3Abi, functionName: 'token1' }),
])
const usdtV3 = await readBal(v3, USDT)
const wbnbV3 = await readBal(v3, WBNB)
const sqrtP = Number(s0[0]) / 2 ** 96
const price = sqrtP ** 2 // WBNB за 1 USDT
const wbnbUsd = 1 / price // USDT за 1 WBNB

console.log(`  USDT в пуле: ${usdtV3.toFixed(8)}`)
console.log(`  WBNB в пуле: ${wbnbV3.toFixed(8)}`)
console.log(`  цена из slot0: 1 WBNB = ${wbnbUsd.toFixed(2)} USDT`)
console.log(`  TVL = ${usdtV3.toFixed(4)} + ${wbnbV3.toFixed(4)} × ${wbnbUsd.toFixed(2)} = $${(usdtV3 + wbnbV3 * wbnbUsd).toFixed(2)}`)
console.log('')
console.log(`  ПРЕЖНЯЯ ОШИБКА: я умножал WBNB на price (${price.toFixed(6)}),`)
console.log(`  получая ${(wbnbV3 * price).toFixed(4)} — это WBNB-эквивалент, не доллары.`)
console.log('')

// Сверяем с ценой Pancake
const [ps0, pt0] = await Promise.all([
  client.readContract({ address: PANCAKE_POOL, abi: v3Abi, functionName: 'slot0' }),
  client.readContract({ address: PANCAKE_POOL, abi: v3Abi, functionName: 'token0' }),
])
const pSqrt = Number(ps0[0]) / 2 ** 96
const pPrice = pSqrt ** 2
const pWbnbUsd = pt0.toLowerCase() === PANCAKE_USDT.toLowerCase() ? 1 / pPrice : pPrice
console.log(`  Сверка с Pancake: 1 WBNB = ${pWbnbUsd.toFixed(2)} USDT`)
console.log(`  расхождение с нами: ${(((wbnbUsd / pWbnbUsd) - 1) * 100).toFixed(3)}%`)
console.log('')

console.log('=== НАША ПАРА V2 (WBNB/SEM) ===')
const v2 = POOLS.v2
const [res] = await Promise.all([client.readContract({ address: v2, abi: v2Abi, functionName: 'getReserves' })])
const wbnbV2 = Number(formatUnits(res[0] === 0n ? 0n : res[0], 18))
const semV2 = Number(formatUnits(res[1], 18))
console.log(`  резервы: ${wbnbV2.toFixed(6)} WBNB + ${semV2.toFixed(4)} SEM`)
console.log(`  TVL по WBNB: $${(wbnbV2 * wbnbUsd).toFixed(2)}`)
console.log('  (SEM исключён с биржи, курс считать не по чему — берём сторону WBNB)')
console.log('')

console.log('=== ИТОГО ===')
const total = usdtV3 + wbnbV3 * wbnbUsd
console.log(`  V3 WBNB/USDT: $${total.toFixed(2)}`)
console.log(`  V2 WBNB/SEM:  $${(wbnbV2 * wbnbUsd).toFixed(2)}`)
console.log(`  ВСЕГО:        $${(total + wbnbV2 * wbnbUsd).toFixed(2)}`)
console.log('')
console.log('=== ЧТО ДАСТ FLASH-ЗАЁМ С ЭТОГО ===')
console.log(`  Максимум, что можно занять (весь WBNB): $${(wbnbV3 * wbnbUsd).toFixed(2)}`)
console.log(`  Комиссия пула 0.05% с этого: $${(wbnbV3 * wbnbUsd * 0.0005).toFixed(4)}`)
console.log('')
console.log('  Это за ОДИН заём на ВСЮ ликвидность, что само по себе нереально:')
console.log('  после такого заёма цена уедет в максимум (проверено отдельно),')
console.log('  и пул останется пустым до возврата.')