// Проверяю ПРАВИЛЬНЫЕ индексы Aave и правильный расчёт утилизации Venus.
//
// Мои прошлые ошибки:
//   1. Aave getReserveData: я брал liquidityRate по индексу 5, а он по 2.
//      Порядок: 0=configuration, 1=liquidityIndex, 2=currentLiquidityRate,
//      3=variableBorrowIndex, 4=currentVariableBorrowRate, 5=stableBorrowRate.
//   2. Venus: totalSupply это баланс в vToken, а не в underlying.
//      Утилизация = totalBorrows / (cash + totalBorrows - reserves).
//   3. Адрес vFDUSD был битый.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const UNITROLLER = '0xfD36E2c2a6789Db23113685031d7F16329158384'
const AAVE_POOL = '0x6807dc923806fE8Fd134338EABCA509979a7e0cB'
const AAVE_DATA = '0xc90Df74A7c16245c5F5C5870327Ceb38Fe5d5328'

const vTokenAbi = parseAbi([
  'function supplyRatePerBlock() view returns (uint256)',
  'function borrowRatePerBlock() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function totalReserves() view returns (uint256)',
  'function getCash() view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
])
const comptrollerAbi = parseAbi([
  'function getAllMarkets() view returns (address[])',
  'function markets(address) view returns (bool, uint256, bool)',
])
const aaveAbi = parseAbi([
  'function getReserveData(address) view returns (uint256 configuration, uint128 liquidityIndex, uint128 currentLiquidityRate, uint128 variableBorrowIndex, uint128 currentVariableBorrowRate, uint128 currentStableBorrowRate, uint40 lastUpdateTimestamp, uint16 id, address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress, address interestRateStrategyAddress, uint128 accruedToTreasury, uint128 unbacked, uint128 isolationModeTotalDebt)',
])

const BLOCKS_PER_YEAR = 70_002_220
const RAY = 1e27

console.log('=== VENUS: ВСЕ 55 РЫНКОВ, ПРАВИЛЬНАЯ УТИЛИЗАЦИЯ ===')
console.log('')
const markets = await client.readContract({
  address: UNITROLLER,
  abi: comptrollerAbi,
  functionName: 'getAllMarkets',
})

const rows = []
for (const m of markets) {
  try {
    const [sym, sr, br, tb, cash, reserves, dec] = await Promise.all([
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'symbol' }),
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'supplyRatePerBlock' }),
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'borrowRatePerBlock' }),
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'totalBorrows' }),
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'getCash' }),
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'totalReserves' }),
      client.readContract({ address: m, abi: vTokenAbi, functionName: 'decimals' }),
    ])
    // ВАЖНО: decimals() у vToken — это 8 (доли vToken), а totalBorrows и
    // getCash возвращаются в UNDERLYING единицах. На BSC все стейблы и
    // WBNB имеют 18 decimals. Раньше я делил на vToken decimals и получал
    // cash в 1e10 раз больше реального.
    const UNDERLYING_DECIMALS = 18
    const scale = 10 ** UNDERLYING_DECIMALS
    // ПРАВИЛЬНО: underlying supply = cash + borrows - reserves
    const supplyUnderlying = (Number(tb) + Number(cash) - Number(reserves)) / scale
    const cashUnderlying = Number(cash) / scale
    // Утилизация не может превышать 100%: если получилось больше, значит
    // порядок величины неверный, а не рынок «перегружен».
    const util = supplyUnderlying > 0 ? Number(tb) / scale / supplyUnderlying : 0
    const supplyApr = (Number(sr) / 1e18) * BLOCKS_PER_YEAR * 100
    const borrowApr = (Number(br) / 1e18) * BLOCKS_PER_YEAR * 100
    rows.push({ sym, supplyApr, borrowApr, util, cashUnderlying, supplyUnderlying })
  } catch {
    // пропускаем сломанные рынки
  }
}

rows.sort((a, b) => b.supplyApr - a.supplyApr)
console.log('  ТОП-10 по ставке предложения:')
console.log('  рынок          supply APR   borrow APR   утилизация   cash')
for (const r of rows.slice(0, 10)) {
  console.log(
    `  ${r.sym.padEnd(13)}  ${r.supplyApr.toFixed(2).padStart(8)}%   ${r.borrowApr.toFixed(2).padStart(8)}%   ${(r.util * 100).toFixed(1).padStart(9)}%   $${Math.round(r.cashUnderlying).toLocaleString()}`
  )
}
console.log('')
console.log('  Стейблкоины с приличной ставкой и ликвидным cash:')
console.log('  рынок          supply APR   утилизация   cash')
for (const r of rows.filter((x) => /USDT|USDC|DAI|FDUSD|USD1/.test(x.sym) && x.cashUnderlying > 100_000)) {
  console.log(
    `  ${r.sym.padEnd(13)}  ${r.supplyApr.toFixed(2).padStart(8)}%   ${(r.util * 100).toFixed(1).padStart(9)}%   $${Math.round(r.cashUnderlying).toLocaleString()}`
  )
}
console.log('')

console.log('=== AAVE V3: ПРАВИЛЬНЫЕ ИНДЕКСЫ ===')
console.log('')
console.log('  актив    supply APR   borrow APR')
for (const [name, addr] of [
  ['USDT', '0x55d398326f99059fF775485246999027B3197955'],
  ['USDC', '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d'],
  ['FDUSD', '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409'],
  ['WBNB', '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'],
]) {
  try {
    const rd = await client.readContract({
      address: AAVE_POOL,
      abi: aaveAbi,
      functionName: 'getReserveData',
      args: [addr],
    })
    // ПРАВИЛЬНО: 2 = currentLiquidityRate, 4 = currentVariableBorrowRate
    const supplyApr = (Number(rd[2]) / RAY) * 100
    const borrowApr = (Number(rd[4]) / RAY) * 100
    console.log(`  ${name.padEnd(7)}  ${supplyApr.toFixed(2).padStart(8)}%   ${borrowApr.toFixed(2).padStart(8)}%`)
  } catch (e) {
    console.log(`  ${name.padEnd(7)}  ошибка`)
  }
}
console.log('')

console.log('=== ЧТО ЭТО ЗНАЧИТ ДЛЯ $636 ===')
console.log('')
const CAP = 636
console.log('  вариант                      ставка     доход/год   доход/мес   постоянство')
const stable = rows.filter((r) => /USDT|USDC|DAI|FDUSD|USD1/.test(r.sym) && r.cashUnderlying > 1_000_000)
const best = stable.sort((a, b) => b.supplyApr - a.supplyApr)[0]
if (best) {
  console.log(
    `  Venus ${best.sym.padEnd(22)} ${best.supplyApr.toFixed(2).padStart(6)}%   $${((CAP * best.supplyApr) / 100).toFixed(2).padStart(7)}     $${(((CAP * best.supplyApr) / 100) / 12).toFixed(2)}       ДА (риск протокола)`
  )
}
console.log('')
console.log('  Порядок величин: при $636 даже 12% годовых — это $6.36/мес.')
console.log('  Никакая схема не превратит $636 в заметный доход.')
console.log('  Вопрос выбора — не «где больше», а «где меньше риска потерять».')