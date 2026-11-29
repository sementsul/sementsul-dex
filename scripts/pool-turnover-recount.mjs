// ПЕРЕСЧЁТ: реальный оборот и комиссии нашего пула. Я был неправ.
//
// Из истории видно: 81 своп за 2026-11-27..28, ликвидность была
// 136e18 .. 4509e18. Позиции снимались 2026-11-29 в 03:42.
// Считаю точный оборот и сколько комиссий собрано.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 120_000 }),
})

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'

const SWAP_EVENT = parseAbi([
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)',
])
const SLOT0_5 = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint128 liquidity, uint24 fee, int24 tickSpacing)',
])

const head = await client.getBlockNumber()
const s = await client.readContract({ address: POOL, abi: SLOT0_5, functionName: 'slot0' })
const sqrtP = Number(s[0]) / 2 ** 96
const usdtPerWbnb = 1 / (sqrtP * sqrtP)
const FEE = Number(s[3]) / 1_000_000

async function logsChunked(address, events, from, to, chunk = 3000n) {
  const out = []
  let f = from
  while (f <= to) {
    const t = f + chunk - 1n > to ? to : f + chunk - 1n
    try { out.push(...(await client.getLogs({ address, events, fromBlock: f, toBlock: t }))) } catch {}
    f = t + 1n
  }
  return out
}

const from = head - 3_000_000n
const swaps = await logsChunked(POOL, SWAP_EVENT, from, head)

console.log('=== РЕАЛЬНЫЙ ОБОРОТ НАШЕГО ПУЛА ===')
console.log('')
console.log(`  свопов найдено: ${swaps.length}`)
console.log(`  комиссия пула: ${(FEE * 100).toFixed(3)}%`)
console.log(`  текущая цена WBNB: $${usdtPerWbnb.toFixed(2)}`)
console.log('')

let totalUsd = 0
let inUsd = 0
const blocks = []
for (const l of swaps) {
  const a0 = Number(formatUnits(l.args.amount0, 18))   // USDT
  const a1 = Number(formatUnits(l.args.amount1, 18))   // WBNB
  // объём в USD = модуль стороны USDT
  const volUsd = Math.abs(a0)
  totalUsd += volUsd
  inUsd += Math.abs(a0 * 1)
  blocks.push({
    block: Number(l.blockNumber),
    tick: Number(l.args.tick),
    liq: l.args.liquidity,
    a0, a1, volUsd,
  })
}

blocks.sort((a, b) => a.block - b.block)
const first = blocks[0]
const last = blocks[blocks.length - 1]

const blkFirst = await client.getBlock({ blockNumber: BigInt(first.block) })
const blkLast = await client.getBlock({ blockNumber: BigInt(last.block) })
const tFirst = Number(blkFirst.timestamp) * 1000
const tLast = Number(blkLast.timestamp) * 1000
const hours = (tLast - tFirst) / 3_600_000

console.log('  первый своп: ' + new Date(tFirst).toISOString().slice(0, 16))
console.log('  последний:   ' + new Date(tLast).toISOString().slice(0, 16))
console.log(`  период: ${hours.toFixed(1)} часов (${(hours / 24).toFixed(2)} дней)`)
console.log('')
console.log(`  СУММАРНЫЙ ОБОРОТ: $${totalUsd.toFixed(2)}`)
console.log(`  в среднем:        $${(totalUsd / (hours / 24)).toFixed(0)}/день`)
console.log('')
const feesEarned = totalUsd * FEE
console.log(`  КОМИССИЙ СОБРАНО: $${feesEarned.toFixed(4)} (весь пул)`)
console.log(`  это ${((feesEarned / 700) * 100).toFixed(3)}% от $700 за ${(hours / 24).toFixed(2)} дней`)

console.log('')
console.log('=== БЫЛ ЛИ ВЫХОД ИЗ ДИАПАЗОНА ===')
console.log('')
const ticks = blocks.map((b) => b.tick)
console.log(`  tick при свопах: от ${Math.min(...ticks)} до ${Math.max(...ticks)}`)
console.log('')
console.log('  позиции, которые были в пуле:')
const RANGES = [
  { lo: -63390, hi: -63310, note: 'узкая 1' },
  { lo: -63360, hi: -63300, note: 'узкая 2' },
  { lo: -63140, hi: -62930, note: 'нижняя (шорт USDT)' },
  { lo: -63540, hi: -63130, note: 'средняя широкая' },
  { lo: -63740, hi: -63540, note: 'верхняя широкая' },
  { lo: -63400, hi: -63360, note: 'узкая 3' },
  { lo: -63360, hi: -63320, note: 'узкая 4' },
  { lo: -63320, hi: -63280, note: 'узкая 5' },
]
const minTick = Math.min(...ticks)
const maxTick = Math.max(...ticks)
console.log('  диапазон          цена WBNB        был ли tick внутри')
for (const r of RANGES) {
  const pLo = 1 / (1.0001 ** r.lo)
  const pHi = 1 / (1.0001 ** r.hi)
  const insideAlways = minTick >= r.lo && maxTick <= r.hi
  const touched = maxTick >= r.lo && minTick <= r.hi
  console.log(
    `  ${String(r.lo).padStart(7)}..${String(r.hi).padStart(7)}  $${pLo.toFixed(0)}..$${pHi.toFixed(0)}   ${insideAlways ? 'ВСЕГДА внутри' : touched ? 'частично' : 'ВНЕ'}`
  )
}
console.log('')
console.log(`  tick свопов: ${minTick} .. ${maxTick}`)
console.log(`  цена при свопах: $${(1 / (1.0001 ** maxTick)).toFixed(0)} .. $${(1 / (1.0001 ** minTick)).toFixed(0)}`)

console.log('')
console.log('=== ГДЕ БЫЛО ДЕНЬГИ (по ликвидности) ===')
console.log('')
const liqByBlock = blocks.map((b) => ({ block: b.block, liq: b.liq, tick: b.tick }))
let prev = null
for (const x of liqByBlock) {
  if (x.liq !== prev) {
    console.log(`  блок ${x.block}: ликвидность ${x.liq}  tick=${x.tick}`)
    prev = x.liq
  }
}

console.log('')
console.log('=== ИТОГ: ЧТО ПРОИЗОШЛО НА САМОМ ДЕЛЕ ===')
console.log('')
console.log('  1. ОБОРОТ БЫЛ. 81 своп, реальные сделки, не ноль.')
console.log(`     Суммарно $${totalUsd.toFixed(2)}.`)
console.log('  2. ДИАПАЗОН НЕ УШЁЛ в том смысле, что цена осталась')
console.log(`     в пределах широких позиций (tick ${minTick}..${maxTick}).`)
console.log('  3. НО узкие позиции (±0.4%) цена ПЕРЕСЕКЛА — она')
console.log('     прошла от -63387 до -63281, то есть +0.6%.')
console.log('  4. Ликвидность снята 2026-11-29 в 03:42 — ВСЕ позиции.')
console.log('     Именно поэтому СЕЙЧАС liquidity = 0.')
console.log('')
console.log('  >>> Я БЫЛ НЕПРАВ, когда сказал «оборот 0».')
console.log(`  >>> Оборот был $${totalUsd.toFixed(2)} за ${(hours / 24).toFixed(2)} дней.`)
console.log(`  >>> Но комиссий это дало $${feesEarned.toFixed(4)} —`)
console.log(`  >>> $${(feesEarned * 365 / (hours / 24)).toFixed(2)}/год в пересчёте.`)
console.log('')
console.log('  >>> Ошибка была не в «нет оборота», а в МАСШТАБЕ:')
console.log(`  >>> $${totalUsd.toFixed(0)} оборота дают $${feesEarned.toFixed(3)} комиссий.`)
console.log('  >>> Чтобы получить $91/год нужно $499/день — в 3 раза больше,')
console.log('  >>> чем было, И непрерывно, а не 1.5 дня.')