// СОСТОЯНИЕ ПУЛА ПОСЛЕ СНЯТИЯ + РЫНКИ VENUS ДЛЯ WBNB.
//
// Два вопроса, от которых зависит весь анализ:
//   1. Сколько сейчас в пуле (пользователь говорит, что снял).
//   2. Есть ли у Venus рынок под WBNB. Если только vBNB (нативный BNB),
//      то WBNB придётся разворачивать в BNB и обратно — это +2 операции
//      и +газ на каждый цикл. Это меняет экономику.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'

const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)'])
const poolAbi = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint128 liquidity, uint24 fee, int24 tickSpacing)',
  'function getReserves() view returns (uint256, uint256)',
])

console.log('=== 1. СОСТОЯНИЕ ПУЛА СЕЙЧАС ===')
const [slot, reserves, usdtBal, wbnbBal] = await Promise.all([
  client.readContract({ address: POOL, abi: poolAbi, functionName: 'slot0' }),
  client.readContract({ address: POOL, abi: poolAbi, functionName: 'getReserves' }),
  client.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [POOL] }),
  client.readContract({ address: WBNB, abi: erc20, functionName: 'balanceOf', args: [POOL] }),
])

console.log(`  sqrtPriceX96: ${slot[0]}`)
console.log(`  tick:         ${slot[1]}`)
console.log(`  liquidity:    ${slot[2]}`)
console.log(`  fee:          ${slot[3]}`)
console.log(`  tickSpacing:  ${slot[4]}`)
console.log('')
console.log(`  USDT в пуле: ${formatUnits(usdtBal, 18)}`)
console.log(`  WBNB в пуле: ${formatUnits(wbnbBal, 18)}`)
console.log(`  getReserves: ${formatUnits(reserves[0], 18)} / ${formatUnits(reserves[1], 18)}`)
console.log('')

const bnbPrice = 550.39
const usdtUsd = Number(formatUnits(usdtBal, 18))
const wbnbUsd = Number(formatUnits(wbnbBal, 18)) * bnbPrice
console.log(`  TVL примерно: $${(usdtUsd + wbnbUsd).toFixed(4)}`)
console.log('')

if (slot[2] === 0n) {
  console.log('  ЛИКВИДНОСТЬ = 0. Пул пуст: вся ликвидность выведена.')
} else {
  console.log('  Ликвидность есть — позиция ещё открыта.')
}

// ============================================================
console.log('')
console.log('=== 2. РЫНКИ VENUS: ЕСТЬ ЛИ ПОД WBNB ===')
console.log('')

const vAbi = parseAbi([
  'function symbol() view returns (string)',
  'function underlying() view returns (address)',
  'function supplyRatePerBlock() view returns (uint256)',
  'function getCash() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function decimals() view returns (uint8)',
])

// Известные vToken на BSC. vBNB — НАТИВНЫЙ BNB, не WBNB.
const VTOKENS = {
  vBNB: '0xA07c5b74C9B40447a954e1466938b865b6BBea36',
  vUSDT: '0xfD5840Cd36d94D7229439859C0112a4185BC0255',
  vUSDC: '0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8',
  vWBNB_candidate1: '0x6bCa74586218dB42ea98Bfb60BdA6d9C39f7eA43',
  vBUSD: '0x95c78222B3D6e262426483D42CfA53685A67Ab9D',
}

// Время блока и блоков в году
const latest = await client.getBlock({ blockTag: 'latest' })
const older = await client.getBlock({ blockNumber: latest.number - 2000n })
const blockTime = Number(latest.timestamp - older.timestamp) / 2000
const blocksPerYear = (365 * 24 * 3600) / blockTime
console.log(`  время блока: ${blockTime.toFixed(4)} с, блоков/год: ${Math.round(blocksPerYear).toLocaleString()}`)
console.log('')

const found = {}
for (const [name, addr] of Object.entries(VTOKENS)) {
  try {
    const [sym, rate, cash, borrows] = await Promise.all([
      client.readContract({ address: addr, abi: vAbi, functionName: 'symbol' }),
      client.readContract({ address: addr, abi: vAbi, functionName: 'supplyRatePerBlock' }),
      client.readContract({ address: addr, abi: vAbi, functionName: 'getCash' }),
      client.readContract({ address: addr, abi: vAbi, functionName: 'totalBorrows' }),
    ])
    let underlying = null
    try {
      underlying = await client.readContract({ address: addr, abi: vAbi, functionName: 'underlying' })
    } catch {
      underlying = 'НАТИВНЫЙ BNB (нет underlying)'
    }
    const perBlock = Number(rate) / 1e18
    const apy = Math.pow(1 + perBlock, blocksPerYear) - 1
    const util = Number(borrows) / (Number(cash) + Number(borrows)) || 0

    found[sym] = { addr, apy, underlying, util }
    console.log(`  ${sym}:`)
    console.log(`     адрес:      ${addr}`)
    console.log(`     underlying: ${underlying}`)
    console.log(`     APY:        ${(apy * 100).toFixed(4)}%`)
    console.log(`     загрузка:   ${(util * 100).toFixed(2)}%`)
    console.log('')
  } catch (e) {
    console.log(`  ${name}: нет контракта (${String(e.shortMessage || e.message).split('\n')[0].slice(0, 45)})`)
  }
}

console.log('=== ВЫВОД ПО РЫНКАМ ===')
const hasWbnbMarket = Object.keys(found).some((s) => s.toLowerCase().includes('wbnb'))
console.log(`  рынок под WBNB существует: ${hasWbnbMarket ? 'ДА' : 'НЕТ'}`)
console.log('')
if (!hasWbnbMarket) {
  console.log('  У Venus есть только vBNB — это НАТИВНЫЙ BNB, не токен WBNB.')
  console.log('')
  console.log('  Значит для размещения WBNB в Venus нужен цикл:')
  console.log('     1. WBNB.withdraw() → получить нативный BNB')
  console.log('     2. vBNB.mint()      → внести BNB, получить vBNB')
  console.log('     ... при возврате наоборот:')
  console.log('     3. vBNB.redeem()    → забрать BNB')
  console.log('     4. WBNB.deposit()   → обернуть обратно в WBNB')
  console.log('')
  console.log('  Это 4 операции вместо 2, и каждая стоит газа.')
  console.log('  Плюс vBNB даёт APY 0.02% — доход не покроет даже это.')
}