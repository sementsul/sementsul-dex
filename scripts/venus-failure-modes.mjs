// ПОСЛЕДНИЕ БЛОКЕРЫ: может ли Venus отказать.
//
// Для AMM это важнее доходности: пул ОБЯЗАН отдать токены в той же
// транзакции. Если Venus не отдаст — своп откатится, пул замирает.
//
// Проверяю:
//   1. Есть ли пауза (pauseGuardian) и на что она распространяется.
//   2. Есть ли потолок предложения (supply cap) на vWBNB и vUSDT.
//   3. Reserve factor — какая доля процентов уходит протоколу.
//   4. Кто админ — может ли вмешаться.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const COMPTROLLER = '0xfD36E2c2a6789Db23113685031d7F16329158384'
const VWBNB = '0x6bCa74586218dB34cdB402295796b79663d816e9'
const VUSDT = '0xfD5840Cd36d94D7229439859C0112a4185BC0255'

const comptrollerAbi = parseAbi([
  'function pauseGuardian() view returns (address)',
  'function admin() view returns (address)',
  'function _pauseGuardian() view returns (address)',
  'function supplyCaps(address) view returns (uint256)',
  'function borrowCaps(address) view returns (uint256)',
  'function closeFactorMantissa() view returns (uint256)',
  'function liquidationIncentiveMantissa() view returns (uint256)',
  'function getAccountLiquidity(address) view returns (uint256, uint256, uint256)',
])

const vAbi = parseAbi([
  'function reserveFactorMantissa() view returns (uint256)',
  'function admin() view returns (address)',
  'function comptroller() view returns (address)',
  'function accrualBlockNumber() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function getCash() view returns (uint256)',
  'function exchangeRateStored() view returns (uint256)',
  'function underlying() view returns (address)',
  'function supplyRatePerBlock() view returns (uint256)',
  'function borrowRatePerBlock() view returns (uint256)',
])

console.log('=== 1. ПАУЗА И АДМИН ===')
console.log('')
try {
  const [admin, pg] = await Promise.all([
    client.readContract({ address: COMPTROLLER, abi: comptrollerAbi, functionName: 'admin' }),
    client.readContract({ address: COMPTROLLER, abi: comptrollerAbi, functionName: 'pauseGuardian' }),
  ])
  console.log(`  Comptroller admin: ${admin}`)
  console.log(`  pauseGuardian:     ${pg}`)
  console.log('')
  console.log('  ЧТО ЭТО ЗНАЧИТ:')
  console.log('  pauseGuardian может ОСТАНОВИТЬ операции (mint/redeem/borrow/transfer)')
  console.log('  без голосования. Это не «риск потери денег», а «риск остановки».')
  console.log('  Для AMM остановка = своп откатывается = пул замирает целиком.')
} catch (e) {
  console.log(`  ошибка: ${String(e.shortMessage || e.message).slice(0, 70)}`)
}

console.log('')
console.log('=== 2. ПОТОЛКИ ПРЕДЛОЖЕНИЯ ===')
console.log('')
for (const [name, addr] of [
  ['vWBNB', VWBNB],
  ['vUSDT', VUSDT],
]) {
  try {
    const [cap, cash, supply] = await Promise.all([
      client.readContract({ address: COMPTROLLER, abi: comptrollerAbi, functionName: 'supplyCaps', args: [addr] }),
      client.readContract({ address: addr, abi: vAbi, functionName: 'getCash' }),
      client.readContract({ address: addr, abi: vAbi, functionName: 'totalSupply' }),
    ])
    console.log(`  ${name}:`)
    console.log(`     supplyCap: ${cap === 0n ? 'НЕ УСТАНОВЛЕН (без потолка)' : cap.toString()}`)
    console.log(`     cash: ${(Number(cash) / 1e18).toLocaleString('en', { maximumFractionDigits: 2 })}`)
  } catch (e) {
    console.log(`  ${name}: ошибка ${String(e.shortMessage || e.message).slice(0, 50)}`)
  }
}

console.log('')
console.log('=== 3. RESERVE FACTOR: СКОЛЬКО ЗАБИРАЕТ ПРОТОКОЛ ===')
console.log('')
for (const [name, addr] of [
  ['vWBNB', VWBNB],
  ['vUSDT', VUSDT],
]) {
  try {
    const [rf, sr, br] = await Promise.all([
      client.readContract({ address: addr, abi: vAbi, functionName: 'reserveFactorMantissa' }),
      client.readContract({ address: addr, abi: vAbi, functionName: 'supplyRatePerBlock' }),
      client.readContract({ address: addr, abi: vAbi, functionName: 'borrowRatePerBlock' }),
    ])
    const rfPct = (Number(rf) / 1e18) * 100
    console.log(`  ${name}:`)
    console.log(`     reserveFactor: ${rfPct.toFixed(2)}% (это уже вычтено из APY поставщика)`)
    console.log(`     supplyRatePerBlock: ${sr}`)
    console.log(`     borrowRatePerBlock: ${br}`)
  } catch (e) {
    console.log(`  ${name}: ошибка`)
  }
}

console.log('')
console.log('=== 4. СТАБИЛЬНОСТЬ APY ===')
console.log('')
const latest = await client.getBlock({ blockTag: 'latest' })
const older = await client.getBlock({ blockNumber: latest.number - 2000n })
const blockTime = Number(latest.timestamp - older.timestamp) / 2000
const blocksPerYear = (365 * 24 * 3600) / blockTime

for (const [name, addr] of [
  ['vWBNB', VWBNB],
  ['vUSDT', VUSDT],
]) {
  const [sr, cash, borr, rf] = await Promise.all([
    client.readContract({ address: addr, abi: vAbi, functionName: 'supplyRatePerBlock' }),
    client.readContract({ address: addr, abi: vAbi, functionName: 'getCash' }),
    client.readContract({ address: addr, abi: vAbi, functionName: 'totalBorrows' }),
    client.readContract({ address: addr, abi: vAbi, functionName: 'reserveFactorMantissa' }),
  ])
  const perBlock = Number(sr) / 1e18
  const apy = Math.pow(1 + perBlock, blocksPerYear) - 1
  const util = Number(borr) / (Number(cash) + Number(borr))
  console.log(`  ${name}: APY ${(apy * 100).toFixed(4)}%  загрузка ${(util * 100).toFixed(2)}%`)
  console.log(`     ⚠ APY плавающий: зависит от загрузки. При падении загрузки`)
  console.log(`       APY упадёт. При 0% загрузки доход = 0.`)
}

console.log('')
console.log('=== 5. КЛЮЧЕВОЙ РИСК: ОТКАЗ В ВЫВОДЕ ===')
console.log('')
console.log('  Venus ограничивает вывод, когда загрузка приближается к 100%:')
console.log('  свободных средств просто нет — они выданы заёмщикам.')
console.log('')
const [cashU, borrU] = await Promise.all([
  client.readContract({ address: VUSDT, abi: vAbi, functionName: 'getCash' }),
  client.readContract({ address: VUSDT, abi: vAbi, functionName: 'totalBorrows' }),
])
const utilU = Number(borrU) / (Number(cashU) + Number(borrU))
console.log(`  vUSDT сейчас: загрузка ${(utilU * 100).toFixed(2)}%`)
console.log(`  свободно: $${(Number(cashU) / 1e18).toLocaleString('en', { maximumFractionDigits: 0 })}`)
console.log(`  Если загрузка дойдёт до 100%, redeem откажет ВСЕМ.`)
console.log('')
console.log('  Для AMM это фатально: пул обещает отдать токены в той же')
console.log('  транзакции. Если не может — своп откатывается, трейдер уходит.')
console.log('')
console.log('  ЗАЩИТА, которая обязана быть в коде:')
console.log('    1. Не размещать ВСЮ ликвидность — оставлять буфер в пуле.')
console.log('    2. Проверять успех redeem, и при отказе откатывать своп')
console.log('       с понятной ошибкой, а не с непонятным revert.')
console.log('    3. Следить за загрузкой и не размещать при >90%.')