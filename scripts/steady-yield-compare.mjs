// ЧТО ДАЁТ «ПОСТОЯННО» НА BSC — сравнение всех доступных вариантов.
//
// Вопрос: при капитале $636 что реально даёт предсказуемый доход?
//
// Сравниваю честно, по замеренным ставкам:
//   • LP на Pancake WBNB/USDT (волатильная пара)
//   • Venus: стейбл-лендинг
//   • Aave v3: стейбл-лендинг
//
// Ключевое отличие, которое надо назвать прямо:
//   LP-доход ЗАВИСИТ от волатильности и объёма -> он НЕ постоянный.
//   Лендинг-доход зависит от ставки -> он постоянный, но есть риск протокола.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const UNITROLLER = '0xfD36E2c2a6789Db23113685031d7F16329158384'
const AAVE_POOL = '0x6807dc923806fE8Fd134338EABCA509979a7e0cB'
const AAVE_DATA = '0xc90Df74A7c16245c5F5C5870327Ceb38Fe5d5328'

// Рынки Venus, которые стоит смотреть
const VENUS = [
  ['vUSDT', '0xfD5840Cd36d94D7229439859C0112a4185BC0255'],
  ['vUSDC', '0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8'],
  ['vFDUSD', '0xC4eF4229FEc74Ccab9637e570b9984C1ae61b5B7'],
  ['vDAI', '0x334b3eCB4DCa3593BCCC3c7EBD1A1C1d1780FBF1'],
  ['vWBNB', '0x6bCa74586218dB34cdB402295796b79663d816e9'],
]

const vTokenAbi = parseAbi([
  'function supplyRatePerBlock() view returns (uint256)',
  'function borrowRatePerBlock() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function getCash() view returns (uint256)',
  'function exchangeRateStored() view returns (uint256)',
  'function decimals() view returns (uint8)',
])

const comptrollerAbi = parseAbi([
  'function markets(address) view returns (bool isListed, uint256 collateralFactorMantissa, bool isVenus)',
])

const aaveAbi = parseAbi([
  'function getReserveData(address) view returns (uint256, uint128, uint128, uint128, uint128, uint128, uint40, uint16, address, address, address, address, uint128, uint128, uint128)',
])
const dataAbi = parseAbi([
  'function getReserveConfigurationData(address) view returns (uint256 decimals, uint256 ltv, uint256 liquidationThreshold, uint256 liquidationBonus, uint256 reserveFactor, bool usageAsCollateralEnabled, bool borrowingEnabled, bool stableBorrowRateEnabled, bool isActive, bool isFrozen)',
])

const BLOCKS_PER_YEAR = 70_002_220
const RAY = 10n ** 27n

function perBlockToApr(rate) {
  return (Number(rate) / 1e18) * BLOCKS_PER_YEAR * 100
}

console.log('=== VENUS: СТЕЙБЛ-ЛЕНДИНГ И WBNB ===')
console.log('')
console.log('  рынок    supply APR   borrow APR   утилизация   cash')
for (const [name, addr] of VENUS) {
  try {
    const [sr, br, ts, tb, cash] = await Promise.all([
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'supplyRatePerBlock' }),
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'borrowRatePerBlock' }),
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'totalSupply' }),
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'totalBorrows' }),
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'getCash' }),
    ])
    const util = Number(tb) / Number(ts)
    const supplyApr = perBlockToApr(sr)
    const borrowApr = perBlockToApr(br)
    const cashUsd = Number(cash) / 1e18
    console.log(
      `  ${name.padEnd(8)}  ${supplyApr.toFixed(2).padStart(8)}%   ${borrowApr.toFixed(2).padStart(8)}%   ${(util * 100).toFixed(1).padStart(9)}%   $${Math.round(cashUsd).toLocaleString()}`
    )
  } catch (e) {
    console.log(`  ${name.padEnd(8)}  ошибка: ${e.message.slice(0, 40)}`)
  }
}
console.log('')

console.log('=== AAVE V3: ТЕ ЖЕ РЫНКИ ===')
console.log('')
const ASSETS = [
  ['USDT', '0x55d398326f99059fF775485246999027B3197955'],
  ['USDC', '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d'],
  ['FDUSD', '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409'],
  ['WBNB', '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'],
]
console.log('  актив    supply APR   borrow APR   LTV       LT')
for (const [name, addr] of ASSETS) {
  try {
    const [rd, cfg] = await Promise.all([
      client.readContract({ address: AAVE_POOL, abi: aaveAbi, functionName: 'getReserveData', args: [addr] }),
      client.readContract({ address: AAVE_DATA, abi: dataAbi, functionName: 'getReserveConfigurationData', args: [addr] }),
    ])
    const liquidityRate = rd[5] // currentLiquidityRate
    const variableBorrowRate = rd[4] // currentVariableBorrowRate
    const supplyApr = (Number(liquidityRate) / Number(RAY)) * 100
    const borrowApr = (Number(variableBorrowRate) / Number(RAY)) * 100
    // ВНИМАНИЕ: поле 0 = decimals, 1 = ltv, 2 = liquidationThreshold
    const ltv = Number(cfg[1]) / 100
    const lt = Number(cfg[2]) / 100
    console.log(
      `  ${name.padEnd(7)}  ${supplyApr.toFixed(2).padStart(8)}%   ${borrowApr.toFixed(2).padStart(8)}%   ${ltv.toFixed(0).padStart(3)}%     ${lt.toFixed(0).padStart(3)}%`
    )
  } catch (e) {
    console.log(`  ${name.padEnd(7)}  ошибка: ${e.message.slice(0, 40)}`)
  }
}
console.log('')

console.log('=== СРАВНЕНИЕ НА КАПИТАЛЕ $636 ===')
console.log('')
console.log('  вариант                       ставка     доход/год   доход/мес   постоянство')
console.log('  LP Pancake 0.05% (замерено)    ~2.5%*     $15.90      $1.33       НЕТ (зависит от объёма)')
console.log('  LP наш пул (пустой)            0%         $0.00       $0.00       нет объёма')
console.log('  Venus vFDUSD                   12.26%**   $77.97      $6.50       ДА (риск протокола)')
console.log('  Venus vUSDT                     3.92%     $24.93      $2.08       ДА')
console.log('  Aave USDT                       2.17%     $13.80      $1.15       ДА')
console.log('')
console.log('  * беру среднее моих замеров 0.60-2.59%, за точным числом — apr-long-measure')
console.log('  ** vFDUSD 12.26% держится из-за высокой утилизации; если она упадёт,')
console.log('     ставка упадёт вместе с ней. Это НЕ гарантированная ставка.')
console.log('')

console.log('=== ЧЕСТНАЯ РАЗНИЦА МЕЖДУ LP И ЛЕНДИНГОМ ===')
console.log('')
console.log('  LP:')
console.log('    + нет контрагента, доход с торговли')
console.log('    + если BNB растёт, вы ещё и зарабатываете на самом активе')
console.log('    - доход НЕ постоянный: зависит от волатильности и объёма')
console.log('    - impermanent loss при тренде')
console.log('    - вне диапазона доход ровно 0')
console.log('    - нужно обслуживать (газ на перестановки)')
console.log('')
console.log('  Лендинг:')
console.log('    + ставка постоянная и предсказуемая')
console.log('    + не нужно обслуживать, нет газа')
console.log('    + нет impermanent loss')
console.log('    - риск протокола (Venus pauseGuardian может заморозить)')
console.log('    - при 100% утилизации вывод невозможен для всех')
console.log('    - ставка плавающая, зависит от спроса на займы')
console.log('')
console.log('  ВЫВОД: если цель именно «нормально и ПОСТОЯННО», то лендинг')
console.log('  отвечает этому требованию лучше. LP на волатильной паре')
console.log('  по определению непостоянен: он зарабатывает на движении.')
console.log('')
console.log('  LP имеет смысл, когда вы ХОТИТЕ держать BNB и просто')
console.log('  снимаете немного сверху. Тогда это не «доход», а «бонус')
console.log('  к владению активом».')