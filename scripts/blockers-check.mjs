// ПРОВЕРКА ТРЁХ БЛОКЕРОВ, КОТОРЫЕ РЕШАЮТ ВСЁ.
//
// 1. Тир 0.05% на существующей фабрике УЖЕ ЗАНЯТ старым пулом.
//    Значит новый пул на 0.05% там создать НЕЛЬЗЯ (POOL_EXISTS).
//
// 2. Рынок vWBNB существует (я раньше проверял неверный адрес — исправляю).
//    Но APY у него 0.0549% — это не доход, а округление.
//
// 3. Сколько капитала у пользователя после снятия из пула.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const POOL_OLD = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const VWBNB = '0x6bCa74586218dB34cdB402295796b79663d816e9'
const VUSDT = '0xfD5840Cd36d94D7229439859C0112a4185BC0255'

const RECEIVER = '0x22eA591615435a2aF0F705962f85C55FE7B4eB5C'
const ADMIN = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'

const factoryAbi = parseAbi([
  'function getPool(address, address, uint24) view returns (address)',
  'function poolFor(address, address, uint24) view returns (address)',
])
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)'])
const vAbi = parseAbi([
  'function symbol() view returns (string)',
  'function supplyRatePerBlock() view returns (uint256)',
  'function getCash() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function underlying() view returns (address)',
  'function exchangeRateStored() view returns (uint256)',
])

console.log('=== 1. ТИР 0.05%: СВОБОДЕН ИЛИ ЗАНЯТ? ===')
console.log('')
for (const fee of [50, 500, 2500, 10000]) {
  const pool = await client.readContract({ address: FACTORY, abi: factoryAbi, functionName: 'getPool', args: [WBNB, USDT, fee] })
  const zero = '0x0000000000000000000000000000000000000000'
  const taken = pool && pool !== zero
  console.log(`  ${(fee / 10000).toString().padEnd(6)}% — ${taken ? `ЗАНЯТ: ${pool}` : 'свободен'}`)
  if (taken && fee === 500) {
    console.log(`           ^ это ТОТ ЖЕ старый пул: ${pool.toLowerCase() === POOL_OLD.toLowerCase()}`)
  }
}
console.log('')
const p500 = await client.readContract({ address: FACTORY, abi: factoryAbi, functionName: 'getPool', args: [WBNB, USDT, 500] })
if (p500.toLowerCase() === POOL_OLD.toLowerCase()) {
  console.log('  БЛОКЕР: тир 0.05% занят старым пулом.')
  console.log('  createPool(WBNB, USDT, 500) на этой фабрике упадёт с POOL_EXISTS.')
  console.log('')
  console.log('  Значит новый пул на 0.05% ТРЕБУЕТ НОВОЙ ФАБРИКИ.')
  console.log('  (Что совпадает с требованием новой логики — Venus. Так что')
  console.log('   новая фабрика нужна в любом случае.)')
}

console.log('')
console.log('=== 2. РЫНОК vWBNB (исправляю свою ошибку) ===')
console.log('')
const [sym, rate, cash, borrows, supply, underlying] = await Promise.all([
  client.readContract({ address: VWBNB, abi: vAbi, functionName: 'symbol' }),
  client.readContract({ address: VWBNB, abi: vAbi, functionName: 'supplyRatePerBlock' }),
  client.readContract({ address: VWBNB, abi: vAbi, functionName: 'getCash' }),
  client.readContract({ address: VWBNB, abi: vAbi, functionName: 'totalBorrows' }),
  client.readContract({ address: VWBNB, abi: vAbi, functionName: 'totalSupply' }),
  client.readContract({ address: VWBNB, abi: vAbi, functionName: 'underlying' }),
])

const latest = await client.getBlock({ blockTag: 'latest' })
const older = await client.getBlock({ blockNumber: latest.number - 2000n })
const blockTime = Number(latest.timestamp - older.timestamp) / 2000
const blocksPerYear = (365 * 24 * 3600) / blockTime

const perBlock = Number(rate) / 1e18
const apy = Math.pow(1 + perBlock, blocksPerYear) - 1
const util = Number(borrows) / (Number(cash) + Number(borrows))

console.log(`  ${sym} по адресу ${VWBNB}`)
console.log(`  underlying: ${underlying}`)
console.log(`  это WBNB? ${String(underlying).toLowerCase() === WBNB.toLowerCase() ? 'ДА' : 'нет'}`)
console.log(`  APY поставщика: ${(apy * 100).toFixed(4)}%`)
console.log(`  свободно (cash): ${(Number(cash) / 1e18).toLocaleString('en', { maximumFractionDigits: 2 })} WBNB`)
console.log(`  выдано (borrows): ${(Number(borrows) / 1e18).toLocaleString('en', { maximumFractionDigits: 2 })} WBNB`)
console.log(`  загрузка: ${(util * 100).toFixed(2)}%`)
console.log('')
console.log(`  Для сравнения vUSDT: APY 4.00%, загрузка 81.58%`)
console.log('')
console.log(`  РАЗНИЦА: WBNB даёт ${(apy * 100).toFixed(4)}%, USDT — 4.00%. В ${(0.04 / apy).toFixed(0)} раз.`)

console.log('')
console.log('=== 3. КАПИТАЛ ПОСЛЕ СНЯТИЯ ===')
console.log('')
for (const [label, addr] of [
  ['receiver (владелец позиции)', RECEIVER],
  ['admin (деплоер)', ADMIN],
]) {
  const [w, u, bnb] = await Promise.all([
    client.readContract({ address: WBNB, abi: erc20, functionName: 'balanceOf', args: [addr] }),
    client.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [addr] }),
    client.getBalance({ address: addr }),
  ])
  const wf = Number(formatUnits(w, 18))
  const uf = Number(formatUnits(u, 18))
  const bf = Number(formatUnits(bnb, 18))
  console.log(`  ${label}`)
  console.log(`     ${addr}`)
  console.log(`     WBNB: ${wf.toFixed(8)} = $${(wf * 550.39).toFixed(2)}`)
  console.log(`     USDT: ${uf.toFixed(8)} = $${uf.toFixed(2)}`)
  console.log(`     BNB:  ${bf.toFixed(9)} = $${(bf * 550.39).toFixed(4)}`)
  console.log(`     ВСЕГО: $${(wf * 550.39 + uf + bf * 550.39).toFixed(2)}`)
  console.log('')
}

console.log('=== 4. ГАЗ: СКОЛЬКО НУЖНО НА НОВУЮ ФАБРИКУ ===')
const bal = await client.getBalance({ address: ADMIN })
const balBnb = Number(formatUnits(bal, 18))
const gasPrice = await client.getGasPrice()
const gwei = Number(gasPrice) / 1e9
const maxGas = balBnb / (gwei * 1e-9)
console.log(`  баланс admin: ${balBnb.toFixed(9)} BNB`)
console.log(`  газ: ${gwei} gwei`)
console.log(`  максимум газа: ${Math.floor(maxGas).toLocaleString()}`)
console.log('')
console.log(`  новая фабрика + createPool + initializePrice: ~7 000 000 газа`)
console.log(`  проходит: ${maxGas >= 7_000_000 ? 'ДА' : 'НЕТ — не хватает ' + Math.ceil(7_000_000 - maxGas).toLocaleString()}`)