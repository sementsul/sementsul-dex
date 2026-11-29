// МОЖНО ЛИ СОЗДАТЬ НОВЫЙ ПУЛ БЕЗ НОВОЙ ФАБРИКИ — и сколько это стоит.
//
// Ключевой факт из кода: createPool() создаёт пул через
//   new SementsulV3Pool{salt: keccak256(abi.encode(token0, token1, _fee))}()
// То есть КОД ПУЛА ВШИТ В ФАБРИКУ. Новую логику пула нельзя добавить
// в существующую фабрику — нужна новая фабрика.
//
// НО: если новому пулу не нужна новая логика (другая комиссия, другой
// диапазон — это параметры, а не код), то его можно создать на СУЩЕСТВУЮЩЕЙ
// фабрике бесплатно, просто выбрав другой тир комиссии.
//
// Проверяем, какие тиры включены и сколько пулов уже есть.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const FACTORY_V3 = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const abi = parseAbi([
  'function feeTiersLength() view returns (uint256)',
  'function feeTiers(uint256) view returns (uint24 fee, int24 tickSpacing, uint64 jitDelayBlocks, uint24 reversalPenaltyK)',
  'function tickSpacingFor(uint24) view returns (int24)',
  'function getPool(address, address, uint24) view returns (address)',
  'function allPoolsLength() view returns (uint256)',
  'function allPools(uint256) view returns (address)',
  'function poolFor(address, address, uint24) view returns (address)',
  'function jitDelayBlocks(uint24) view returns (uint64)',
  'function reversalPenaltyK(uint24) view returns (uint24)',
])

console.log('=== ФАБРИКА V3 НА ЦЕПИ ===')
console.log(`  адрес: ${FACTORY_V3}`)
console.log('')

let tiersLen = 0
try {
  tiersLen = Number(await client.readContract({ address: FACTORY_V3, abi, functionName: 'feeTiersLength' }))
  console.log(`  количество тиров: ${tiersLen}`)
} catch (e) {
  console.log(`  feeTiersLength не отвечает: ${String(e.shortMessage || e.message).slice(0, 60)}`)
}

// MAX_TIERS = 4 по коду. Если тиров 4 — свободных нет.
const MAX_TIERS = 4
console.log(`  максимум по коду (MAX_TIERS): ${MAX_TIERS}`)
console.log(`  свободных тиров: ${MAX_TIERS - tiersLen}`)
console.log('')

const enabled = []
for (let i = 0; i < tiersLen; i++) {
  try {
    const fee = await client.readContract({ address: FACTORY_V3, abi, functionName: 'feeTiers', args: [BigInt(i)] })
    const feeValue = Number(fee[0] ?? fee)
    const spacing = await client.readContract({ address: FACTORY_V3, abi, functionName: 'tickSpacingFor', args: [feeValue] })
    const jit = await client.readContract({ address: FACTORY_V3, abi, functionName: 'jitDelayBlocks', args: [feeValue] })
    const k = await client.readContract({ address: FACTORY_V3, abi, functionName: 'reversalPenaltyK', args: [feeValue] })
    const pool = await client.readContract({ address: FACTORY_V3, abi, functionName: 'getPool', args: [WBNB, USDT, feeValue] })
    const hasPool = pool && pool !== '0x0000000000000000000000000000000000000000'
    enabled.push({ fee: feeValue, spacing: Number(spacing), jit: Number(jit), k: Number(k), pool, hasPool })
    console.log(`  тир ${i}: комиссия ${feeValue / 10000}%  шаг ${spacing}  JIT ${jit} блоков  k=${k}`)
    console.log(`     пул WBNB/USDT: ${hasPool ? pool : 'НЕ СОЗДАН (можно создать бесплатно)'}`)
  } catch (e) {
    console.log(`  тир ${i}: ошибка ${String(e.shortMessage || e.message).slice(0, 50)}`)
  }
}

console.log('')
console.log('=== ВЫВОД ПО ФАБРИКЕ ===')
const freeTiers = enabled.filter((t) => !t.hasPool)
if (freeTiers.length > 0) {
  console.log('  Свободные тиры для WBNB/USDT есть:')
  for (const t of freeTiers) {
    console.log(`     ${t.fee / 10000}% (шаг ${t.spacing}) — новый пул без деплоя, только газ createPool`)
  }
  console.log('')
  console.log('  ВАЖНО: это ДРУГОЙ пул с ДРУГОЙ комиссией, но ТОЙ ЖЕ логикой.')
  console.log('  Если нужна новая логика (PMM, Venus) — нужна новая фабрика.')
} else {
  console.log('  Свободных тиров нет — все 4 заняты пулами WBNB/USDT.')
  console.log('  Новый пул этой пары на существующей фабрике невозможен.')
}

console.log('')
const poolsLen = Number(await client.readContract({ address: FACTORY_V3, abi, functionName: 'allPoolsLength' }))
console.log(`=== ВСЕГО ПУЛОВ В ФАБРИКЕ: ${poolsLen} ===`)
for (let i = 0; i < poolsLen; i++) {
  const p = await client.readContract({ address: FACTORY_V3, abi, functionName: 'allPools', args: [BigInt(i)] })
  console.log(`  ${i}: ${p}`)
}

console.log('')
console.log('=== СТОИМОСТЬ НОВОЙ ФАБРИКИ ===')
// Фабрика содержит код пула внутри (new SementsulV3Pool{...}()), поэтому
// её creation code = свой код + код пула. Деплой дорогой.
const gasPrice = await client.getGasPrice()
const gwei = Number(gasPrice) / 1e9
console.log(`  газ: ${gwei.toFixed(4)} gwei`)
// Оценка: ~5M газа на деплой фабрики с вшитым пулом
for (const gas of [3_000_000, 5_000_000, 7_000_000]) {
  const bnb = gas * gwei * 1e-9
  console.log(`  ${(gas / 1e6).toFixed(0)}M газа = ${bnb.toFixed(6)} BNB = $${(bnb * 550.39).toFixed(4)}`)
}
console.log('')
console.log('  Плюс createPool: ещё ~2M газа (деплой пула).')
console.log('  Плюс initializePrice и mint: ~500k.')
console.log('')
console.log('  Баланс админа по последним данным: 0.000264328 BNB.')
console.log('  Этого хватит примерно на 5M газа — впритык на одну фабрику.')