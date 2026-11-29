// Точная трассировка реверта при продаже WBNB.
//
// Предыдущие попытки:
//   • газ 3M  → «не хватило газа»
//   • газ 5M+ → «реверт без текста»
//
// «Без текста» значит либо panic (0x4e487b71), либо revert без причины,
// либо всё-таки OOG, который RPC так показывает. Нужна трассировка:
// она покажет последние выполненные шаги и точку отказа.
import { createPublicClient, http, parseAbi, encodeFunctionData } from 'viem'
import { bsc } from 'viem/chains'

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const MAX_SQRT = 1461446703485210103287273052203988822378723970342n

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 180_000 }),
})

const abi = parseAbi([
  'function swap(address recipient, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96, bytes data) returns (int256, int256)',
])

const calldata = encodeFunctionData({
  abi,
  functionName: 'swap',
  args: [
    '0x0000000000000000000000000000000000000001',
    false,
    10n ** 15n,
    MAX_SQRT - 1n,
    '0x',
  ],
})

async function trace(gas) {
  const t0 = Date.now()
  try {
    const res = await client.request({
      method: 'debug_traceCall',
      params: [
        { to: POOL, data: calldata, gas: '0x' + gas.toString(16) },
        'latest',
        { tracer: 'callTracer', timeout: '60s' },
      ],
    })
    return { ok: true, res, ms: Date.now() - t0 }
  } catch (e) {
    return { ok: false, err: String(e.shortMessage || e.message).split('\n')[0].slice(0, 120), ms: Date.now() - t0 }
  }
}

console.log('=== ТРАССИРОВКА (callTracer) ===')
const t = await trace(8_000_000n)
if (t.ok) {
  // Разбираем дерево вызовов: ищем глубину и точку отказа
  let maxDepth = 0
  let calls = 0
  const reverts = []
  function walk(node, depth) {
    calls++
    maxDepth = Math.max(maxDepth, depth)
    if (node.error) reverts.push({ depth, type: node.type, to: node.to, error: node.error, output: node.output })
    for (const c of node.calls ?? []) walk(c, depth + 1)
  }
  walk(t.res, 0)
  console.log(`  вызовов в дереве: ${calls}`)
  console.log(`  максимальная глубина: ${maxDepth}`)
  console.log(`  газ использован: ${parseInt(t.res.gasUsed ?? '0x0', 16)}`)
  console.log('')
  if (reverts.length) {
    for (const r of reverts.slice(0, 6)) {
      console.log(`  реверт на глубине ${r.depth}: ${r.type} → ${r.to}`)
      console.log(`    error: ${r.error}`)
      if (r.output && r.output !== '0x') console.log(`    output: ${String(r.output).slice(0, 100)}`)
    }
  } else {
    console.log('  ревертов в дереве нет — значит вызов упёрся в газ')
    console.log(`  (использовано ${parseInt(t.res.gasUsed ?? '0x0', 16)} при лимите 8000000)`)
  }
} else {
  console.log('  трассировка недоступна:', t.err)
  console.log('  (публичные RPC часто отключают debug_traceCall)')
}

console.log('')
console.log('=== ПОДБОР ЛИМИТА: когда вызов ПРОХОДИТ ===')
console.log('  Если при каком-то лимите он проходит — это не бесконечный')
console.log('  цикл, а дорогой обход. Если не проходит ни при каком — цикл.')
const gas = await client.getBlock({ blockTag: 'latest' }).then((b) => b.gasLimit)
console.log(`  лимит газа блока: ${gas.toString()}`)

for (const limit of [4_000_000n, 6_000_000n, 10_000_000n, 15_000_000n, 20_000_000n]) {
  const t2 = await trace(limit)
  if (!t2.ok) {
    console.log(`  ${limit.toString().padStart(9)}: ${t2.err}`)
    continue
  }
  const used = parseInt(t2.res.gasUsed ?? '0x0', 16)
  const failed = t2.res.error
  console.log(
    `  ${limit.toString().padStart(9)}: использовано ${used.toString().padStart(9)}  ${failed ? 'реверт: ' + String(failed).slice(0, 40) : 'ПРОШЛО'}`
  )
}