// Какие тиры реально включены и какие пулы уже созданы.
//
// Первая попытка читать feeTiers(i) вернула ошибку декодирования: структура
// с int24 в viem читается иначе, чем ожидалось. Обхожу — спрашиваю напрямую
// по каждой известной комиссии из кода: 50, 500, 2500, 10000.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const SEM = null

const abi = parseAbi([
  'function tickSpacingFor(uint24) view returns (int24)',
  'function jitDelayBlocks(uint24) view returns (uint64)',
  'function reversalPenaltyK(uint24) view returns (uint24)',
  'function getPool(address, address, uint24) view returns (address)',
  'function allPoolsLength() view returns (uint256)',
  'function allPools(uint256) view returns (address)',
  'function feeTiersLength() view returns (uint256)',
])

const CANDIDATE_FEES = [50, 500, 2500, 10000]
const ZERO = '0x0000000000000000000000000000000000000000'

console.log('=== ТИРЫ КОМИССИЙ ===')
console.log('')
const enabled = []
for (const fee of CANDIDATE_FEES) {
  try {
    const spacing = await client.readContract({ address: FACTORY, abi, functionName: 'tickSpacingFor', args: [fee] })
    const sp = Number(spacing)
    if (sp === 0) {
      console.log(`  ${(fee / 10000).toString().padEnd(6)}% — ВЫКЛЮЧЕН`)
      continue
    }
    const jit = await client.readContract({ address: FACTORY, abi, functionName: 'jitDelayBlocks', args: [fee] })
    const k = await client.readContract({ address: FACTORY, abi, functionName: 'reversalPenaltyK', args: [fee] })
    const pool = await client.readContract({ address: FACTORY, abi, functionName: 'getPool', args: [WBNB, USDT, fee] })
    const has = pool && pool !== ZERO
    enabled.push({ fee, sp, jit: Number(jit), k: Number(k), pool, has })
    console.log(`  ${(fee / 10000).toString().padEnd(6)}% — ВКЛЮЧЁН, шаг ${sp}`)
    console.log(`     JIT-задержка: ${jit} блоков, штраф k=${k}`)
    console.log(`     пул WBNB/USDT: ${has ? pool : 'НЕ СОЗДАН — можно создать, только газ (~2M)'}`)
    console.log('')
  } catch (e) {
    console.log(`  ${fee}: ошибка ${String(e.shortMessage || e.message).slice(0, 50)}`)
  }
}

console.log('=== ИТОГ ===')
const free = enabled.filter((t) => !t.has)
console.log(`  включено тиров: ${enabled.length} из 4`)
console.log(`  пулов WBNB/USDT: ${enabled.filter((t) => t.has).length}`)
console.log(`  свободных тиров: ${free.length}`)
console.log('')

if (free.length > 0) {
  console.log('  МОЖНО создать новый пул БЕЗ новой фабрики:')
  for (const t of free) {
    console.log(`     комиссия ${t.fee / 10000}%, шаг ${t.spacing}`)
  }
  console.log('')
  console.log('  Что это даёт:')
  console.log('     • отдельный пул, отдельная цена, отдельная ликвидность;')
  console.log('     • старый пул не трогается вообще;')
  console.log('     • логика ТА ЖЕ (код вшит в фабрику) — flash, callback, всё как есть;')
  console.log('     • стоимость: только газ createPool, без деплоя фабрики.')
  console.log('')
  console.log('  Что это НЕ даёт:')
  console.log('     • нельзя добавить новую логику (PMM, Venus) — для этого нужна')
  console.log('       новая фабрика, потому что код пула вшит в неё.')
} else {
  console.log('  Свободных тиров нет. Новый пул WBNB/USDT требует новой фабрики.')
}

console.log('')
const len = Number(await client.readContract({ address: FACTORY, abi, functionName: 'allPoolsLength' }))
console.log(`  Всего пулов в фабрике: ${len}`)
for (let i = 0; i < len; i++) {
  const p = await client.readContract({ address: FACTORY, abi, functionName: 'allPools', args: [BigInt(i)] })
  console.log(`     ${i}: ${p}`)
}
const tiersLen = Number(await client.readContract({ address: FACTORY, abi, functionName: 'feeTiersLength' }))
console.log(`  feeTiersLength: ${tiersLen}`)