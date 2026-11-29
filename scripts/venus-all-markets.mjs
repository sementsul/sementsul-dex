// ПОЛНЫЙ СПИСОК РЫНКОВ VENUS ЧЕРЕЗ COMPTROLLER.
//
// Прошлая проверка смотрела по известным адресам и могла пропустить рынок.
// Comptroller знает все рынки — спрашиваем у него getAllMarkets() и смотрим
// каждый: есть ли WBNB.
//
// ЗАЧЕМ ЭТО КРИТИЧНО:
//   Пул SementsulV3 НЕ имеет receive() и payable-функций (проверено grep'ом).
//   Значит пул физически не может держать нативный BNB и не может вызвать
//   vBNB.mint{value: ...}().
//   Единственный способ — рынок под WBNB, где депозит идёт ERC-20 токеном.
//   Если такого рынка нет, схема «ликвидность в Venus» нереализуема в принципе.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

// Comptroller Venus (Unitroller — прокси на Comptroller)
const COMPTROLLER = '0xfD36E2c2a6789Db23113685031d7F16329158384'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const comptrollerAbi = parseAbi([
  'function getAllMarkets() view returns (address[])',
  'function markets(address) view returns (bool isListed, uint256 collateralFactorMantissa, bool isVenus)',
])

const vAbi = parseAbi([
  'function symbol() view returns (string)',
  'function underlying() view returns (address)',
  'function supplyRatePerBlock() view returns (uint256)',
  'function getCash() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function exchangeRateStored() view returns (uint256)',
])

const latest = await client.getBlock({ blockTag: 'latest' })
const older = await client.getBlock({ blockNumber: latest.number - 2000n })
const blockTime = Number(latest.timestamp - older.timestamp) / 2000
const blocksPerYear = (365 * 24 * 3600) / blockTime

console.log('=== ВСЕ РЫНКИ VENUS ===')
console.log('')

const markets = await client.readContract({ address: COMPTROLLER, abi: comptrollerAbi, functionName: 'getAllMarkets' })
console.log(`  всего рынков: ${markets.length}`)
console.log('')

const rows = []
let wbnbMarket = null

for (const addr of markets) {
  try {
    const [sym, rate, cash, borrows, listed] = await Promise.all([
      client.readContract({ address: addr, abi: vAbi, functionName: 'symbol' }),
      client.readContract({ address: addr, abi: vAbi, functionName: 'supplyRatePerBlock' }),
      client.readContract({ address: addr, abi: vAbi, functionName: 'getCash' }),
      client.readContract({ address: addr, abi: vAbi, functionName: 'totalBorrows' }),
      client.readContract({ address: COMPTROLLER, abi: comptrollerAbi, functionName: 'markets', args: [addr] }),
    ])

    let underlying = null
    try {
      underlying = await client.readContract({ address: addr, abi: vAbi, functionName: 'underlying' })
    } catch {
      underlying = 'NATIVE_BNB'
    }

    const perBlock = Number(rate) / 1e18
    const apy = Math.pow(1 + perBlock, blocksPerYear) - 1
    const util = Number(cash) + Number(borrows) > 0 ? Number(borrows) / (Number(cash) + Number(borrows)) : 0

    rows.push({ sym, addr, underlying, apy, util, listed: listed[0], cash: Number(cash) })

    const u = String(underlying).toLowerCase()
    if (u === WBNB.toLowerCase() || sym.toLowerCase().includes('wbnb')) {
      wbnbMarket = { sym, addr, underlying, apy }
    }
  } catch (e) {
    rows.push({ sym: `?${addr.slice(0, 8)}`, addr, underlying: 'ERR', apy: 0, util: 0, listed: false, cash: 0 })
  }
}

// Печатаем только осмысленные и все, где APY заметный
console.log('  рынки с подразумеваемым токеном (первые 40):')
for (const r of rows.slice(0, 40)) {
  const under = String(r.underlying).slice(0, 12)
  console.log(
    `    ${r.sym.padEnd(14)} ${r.listed ? 'listed' : 'off   '} APY ${(r.apy * 100).toFixed(3).padStart(7)}%  util ${(r.util * 100).toFixed(1).padStart(5)}%  under ${under}`
  )
}

console.log('')
console.log('=== ПОИСК РЫНКА ПОД WBNB ===')
if (wbnbMarket) {
  console.log(`  НАЙДЕН: ${wbnbMarket.sym} по адресу ${wbnbMarket.addr}`)
  console.log(`  underlying: ${wbnbMarket.underlying}`)
  console.log(`  APY: ${(wbnbMarket.apy * 100).toFixed(4)}%`)
} else {
  console.log('  НЕ НАЙДЕН. У Venus нет рынка под токен WBNB.')
  console.log('')
  console.log('  Есть только vBNB — под НАТИВНЫЙ BNB.')
  console.log('')
  console.log('  ЧТО ЭТО ЗНАЧИТ ДЛЯ ПУЛА:')
  console.log('  Пул SementsulV3 не имеет receive() и payable-функций.')
  console.log('  Он физически не может держать нативный BNB.')
  console.log('  Значит vBNB.mint{value: ...}() из пула невозможен.')
  console.log('  А рынка под WBNB нет — значит и ERC-20 путь закрыт.')
  console.log('')
  console.log('  ВЫВОД: схема «неактивная ликвидность в Venus» для WBNB')
  console.log('  нереализуема без переделки самого пула (добавления payable)')
  console.log('  и без обёртки BNB<->WBNB внутри свопа.')
}

console.log('')
console.log('=== ЛУЧШИЕ РЫНКИ ПО APY (для контекста) ===')
const sorted = [...rows].filter((r) => r.listed && r.apy > 0).sort((a, b) => b.apy - a.apy)
for (const r of sorted.slice(0, 10)) {
  console.log(`  ${r.sym.padEnd(14)} APY ${(r.apy * 100).toFixed(2).padStart(8)}%  util ${(r.util * 100).toFixed(0).padStart(3)}%`)
}

console.log('')
console.log('=== USDT-РЫНОК ПОДРОБНО ===')
const vUsdt = rows.find((r) => String(r.sym).toLowerCase() === 'vusdt')
if (vUsdt) {
  console.log(`  ${vUsdt.sym}: ${vUsdt.addr}`)
  console.log(`  APY: ${(vUsdt.apy * 100).toFixed(4)}%`)
  console.log(`  загрузка: ${(vUsdt.util * 100).toFixed(2)}%`)
}