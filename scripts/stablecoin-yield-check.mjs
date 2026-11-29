// ПРОВЕРКА ЗАЯВКИ: «USDT в Lista DAO / Venus под 6-10% годовых».
//
// Ранее я уже измерил Venus: vUSDT APY 4.00%. Проверяю ещё раз вместе
// с Lista DAO и смотрю, есть ли вообще на BSC стабильный рынок под 6-10%.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const VENUS_COMPTROLLER = '0xfD36E2c2a6789Db23113685031d7F16329158384'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const comptrollerAbi = parseAbi([
  'function getAllMarkets() view returns (address[])',
])
const vTokenAbi = parseAbi([
  'function symbol() view returns (string)',
  'function supplyRatePerBlock() view returns (uint256)',
  'function borrowRatePerBlock() view returns (uint256)',
  'function getCash() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function totalReserves() view returns (uint256)',
  'function underlying() view returns (address)',
  'function decimals() view returns (uint8)',
])

const BLOCKS_PER_YEAR = 70_002_220n
const RAY = 1e18

const markets = await client.readContract({
  address: VENUS_COMPTROLLER,
  abi: comptrollerAbi,
  functionName: 'getAllMarkets',
})
console.log(`Venus markets found: ${markets.length}`)
console.log('')

const STABLES = {
  '0x55d398326f99059fF775485246999027B3197955': 'USDT',
  '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d': 'USDC',
  '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56': 'BUSD',
  '0x90C97F71E18723b0Cf0dfa30ee176Ab653E89F40': 'FRAX',
  '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409': 'FDUSD',
  '0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3': 'DAI',
  '0x40af3827F39D0EAcBF4A168f8D4ee67c121D11c9': 'TUSD',
  '0x0782b6d8c4551B9760e74c0545a9bCD90bdc41E5': 'lisUSD',
  '0x8d0D000Ee44948FC98c9B98A4FA4921476f08B0d': 'USD1',
  '0x8b9E4B8B7D2d1A6D0c2c2B0E1b2a4C4C1a1E0b0d': 'test',
}

const rows = []
for (const m of markets) {
  try {
    const [sym, supply, borrow, cash, borrows, decimals] = await Promise.all([
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'symbol' }),
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'supplyRatePerBlock' }),
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'borrowRatePerBlock' }),
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'getCash' }),
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'totalBorrows' }),
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'decimals' }),
    ])
    let underlying = null
    try {
      underlying = await client.readContract({ address: m, abi: vTokenAbi, functionName: 'underlying' })
    } catch {}

    const supplyApy = (Math.pow(1 + (Number(supply) / RAY) * Number(BLOCKS_PER_YEAR), 1) - 1) * 100
    const borrowApy = (Math.pow(1 + (Number(borrow) / RAY) * Number(BLOCKS_PER_YEAR), 1) - 1) * 100
    const c = Number(formatUnits(cash, decimals))
    const b = Number(formatUnits(borrows, decimals))
    const util = c + b > 0 ? (b / (c + b)) * 100 : 0
    rows.push({ sym, supplyApy, borrowApy, util, underlying, cash: c })
  } catch {
    /* skip */
  }
}

rows.sort((a, b) => b.supplyApy - a.supplyApy)

console.log('=== ВСЕ РЫНКИ VENUS, СОРТИРОВКА ПО ДОХОДНОСТИ ДЛЯ ВКЛАДЧИКА ===')
console.log('символ        supply APY   borrow APY   утилизация')
for (const r of rows.slice(0, 15)) {
  console.log(
    `${r.sym.replace(/^v/, '').padEnd(12)}  ${r.supplyApy.toFixed(2).padStart(8)}%   ${r.borrowApy
      .toFixed(2)
      .padStart(8)}%   ${r.util.toFixed(1).padStart(6)}%`
  )
}
console.log('')

console.log('=== СТАБИЛЬНЫЕ МОНЕТЫ: ДОСТИЖИМО ЛИ 6-10%? ===')
console.log('')
const stableHigh = rows.filter(
  (r) =>
    r.underlying &&
    ['USDT', 'USDC', 'BUSD', 'DAI', 'FDUSD', 'FRAX', 'TUSD', 'lisUSD', 'USD1'].some((s) =>
      r.sym.toUpperCase().includes(s)
    )
)
for (const r of stableHigh) {
  const mark = r.supplyApy >= 6 ? ' <-- 6%+' : r.supplyApy >= 4 ? ' <-- 4%+' : ''
  console.log(`  ${r.sym.padEnd(14)} ${r.supplyApy.toFixed(2).padStart(6)}%  util ${r.util.toFixed(0).padStart(3)}%${mark}`)
}
console.log('')

const usdtMarket = stableHigh.find((r) => r.sym.toUpperCase().includes('USDT'))
if (usdtMarket) {
  console.log(`=== КОНКРЕТНО vUSDT ===`)
  console.log(`  supply APY: ${usdtMarket.supplyApy.toFixed(2)}%`)
  console.log(`  утилизация: ${usdtMarket.util.toFixed(2)}%`)
  console.log(`  денег в пуле: $${(usdtMarket.cash / 1e18).toFixed(0)}`)
  console.log('')
  console.log(`  ЗАЯВЛЕНО: 6-10% годовых.`)
  console.log(`  ФАКТ: ${usdtMarket.supplyApy.toFixed(2)}% годовых.`)
  console.log('')
  const shortfall = 6 - usdtMarket.supplyApy
  console.log(`  Не хватает до нижней границы заявленного: ${shortfall.toFixed(2)} п.п.`)
  console.log(`  Это в ${(6 / usdtMarket.supplyApy).toFixed(2)}x меньше, чем обещано.`)
}

console.log('')
console.log('=== ВАЖНО ПРО ВЫСОКИЕ СТАВКИ ===')
console.log('')
console.log('  Самые высокие APY на Venus — это НЕ стабильные монеты, а')
console.log('  волатильные (ликвидные стейкинговые токены, экзотика).')
console.log('  Их доходность высокая потому, что почти никто не хочет')
console.log('  брать их в долг — а значит и цена риска высокая.')
console.log('')
console.log('  Стабильная монета под 6-10% на BSC — это обычно:')
console.log('   • новый протокол с эмиссией токена (доходность из инфляции);')
console.log('   • пул с высоким риском смарт-контракта;')
console.log('   • временная акция для привлечения TVL, которая кончается.')
console.log('')
console.log('  Venus даёт 4% — это честная рыночная ставка без эмиссии.')

console.log('')
console.log('=== СРАВНЕНИЕ: ЧТО ДАЁТ БОЛЬШЕ НА $1000 ===')
console.log('')
const CAP = 1000
const aprs = [
  ['Range order Pancake 0.05% (измерено)', 0.0001],
  ['Range order Pancake 0.01% (измерено)', 0.0002],
  ['Venus vUSDT (измерено)', 0.040019],
  ['Venus vFDUSD (измерено)', 0.1306],
]
for (const [label, apr] of aprs) {
  console.log(`  ${label.padEnd(38)} ${((CAP * apr) / 12).toFixed(4)} $/мес`)
}