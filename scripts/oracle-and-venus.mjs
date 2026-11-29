// Внешние протоколы на BSC: есть ли оракул нужной частоты и сколько даёт Venus.
//
// От этого зависит ответ на вопрос «PMM или лендинг». Оба варианта опираются
// на внешнюю инфраструктуру, и если её нет или она медленная, оба варианта
// отпадают — независимо от того, как красиво выглядят формулы.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const aggregatorAbi = parseAbi([
  'function description() view returns (string)',
  'function decimals() view returns (uint8)',
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
])

// Известные адреса Chainlink на BSC. Проверяем существование чтением
// description(), а не по документации: адрес мог измениться.
const FEEDS = {
  'BNB/USD': '0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE',
  'USDT/USD': '0xB97Ad0E74fa7d920791E90258A6E2085088b4320',
  'BUSD/USD': '0xcBb98864Ef56E9042e7d2efef76141f15731B82f',
}

console.log('=== CHAINLINK НА BSC ===')
const now = Math.floor(Date.now() / 1000)
const feedInfo = {}

for (const [label, addr] of Object.entries(FEEDS)) {
  try {
    const [desc, dec, round] = await Promise.all([
      client.readContract({ address: addr, abi: aggregatorAbi, functionName: 'description' }),
      client.readContract({ address: addr, abi: aggregatorAbi, functionName: 'decimals' }),
      client.readContract({ address: addr, abi: aggregatorAbi, functionName: 'latestRoundData' }),
    ])
    const price = Number(round[1]) / 10 ** Number(dec)
    const updatedAt = Number(round[3])
    const age = now - updatedAt
    feedInfo[label] = { price, age, addr, desc }
    console.log(`  ${label}: ${desc}`)
    console.log(`     адрес: ${addr}`)
    console.log(`     цена: ${price.toFixed(4)}, decimals ${dec}`)
    console.log(`     обновлён: ${age} с назад (${(age / 60).toFixed(1)} мин)`)
    console.log(`     возраст ответа > 60 с? ${age > 60 ? 'ДА — для DEX это устаревшая цена' : 'нет'}`)
  } catch (e) {
    console.log(`  ${label}: НЕ НАЙДЕН по адресу ${addr}`)
    console.log(`     ${String(e.shortMessage || e.message).split('\n')[0].slice(0, 80)}`)
  }
  console.log('')
}

// --- Pyth: есть ли на BSC ---
console.log('=== PYTH НА BSC ===')
const PYTH = '0xff1a0f4744e8582DF1aE09D5611b887B6a12925C'
try {
  const code = await client.getCode({ address: PYTH })
  if (code && code !== '0x') {
    console.log(`  контракт есть по адресу ${PYTH} (${(code.length - 2) / 2} байт)`)
    console.log('  Pyth на BSC работает по pull-модели: цену надо ОБНОВИТЬ')
    console.log('  в той же транзакции, заплатив комиссию за обновление.')
    console.log('  Значит каждый своп через такой пул дороже на стоимость обновления.')
  } else {
    console.log('  контракта нет по этому адресу')
  }
} catch (e) {
  console.log('  ошибка:', String(e.shortMessage || e.message).slice(0, 70))
}

console.log('')
console.log('=== VENUS (лендинг на BSC) ===')
const vTokenAbi = parseAbi([
  'function supplyRatePerBlock() view returns (uint256)',
  'function exchangeRateStored() view returns (uint256)',
  'function symbol() view returns (string)',
  'function totalSupply() view returns (uint256)',
  'function getCash() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
])

const VTOKENS = {
  vUSDT: '0xfD5840Cd36d94D7229439859C0112a4185BC0255',
  vBNB: '0xA07c5b74C9B40447a954e1466938b865b6BBea36',
  vUSDC: '0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8',
}

// Реальное время блока BSC: считаем по двум блокам.
const latest = await client.getBlock({ blockTag: 'latest' })
const older = await client.getBlock({ blockNumber: latest.number - 1000n })
const blockTime = Number(latest.timestamp - older.timestamp) / 1000
const blocksPerYear = (365 * 24 * 3600) / blockTime

console.log(`  время блока BSC: ${blockTime.toFixed(3)} с (замер по 1000 блокам)`)
console.log(`  блоков в году: ${Math.round(blocksPerYear).toLocaleString()}`)
console.log('')

for (const [name, addr] of Object.entries(VTOKENS)) {
  try {
    const [sym, rate] = await Promise.all([
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'symbol' }),
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'supplyRatePerBlock' }),
    ])
    // APY из ставки за блок: (1 + r)^n - 1
    const perBlock = Number(rate) / 1e18
    const apy = Math.pow(1 + perBlock, blocksPerYear) - 1
    console.log(`  ${sym}:`)
    console.log(`     адрес: ${addr}`)
    console.log(`     ставка за блок: ${rate.toString()}`)
    console.log(`     APY поставщика: ${(apy * 100).toFixed(2)}%`)
  } catch (e) {
    console.log(`  ${name}: ошибка ${String(e.shortMessage || e.message).slice(0, 60)}`)
  }
}

console.log('')
console.log('=== ГАЗ BSC ===')
const gasPrice = await client.getGasPrice()
const bnbPrice = feedInfo['BNB/USD']?.price ?? 560
console.log(`  цена газа: ${(Number(gasPrice) / 1e9).toFixed(4)} gwei`)
console.log(`  BNB: $${bnbPrice.toFixed(2)}`)
for (const [label, units] of [
  ['своп в нашем пуле', 120_310],
  ['продажа WBNB (дорогая)', 3_689_364],
  ['погашение в Venus (примерно)', 180_000],
  ['обновление Pyth (примерно)', 100_000],
]) {
  const usd = (units * Number(gasPrice) * 1e-9) * bnbPrice
  console.log(`  ${label.padEnd(28)} ${units.toLocaleString().padStart(9)} газа = $${usd.toFixed(6)}`)
}

console.log('')
console.log('=== ЧТО ЭТО ЗНАЧИТ ===')
const bnb = feedInfo['BNB/USD']
if (bnb) {
  console.log(`  Chainlink BNB/USD обновлялся ${(bnb.age / 60).toFixed(1)} мин назад.`)
  console.log('  Для пула, который двигает цену за оракулом, ответ должен быть')
  console.log('  свежим КАЖДЫЙ БЛОК (0.45–0.75 с). Разница в тысячи раз — это и')
  console.log('  есть окно, в котором арбитражник снимает деньги с такого пула.')
}