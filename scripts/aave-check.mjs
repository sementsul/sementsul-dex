// ПРОВЕРКА AAVE V3 НА BSC — параметры залога WBNB и ставка займа USDT.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

// Aave V3 PoolAddressesProvider на BSC
const PROVIDER = '0xff75B6da14FfbbfD355Daf7a2731456b3562Ba6D'

const providerAbi = parseAbi([
  'function getPool() view returns (address)',
  'function getPoolDataProvider() view returns (address)',
])

let pool, dataProvider
try {
  ;[pool, dataProvider] = await Promise.all([
    client.readContract({ address: PROVIDER, abi: providerAbi, functionName: 'getPool' }),
    client.readContract({ address: PROVIDER, abi: providerAbi, functionName: 'getPoolDataProvider' }),
  ])
  console.log('=== AAVE V3 НА BSC ===')
  console.log(`  Pool:          ${pool}`)
  console.log(`  DataProvider:  ${dataProvider}`)
  console.log('')
} catch (e) {
  console.log(`  Провайдер не отвечает: ${String(e.shortMessage || e.message).slice(0, 80)}`)
  console.log('  Пробую известный адрес пула напрямую.')
  pool = '0x6807dc923806fE8Fd134338EABCA509979a7e0cB'
  dataProvider = '0x23dF2a19384231aFD114b036C14b6b03324D79BC'
}

// ВАЖНО: порядок полей в Aave НЕ такой, как я думал сначала.
// getReserveConfigurationData возвращает:
//   (decimals, ltv, liquidationThreshold, liquidationBonus, reserveFactor,
//    usageAsCollateralEnabled, borrowingEnabled, stableBorrowRateEnabled,
//    isActive, isFrozen)
// Я перепутал порядок и получил бессмысленные «LTV 0.18%».
// Здесь порядок исправлен.
const dpAbi = parseAbi([
  'function getReserveConfigurationData(address) view returns (uint256 decimals, uint256 ltv, uint256 liquidationThreshold, uint256 liquidationBonus, uint256 reserveFactor, bool usageAsCollateralEnabled, bool borrowingEnabled, bool stableBorrowRateEnabled, bool isActive, bool isFrozen)',
  'function getReserveData(address) view returns (uint256 unbacked, uint256 accruedToTreasuryScaled, uint256 totalAToken, uint256 totalStableDebt, uint256 totalVariableDebt, uint256 liquidityRate, uint256 variableBorrowRate, uint256 stableBorrowRate, uint256 averageStableBorrowRate, uint256 liquidityIndex, uint256 variableBorrowIndex, uint40 lastUpdateTimestamp)',
])

const RAY = 10n ** 27n
const SECONDS_PER_YEAR = 31536000

for (const [label, asset] of [
  ['WBNB', WBNB],
  ['USDT', USDT],
]) {
  try {
    const cfg = await client.readContract({
      address: dataProvider,
      abi: dpAbi,
      functionName: 'getReserveConfigurationData',
      args: [asset],
    })
    // cfg теперь в ПРАВИЛЬНОМ порядке
    const dec = cfg[0]
    const ltv = cfg[1]
    const lt = cfg[2]
    const bonus = cfg[3]
    const collEnabled = cfg[5]
    const borrowEnabled = cfg[6]
    const isActive = cfg[8]
    const isFrozen = cfg[9]

    console.log(`  ${label}:  (decimals ${dec})`)
    console.log(`     LTV:                    ${(Number(ltv) / 100).toFixed(2)}%`)
    console.log(`     liquidation threshold:  ${(Number(lt) / 100).toFixed(2)}%`)
    console.log(`     liquidation bonus:      ${(Number(bonus) / 10000).toFixed(3)}x`)
    console.log(`     как залог:              ${collEnabled ? 'ДА' : 'НЕТ'}`)
    console.log(`     займы разрешены:        ${borrowEnabled ? 'ДА' : 'НЕТ'}`)
    console.log(`     активен:                ${isActive ? 'ДА' : 'НЕТ'}`)
    console.log(`     заморожен:              ${isFrozen ? 'ДА' : 'НЕТ'}`)

    const data = await client.readContract({
      address: dataProvider,
      abi: dpAbi,
      functionName: 'getReserveData',
      args: [asset],
    })
    const liqRate = Number(data[5]) / Number(RAY)
    const varRate = Number(data[6]) / Number(RAY)
    const supplyApy = (Math.pow(1 + liqRate / SECONDS_PER_YEAR, SECONDS_PER_YEAR) - 1) * 100
    const borrowApy = (Math.pow(1 + varRate / SECONDS_PER_YEAR, SECONDS_PER_YEAR) - 1) * 100
    console.log(`     supply APY:             ${supplyApy.toFixed(2)}%`)
    console.log(`     borrow APY (variable):  ${borrowApy.toFixed(2)}%`)
    if (lt > 0n) {
      const maxLtvSafe = Number(lt) / 10000
      for (const useLtv of [0.6, 0.65, 0.7]) {
        if (useLtv >= maxLtvSafe) {
          console.log(`     LTV ${(useLtv * 100).toFixed(0)}%: НЕВОЗМОЖЕН (выше максимума ${(maxLtvSafe * 100).toFixed(0)}%)`)
        } else {
          const drop = (1 - useLtv / maxLtvSafe) * 100
          console.log(`     LTV ${(useLtv * 100).toFixed(0)}%: ликвидация при падении на ${drop.toFixed(1)}%`)
        }
      }
    }
    console.log('')
  } catch (e) {
    console.log(`  ${label}: не удалось прочитать (${String(e.shortMessage || e.message).slice(0, 60)})`)
    console.log('')
  }
}

console.log('=== СРАВНЕНИЕ ПРОТОКОЛОВ ДЛЯ ЗАЙМА USDT ПОД ЗАЛОГ WBNB ===')
console.log('')
console.log('  протокол      ставка займа   LTV    ликвидация при падении')
console.log('  Venus           5.34%       80%(CF)   при CF 80% -> падение 18.8% при LTV 65%')
console.log('  Aave v3         см. выше     см. выше  считается как LTV/LT')
console.log('')
console.log('  ВАЖНО: у Venus collateral factor = 80%, это НЕ liquidation threshold')
console.log('  в чистом виде — в Venus CF и есть порог. Значит при LTV 65%')
console.log('  запас до ликвидации = (80-65)/80 = 18.75% падения цены залога.')
console.log('')
console.log('  При σ годовой BNB ~50% падение на 19% — событие с вероятностью')
console.log('  около 68% в течение года. Это НЕ «исключено при сквизах».')