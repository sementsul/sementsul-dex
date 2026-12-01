#!/usr/bin/env node
/**
 * ЕСТЬ ЛИ JIT-ЛИКВИДНОСТЬ В ПУЛЕ UNISWAP BTW/USDT?
 *
 * JIT (just-in-time liquidity) — это когда бот в ОДНОЙ транзакции:
 *   1. добавляет огромную ликвидность
 *   2. проводит через неё своп
 *   3. убирает ликвидность
 *
 * Комиссию за этот своп забирает почти целиком он, а постоянные LP
 * не получают ничего. Именно поэтому доход full-range может оказаться
 * намного ниже расчётного: реальный оборот проходит мимо нас.
 *
 * КАК ЛОВИМ
 *   События пула Uniswap V3:
 *     Mint(address sender, address indexed owner, int24 indexed tickLower,
 *          int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)
 *     Burn(address indexed owner, int24 indexed tickLower, int24 indexed tickUpper,
 *          uint128 amount, uint256 amount0, uint256 amount1)
 *   Признак JIT: Mint и Burn с ОДНИМ (owner, tickLower, tickUpper)
 *   в ОДНОМ блоке (особенно в одной транзакции).
 *
 *   Для сравнения считаем, какая доля свопов прошла в таких блоках.
 */
import { keccak256, toBytes } from 'viem'

const RPC = 'https://bsc-rpc.publicnode.com'
const POOL = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'
const WINDOW = 4000
const WINDOWS = 6

const TOPIC = {
  mint: keccak256(toBytes('Mint(address,address,int24,int24,uint128,uint256,uint256)')),
  burn: keccak256(toBytes('Burn(address,int24,int24,uint128,uint256,uint256)')),
  swap: keccak256(toBytes('Swap(address,address,int256,int256,uint160,uint128,int24)')),
}

async function rpc(method, params) {
  const r = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const j = await r.json()
  if (j.error) throw new Error(j.error.message)
  return j.result
}

const hex2big = (h) => BigInt('0x' + h)
const hex2signed = (h) => BigInt.asIntN(256, BigInt('0x' + h))

const head = Number(await rpc('eth_blockNumber', []))
console.log('=== АНАЛИЗ JIT В ПУЛЕ UNISWAP BTW/USDT ===')
console.log('')
console.log('  пул        ' + POOL)
console.log('  блоков     ' + (WINDOW * WINDOWS) + ' (последние ~' + ((WINDOW * WINDOWS * 0.45) / 3600).toFixed(1) + ' ч)')
console.log('  Mint topic ' + TOPIC.mint)
console.log('  Burn topic ' + TOPIC.burn)
console.log('  Swap topic ' + TOPIC.swap)
console.log('')

let allMint = []
let allBurn = []
let allSwap = []

for (let i = 0; i < WINDOWS; i++) {
  const to = head - i * WINDOW
  const from = to - WINDOW + 1
  for (const [name, topic, store] of [
    ['Mint', TOPIC.mint, allMint],
    ['Burn', TOPIC.burn, allBurn],
    ['Swap', TOPIC.swap, allSwap],
  ]) {
    try {
      const logs = await rpc('eth_getLogs', [{ address: POOL, topics: [topic], fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16) }])
      store.push(...logs)
    } catch (e) {
      console.log('  окно ' + i + ' ' + name + ': ошибка ' + e.message.slice(0, 60))
    }
  }
}

console.log('  собрано: Mint ' + allMint.length + ', Burn ' + allBurn.length + ', Swap ' + allSwap.length)
console.log('')

// ─── разбор позиций ──────────────────────────────────────────────────────
// topics: [sig, owner, tickLower, tickUpper]
function parsePos(l) {
  const owner = '0x' + l.topics[1].slice(26)
  const tl = Number(BigInt.asIntN(24, BigInt(l.topics[2])))
  const tu = Number(BigInt.asIntN(24, BigInt(l.topics[3])))
  // amount в data[0]
  const amount = hex2big(l.data.slice(2, 66))
  return { owner, tl, tu, amount, block: Number(l.blockNumber), tx: l.transactionHash, key: owner + ':' + tl + ':' + tu }
}

const mints = allMint.map(parsePos)
const burns = allBurn.map(parsePos)
const swaps = allSwap.map((l) => ({
  block: Number(l.blockNumber),
  tx: l.transactionHash,
  a0: hex2signed(l.data.slice(2, 66)),
  a1: hex2signed(l.data.slice(66, 130)),
}))

// ─── поиск JIT: Mint и Burn одной позиции в одном блоке ──────────────────
const byBlockPos = new Map()
for (const m of mints) {
  if (!byBlockPos.has(m.block)) byBlockPos.set(m.block, { mint: [], burn: [] })
  byBlockPos.get(m.block).mint.push(m)
}
for (const b of burns) {
  if (!byBlockPos.has(b.block)) byBlockPos.set(b.block, { mint: [], burn: [] })
  byBlockPos.get(b.block).burn.push(b)
}

const jitBlocks = new Map() // block -> список позиций
let jitSameTx = 0
let jitPairs = 0
for (const [block, { mint, burn }] of byBlockPos) {
  const burnKeys = new Set(burn.map((b) => b.key))
  const hits = mint.filter((m) => burnKeys.has(m.key))
  if (hits.length) {
    jitBlocks.set(block, hits)
    jitPairs += hits.length
    // одна ли транзакция
    const burnByKey = new Map(burn.map((b) => [b.key, b]))
    for (const h of hits) {
      if (burnByKey.get(h.key).tx === h.tx) jitSameTx++
    }
  }
}

console.log('=== РЕЗУЛЬТАТ ==="===')
console.log('')
console.log('  позиций открыто (Mint)   ' + mints.length)
console.log('  позиций закрыто (Burn)   ' + burns.length)
console.log('  свопов                   ' + swaps.length)
console.log('')
console.log('  Mint+Burn одной позиции в одном блоке: ' + jitPairs + ' (блоков: ' + jitBlocks.size + ')')
console.log('  из них в ОДНОЙ транзакции (атомарный JIT): ' + jitSameTx)
console.log('')

// ─── какая доля свопов попала в JIT-блоки ────────────────────────────────
const swapsInJit = swaps.filter((s) => jitBlocks.has(s.block))
const volAll = swaps.reduce((a, s) => a + Math.abs(Number(s.a0) / 1e18) * 2.19, 0)
const volJit = swapsInJit.reduce((a, s) => a + Math.abs(Number(s.a0) / 1e18) * 2.19, 0)
console.log('=== ДОЛЯ ОБОРОТА ЧЕРЕЗ JIT-БЛОКИ ===')
console.log('')
console.log('  всего свопов       ' + swaps.length)
console.log('  в JIT-блоках       ' + swapsInJit.length + '  (' + ((swapsInJit.length / swaps.length) * 100).toFixed(1) + '%)')
console.log('  оборот всего       ~$' + volAll.toFixed(0))
console.log('  оборот в JIT       ~$' + volJit.toFixed(0) + '  (' + ((volJit / volAll) * 100).toFixed(1) + '%)')
console.log('')

if (jitBlocks.size) {
  console.log('=== ПРИМЕРЫ JIT-БЛОКОВ ===')
  console.log('')
  let n = 0
  for (const [block, hits] of [...jitBlocks].sort((a, b) => a[0] - b[0]).slice(0, 8)) {
    const sw = swaps.filter((s) => s.block === block)
    console.log('  блок ' + block + '  позиций ' + hits.length + '  свопов ' + sw.length)
    for (const h of hits.slice(0, 2)) {
      console.log('    owner ' + h.owner.slice(0, 10) + '  тики ' + h.tl + '..' + h.tu + '  L=' + h.amount.toString().slice(0, 18) + '...')
    }
  }
  console.log('')
} else {
  console.log('=== JIT НЕ НАЙДЕН ===')
  console.log('')
  console.log('  Ни одного случая Mint+Burn одной позиции в одном блоке.')
  console.log('  Это значит: ликвидность не добавляют и не убирают вокруг свопов.')
  console.log('  Доход full-range LP не размывается JIT-ботами в этом пуле.')
  console.log('')
}