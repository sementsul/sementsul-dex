// ЗАЛОГ WBNB И СТАВКИ ЗАЙМА — реальные параметры на BSC.
//
// Идея: заложить WBNB, занять USDT под 3-5%, вложить в диапазон под 20-40%,
// забрать спред. Проверяю каждую цифру.
//
// Что смотрю:
//   1. Venus: принимается ли WBNB как залог, какой LTV (collateral factor),
//      какая ставка займа USDT.
//   2. Aave v3: то же самое.
//   3. При каком падении цены наступает ликвидация при LTV 65-70%.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const VENUS_COMPTROLLER = '0xfD36E2c2a6789Db23113685031d7F16329158384'
const vWBNB = '0x6bCa74586218dB34cdB402295796b79663d816e9'
const vUSDT = '0xfD5840Cd36d94D7229439859C0112a4185BC0255'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const comptrollerAbi = parseAbi([
  'function markets(address) view returns (bool isListed, uint256 collateralFactorMantissa, bool isComped)',
  'function closeFactorMantissa() view returns (uint256)',
  'function liquidationIncentiveMantissa() view returns (uint256)',
])
const vAbi = parseAbi([
  'function supplyRatePerBlock() view returns (uint256)',
  'function borrowRatePerBlock() view returns (uint256)',
  'function exchangeRateStored() view returns (uint256)',
  'function getCash() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function totalReserves() view returns (uint256)',
  'function decimals() view returns (uint8)',
])
const erc20 = parseAbi(['function decimals() view returns (uint8)', 'function symbol() view returns (string)'])

const BLOCKS_PER_YEAR = 70_002_220
const RAY = 1e18

function apy(ratePerBlock) {
  return (Math.pow(1 + (Number(ratePerBlock) / RAY) * BLOCKS_PER_YEAR, 1) - 1) * 100
}

console.log('=== 1. VENUS: WBNB КАК ЗАЛОГ ===')
console.log('')

const [wbnbMarket, usdtMarket, closeFactor] = await Promise.all([
  client.readContract({ address: VENUS_COMPTROLLER, abi: comptrollerAbi, functionName: 'markets', args: [vWBNB] }),
  client.readContract({ address: VENUS_COMPTROLLER, abi: comptrollerAbi, functionName: 'markets', args: [vUSDT] }),
  client.readContract({ address: VENUS_COMPTROLLER, abi: comptrollerAbi, functionName: 'closeFactorMantissa' }),
])

// liquidationIncentiveMantissa в Venus Diamond ОТСУТСТВУЕТ — пробуем
// альтернативные селекторы (старый Comptroller / новый Diamond).
const ALT_SELECTORS = [
  ['0x4ada90af', 'liquidationIncentiveMantissa()'],
  ['0x2f2cc1a1', 'liquidationIncentive()'],
  ['0x8d47b5a5', 'liquidationIncentiveMantissa() alt'],
]
let liqIncentive = null
for (const [sel, name] of ALT_SELECTORS) {
  try {
    const r = await client.call({ to: VENUS_COMPTROLLER, data: sel })
    if (r.data && r.data !== '0x') {
      liqIncentive = BigInt(r.data)
      console.log(`  incentive найден через ${name}: ${(Number(liqIncentive) / 1e18).toFixed(2)}x`)
      break
    }
  } catch {
    /* пробуем следующий */
  }
}
if (liqIncentive === null) {
  console.log('  liquidationIncentive недоступен в этом Comptroller (Diamond).')
  console.log('  Возьму консервативную оценку 1.10x для расчёта ликвидации.')
  liqIncentive = 1_100_000_000_000_000_000n
}

const cfWbnb = Number(wbnbMarket[1]) / 1e18
const cfUsdt = Number(usdtMarket[1]) / 1e18

console.log(`  vWBNB зарегистрирован:        ${wbnbMarket[0] ? 'ДА' : 'НЕТ'}`)
console.log(`  vWBNB collateral factor:      ${(cfWbnb * 100).toFixed(2)}%  <- максимальный LTV`)
console.log(`  vWBNB используется как залог: ${wbnbMarket[0] && cfWbnb > 0 ? 'ДА' : 'НЕТ'}`)
console.log(`  vUSDT collateral factor:      ${(cfUsdt * 100).toFixed(2)}%`)
console.log(`  close factor:                 ${(Number(closeFactor) / 1e18 * 100).toFixed(0)}% (доля долга, закрываемая за раз)`)
console.log(`  liquidation incentive:        ${(Number(liqIncentive) / 1e18).toFixed(2)}x (штраф ликвидатора)`)
console.log('')

const [vWbnbSupply, vWbnbBorrow, vWbnbCash, vWbnbBorrows, vWbnbDec] = await Promise.all([
  client.readContract({ address: vWBNB, abi: vAbi, functionName: 'supplyRatePerBlock' }),
  client.readContract({ address: vWBNB, abi: vAbi, functionName: 'borrowRatePerBlock' }),
  client.readContract({ address: vWBNB, abi: vAbi, functionName: 'getCash' }),
  client.readContract({ address: vWBNB, abi: vAbi, functionName: 'totalBorrows' }),
  client.readContract({ address: vWBNB, abi: vAbi, functionName: 'decimals' }),
])
const [vUsdtSupply, vUsdtBorrow, vUsdtCash, vUsdtBorrows, vUsdtDec] = await Promise.all([
  client.readContract({ address: vUSDT, abi: vAbi, functionName: 'supplyRatePerBlock' }),
  client.readContract({ address: vUSDT, abi: vAbi, functionName: 'borrowRatePerBlock' }),
  client.readContract({ address: vUSDT, abi: vAbi, functionName: 'getCash' }),
  client.readContract({ address: vUSDT, abi: vAbi, functionName: 'totalBorrows' }),
  client.readContract({ address: vUSDT, abi: vAbi, functionName: 'decimals' }),
])

const cashW = Number(formatUnits(vWbnbCash, vWbnbDec))
const borrW = Number(formatUnits(vWbnbBorrows, vWbnbDec))
const cashU = Number(formatUnits(vUsdtCash, vUsdtDec))
const borrU = Number(formatUnits(vUsdtBorrows, vUsdtDec))

console.log('  РЫНОК vWBNB (залог):')
console.log(`     supply APY:  ${apy(vWbnbSupply).toFixed(4)}%`)
console.log(`     borrow APY:  ${apy(vWbnbBorrow).toFixed(4)}%`)
console.log(`     утилизация:  ${((borrW / (cashW + borrW)) * 100).toFixed(2)}%`)
console.log(`     cash:        ${cashW.toFixed(2)} WBNB`)
console.log('')
console.log('  РЫНОК vUSDT (занимаем):')
console.log(`     supply APY:  ${apy(vUsdtSupply).toFixed(4)}%`)
console.log(`     borrow APY:  ${apy(vUsdtBorrow).toFixed(4)}%   <- вот реальная ставка займа`)
console.log(`     утилизация:  ${((borrU / (cashU + borrU)) * 100).toFixed(2)}%`)
console.log(`     cash:        $${cashU.toFixed(0)}`)

console.log('')
console.log('  СРАВНЕНИЕ С ЗАЯВЛЕННЫМ «3-5% годовых»:')
const borrowApy = apy(vUsdtBorrow)
console.log(`     заявлено: 3-5%`)
console.log(`     факт:     ${borrowApy.toFixed(2)}%`)
if (borrowApy > 5) {
  console.log(`     >>> ВЫШЕ заявленного на ${(borrowApy - 5).toFixed(2)} п.п.`)
} else if (borrowApy < 3) {
  console.log(`     >>> НИЖЕ заявленного, займ дешевле, чем вы думали`)
} else {
  console.log(`     >>> в заявленном диапазоне`)
}

// ------------------------------------------------------------------
console.log('')
console.log('=== 2. AAVE V3 НА BSC ===')
console.log('')

const AAVE_POOL = '0x6807dc923806fE8Fd134338EABCA509979a7e0cB'
const AAVE_DATA_PROVIDER = '0x68100bD5345eA474D93577127C11F39FF8463e93'

const dpAbi = parseAbi([
  'function getReserveConfigurationData(address asset) view returns (uint256 decimals, uint256 ltv, uint256 liquidationThreshold, uint256 liquidationBonus, uint256 reserveFactor, bool usageAsCollateralEnabled, bool borrowingEnabled, bool stableBorrowRateEnabled, bool isActive, bool isFrozen)',
  'function getReserveData(address asset) view returns (uint256 availableLiquidity, uint256 totalStableDebt, uint256 totalVariableDebt, uint256 liquidityRate, uint256 variableBorrowRate, uint256 stableBorrowRate, uint256 averageStableBorrowRate, uint256 liquidityIndex, uint256 variableBorrowIndex, uint40 lastUpdateTimestamp)',
])

const RAY_AAVE = 10n ** 27n
try {
  const [cfgW, cfgU] = await Promise.all([
    client.readContract({ address: AAVE_DATA_PROVIDER, abi: dpAbi, functionName: 'getReserveConfigurationData', args: [WBNB] }),
    client.readContract({ address: AAVE_DATA_PROVIDER, abi: dpAbi, functionName: 'getReserveConfigurationData', args: [USDT] }),
  ])
  const [, ltvW, ltW, bonusW, , collW, , , activeW] = cfgW
  const [, , , , , , , , , frozenW] = cfgW
  console.log('  WBNB:')
  console.log(`     LTV:                    ${(Number(ltvW) / 100).toFixed(2)}%`)
  console.log(`     liquidation threshold:  ${(Number(ltW) / 100).toFixed(2)}%`)
  console.log(`     liquidation bonus:      ${(Number(bonusW) / 100).toFixed(2)}%`)
  console.log(`     как залог разрешён:     ${collW ? 'ДА' : 'НЕТ'}`)
  console.log(`     активен:                ${activeW ? 'ДА' : 'НЕТ'}`)
  console.log(`     заморожен:              ${frozenW ? 'ДА' : 'НЕТ'}`)

  const [dataU] = await Promise.all([
    client.readContract({ address: AAVE_DATA_PROVIDER, abi: dpAbi, functionName: 'getReserveData', args: [USDT] }),
  ])
  const varBorrow = Number(dataU[4]) / Number(RAY_AAVE)
  const apyAave = (Math.pow(1 + varBorrow / 31536000, 31536000) - 1) * 100
  console.log('')
  console.log('  USDT:')
  console.log(`     ставка займа (variable): ${apyAave.toFixed(2)}%`)
} catch (e) {
  console.log(`  Не удалось прочитать Aave: ${String(e.shortMessage || e.message).slice(0, 90)}`)
}

// ------------------------------------------------------------------
console.log('')
console.log('=== 3. ПРИ КАКОМ ПАДЕНИИ ЦЕНЫ ПРИХОДИТ ЛИКВИДАЦИЯ ===')
console.log('')
console.log('  Формула: ликвидация когда долг / (залог x LT) = 1.')
console.log('  Значит критическое падение цены залога = LTV / LT.')
console.log('')

const scenarios = [
  { ltv: 0.65, lt: cfWbnb > 0 ? cfWbnb : 0.6, label: 'LTV 65%, Venus' },
  { ltv: 0.7, lt: cfWbnb > 0 ? cfWbnb : 0.6, label: 'LTV 70%, Venus' },
  { ltv: 0.6, lt: 0.8, label: 'LTV 60%, Aave LT 80%' },
  { ltv: 0.65, lt: 0.8, label: 'LTV 65%, Aave LT 80%' },
  { ltv: 0.7, lt: 0.8, label: 'LTV 70%, Aave LT 80%' },
]
for (const s of scenarios) {
  const drop = 1 - s.ltv / s.lt
  const verdict = drop < 0.25 ? 'ОПАСНО' : drop < 0.4 ? 'заметно' : 'терпимо'
  console.log(
    `  ${s.label.padEnd(26)} LT ${(s.lt * 100).toFixed(0).padStart(3)}%  =>  ликвидация при падении на ${(drop * 100).toFixed(1)}%  [${verdict}]`
  )
}
console.log('')
console.log('  ВАЖНО: заявлено «LTV 65-70%, чтобы исключить ликвидацию при сквизах».')
console.log('  При 65% LTV и LT 80% ликвидация наступает при падении BNB на 18.8%.')
console.log('  σ годовая BNB ≈ 50%, значит падение на 19% — обычное событие.')
console.log('')

// ------------------------------------------------------------------
console.log('=== 4. ЭКОНОМИКА ПЛЕЧА НА РЕАЛЬНЫХ ЦИФРАХ ===')
console.log('')

const COLLATERAL_USD = 968 // WBNB после падения с $600 до $580, посчитано отдельно
const LTV = 0.65
const BORROW = COLLATERAL_USD * LTV
const RANGE_APR_MEASURED = 0.0117 // измеренный APR пула 0.05%
const FEE_APR_CLAIMED = 0.30 // заявленные 20-40%, берём середину

console.log(`  залог WBNB:        $${COLLATERAL_USD}`)
console.log(`  LTV:               ${(LTV * 100).toFixed(0)}%`)
console.log(`  заняли USDT:       $${BORROW.toFixed(0)}`)
console.log(`  ставка займа:      ${borrowApy.toFixed(2)}%`)
console.log(`  проценты в год:    $${((BORROW * borrowApy) / 100).toFixed(2)}`)
console.log('')
for (const [label, apr] of [
  ['если верить 30% годовых', FEE_APR_CLAIMED],
  ['измеренный APR пула 1.17%', RANGE_APR_MEASURED],
]) {
  const income = BORROW * apr
  const net = income - (BORROW * borrowApy) / 100
  console.log(`  ${label}:`)
  console.log(`     доход с диапазона: $${income.toFixed(2)}/год`)
  console.log(`     минус проценты:    $${((BORROW * borrowApy) / 100).toFixed(2)}/год`)
  console.log(`     ЧИСТО:             $${net.toFixed(2)}/год  ${net > 0 ? 'ПЛЮС' : 'МИНУС'}`)
}
console.log('')
console.log('  Порог безубыточности: доход диапазона должен быть выше ставки займа.')
console.log(`     нужно минимум ${borrowApy.toFixed(2)}% годовых с диапазона, чтобы не терять.`)
console.log(`     измерено: 1.17% (пул) — ${RANGE_APR_MEASURED * 100 > borrowApy ? 'проходит' : 'НЕ проходит'}`)