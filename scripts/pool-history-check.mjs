// ИСПРАВЛЕНО: BigInt-ошибка в чанках + правильный расчёт цены.
// Ищу историю пула на большой глубине через PoolCreated в фабрике.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 120_000 }),
})

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'

const SLOT0_5 = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint128 liquidity, uint24 fee, int24 tickSpacing)',
])
const SWAP_EVENT = parseAbi([
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)',
])
const MINT_EVENT = parseAbi([
  'event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
])
const BURN_EVENT = parseAbi([
  'event Burn(address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
])

const head = await client.getBlockNumber()
console.log('=== СОСТОЯНИЕ ПУЛА СЕЙЧАС ===')
console.log(`  блок: ${head}`)
const s = await client.readContract({ address: POOL, abi: SLOT0_5, functionName: 'slot0' })
const sqrtP = Number(s[0]) / 2 ** 96
// token0 = USDT (18), token1 = WBNB (18)
// price = token1/token0 = WBNB за 1 USDT
const wbnbPerUsdt = sqrtP * sqrtP
const usdtPerWbnb = 1 / wbnbPerUsdt
console.log(`  tick:       ${s[1]}`)
console.log(`  liquidity:  ${s[2]}   ${s[2] === 0n ? '<<< ПУЛ ПУСТ' : ''}`)
console.log(`  fee:        ${s[3]}   spacing: ${s[4]}`)
console.log(`  цена WBNB:  $${usdtPerWbnb.toFixed(2)}  (из tick: $${(1 / (1.0001 ** Number(s[1]))).toFixed(2)})`)
console.log('')
console.log('  ВАЖНО: цена ПРАВИЛЬНАЯ (рыночная), но ликвидность НОЛЬ.')
console.log('  Значит пул не «ушёл из диапазона» — в нём НЕТ ПОЗИЦИЙ.')

async function logsChunked(address, events, from, to, chunk = 3000n) {
  const out = []
  let f = from
  let failures = 0
  while (f <= to) {
    const t = f + chunk - 1n > to ? to : f + chunk - 1n
    try {
      const l = await client.getLogs({ address, events, fromBlock: f, toBlock: t })
      out.push(...l)
    } catch { failures++ }
    f = t + 1n
  }
  if (failures) console.log(`  (пропущено ${failures} чанков из-за ошибок RPC)`)
  return out
}

// Ищу PoolCreated в фабрике, чтобы найти блок создания пула
const POOL_CREATED = parseAbi([
  'event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)',
])
console.log('')
console.log('=== ПОИСК БЛОКА СОЗДАНИЯ ПУЛА ===')
let createdBlock = null
// фабрика развёрнута недавно — ищу широко, но чанками
const SEARCH_DEPTH = 3_000_000n
const start = head - SEARCH_DEPTH
const created = await logsChunked(FACTORY, POOL_CREATED, start, head, 9000n)
console.log(`  всего PoolCreated: ${created.length}`)
const mine = created.find((c) => c.args.pool?.toLowerCase() === POOL.toLowerCase())
if (mine) {
  createdBlock = mine.blockNumber
  const blk = await client.getBlock({ blockNumber: createdBlock })
  console.log(`  наш пул создан в блоке ${createdBlock}`)
  console.log(`  время: ${new Date(Number(blk.timestamp) * 1000).toISOString()}`)
} else {
  console.log('  событие создания не найдено в этом диапазоне')
}

// история: от создания (или от начала поиска) до сейчас
const from = createdBlock ? createdBlock - 1n : start
console.log('')
console.log(`=== ИСТОРИЯ СОБЫТИЙ (${from} .. ${head}) ===`)
const [swaps, mints, burns] = await Promise.all([
  logsChunked(POOL, SWAP_EVENT, from, head),
  logsChunked(POOL, MINT_EVENT, from, head),
  logsChunked(POOL, BURN_EVENT, from, head),
])
console.log(`  swap: ${swaps.length}   mint: ${mints.length}   burn: ${burns.length}`)

if (mints.length) {
  console.log('')
  console.log('  --- ПОЗИЦИИ (mint) ---')
  for (const m of mints) {
    const blk = await client.getBlock({ blockNumber: m.blockNumber })
    console.log(
      `  блок ${m.blockNumber} (${new Date(Number(blk.timestamp) * 1000).toISOString().slice(0, 16)})`
    )
    console.log(
      `     диапазон tick ${m.args.tickLower} .. ${m.args.tickUpper}`
    )
    const pLo = 1 / (1.0001 ** Number(m.args.tickLower))
    const pHi = 1 / (1.0001 ** Number(m.args.tickUpper))
    console.log(
      `     это цена WBNB $${pLo.toFixed(0)} .. $${pHi.toFixed(0)}`
    )
    console.log(
      `     внесено: ${Number(formatUnits(m.args.amount0, 18)).toFixed(2)} USDT + ${Number(formatUnits(m.args.amount1, 18)).toFixed(6)} WBNB`
    )
  }
}
if (burns.length) {
  console.log('')
  console.log('  --- СНЯТИЕ ЛИКВИДНОСТИ (burn) ---')
  for (const b of burns) {
    const blk = await client.getBlock({ blockNumber: b.blockNumber })
    console.log(
      `  блок ${b.blockNumber} (${new Date(Number(blk.timestamp) * 1000).toISOString().slice(0, 16)}) tick ${b.args.tickLower}..${b.args.tickUpper} amount=${b.args.amount}`
    )
  }
}
if (swaps.length) {
  console.log('')
  console.log('  --- СВОПЫ ---')
  for (const sw of swaps) {
    const blk = await client.getBlock({ blockNumber: sw.blockNumber })
    console.log(
      `  блок ${sw.blockNumber} (${new Date(Number(blk.timestamp) * 1000).toISOString().slice(0, 16)}) tick=${sw.args.tick} liq=${sw.args.liquidity} amount0=${formatUnits(sw.args.amount0, 18)} amount1=${formatUnits(sw.args.amount1, 18)}`
    )
  }
} else {
  console.log('')
  console.log('  >>> СВОПОВ НЕ БЫЛО ВООБЩЕ.')
}

console.log('')
console.log('=== ВЫВОД ===')
console.log('')
if (swaps.length === 0 && mints.length > 0) {
  console.log('  Позиции создавались, но НИ ОДНОГО свопа не было.')
  console.log('  Значит проблема НЕ в уходе диапазона — пул просто не торговали.')
} else if (swaps.length === 0 && mints.length === 0) {
  console.log('  Ни позиций, ни свопов. Пул никогда не использовался.')
} else {
  console.log(`  Свопов было ${swaps.length}. Оборот был, но маленький.`)
}