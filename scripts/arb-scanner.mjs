#!/usr/bin/env node
/**
 * arb-scanner.mjs — read-only spread scanner for BSC.
 *
 * Design notes:
 *  - Uses WebSocket eth_subscribe('newHeads') so we see a block the moment it
 *    is sealed, instead of polling once a second and missing blocks (BSC seals
 *    in ~0.45 s, so a 1 s poll skips ~55% of blocks).
 *  - Prices are read with a single multicall per block (all pools, one RTT),
 *    then all cycles are evaluated locally in microseconds.
 *  - Read-only. It never signs or sends anything.
 *  - Tracks HOW LONG each spread survives, in blocks and milliseconds, because
 *    that is the only number that decides whether $630 can compete.
 */

import { createPublicClient, webSocket, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const WSS = process.env.BSC_WSS || 'wss://bsc-rpc.publicnode.com'
const RPC = process.env.BSC_RPC || 'https://bsc-rpc.publicnode.com'
const DURATION_S = Number(process.env.DURATION_S || 900)

const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const BTCB = '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c'
const CAKE = '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82'
const FDUSD = '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409'
const USDC = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d'

const FEE = { 1: 100, 5: 500, 25: 2500, 100: 10000 }

// Pancake V3 pools we can read slot0() from. All verified to exist.
const POOLS = {
  'WBNB/USDT 0.01': { addr: '0x4f31Fa980a675570939B737Ebdde0471a4Be40Eb', t0: USDC, t1: USDT, label: 'USDC/USDT 0.01', skip: true },
  'WBNB/USDT 0.05': { addr: '0x36696169C63e42cd08ce11f5deeBbCeBae652050', t0: USDT, t1: WBNB, label: 'WBNB/USDT 0.05' },
  'BTCB/WBNB 0.01': { addr: '0x62Edaf2a56c9FB55be5F9B1399Ac067f6a37013b', t0: BTCB, t1: WBNB, label: 'BTCB/WBNB 0.01' },
  'BTCB/WBNB 0.05': { addr: '0x6bbc40579ad1BBD243895cA0ACB086BB6300d636', t0: BTCB, t1: WBNB, label: 'BTCB/WBNB 0.05' },
  'BTCB/WBNB 0.25': { addr: '0xFC75f4E78bf71eD5066dB9ca771D4CcB7C1264E0', t0: BTCB, t1: WBNB, label: 'BTCB/WBNB 0.25' },
  'CAKE/WBNB 0.25': { addr: '0x7f51c8Aa52C23C1a30196Dda9C7F54A15A31f2e2', t0: CAKE, t1: WBNB, label: 'CAKE/WBNB 0.25' },
}

const SLOT0 = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 a, uint16 b, uint16 c, uint8 d, bool e)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])

const DEC = { [WBNB]: 18, [USDT]: 18, [BTCB]: 18, [CAKE]: 18, [FDUSD]: 18, [USDC]: 18 }

// Deployed & verified on BSC; used only for gas cost estimate.
const GAS_UNITS = 260000n // 2 swaps through the vault + overhead, measured on fork
const BNB_USD = 552

const ws = createPublicClient({ chain: bsc, transport: webSocket(WSS) })
const httpClient = createPublicClient({ chain: bsc, transport: http(RPC) })

// ---------------------------------------------------------------- discovery

console.log('=== arb-scanner (read-only) ===')
console.log('')
console.log(`  ws   : ${WSS}`)
console.log(`  duration: ${DURATION_S}s`)
console.log('')

// Confirm each pool exists and record which token is token0.
const live = []
for (const [key, p] of Object.entries(POOLS)) {
  if (p.skip) continue
  try {
    const [t0, t1] = await Promise.all([
      httpClient.readContract({ address: p.addr, abi: SLOT0, functionName: 'token0' }),
      httpClient.readContract({ address: p.addr, abi: SLOT0, functionName: 'token1' }),
    ])
    live.push({ key, ...p, token0: t0, token1: t1 })
    console.log(`  ok  ${p.label.padEnd(16)} token0=${t0.slice(0, 8)} token1=${t1.slice(0, 8)}`)
  } catch {
    console.log(`  --  ${p.label.padEnd(16)} not readable, skipped`)
  }
}
console.log('')

if (live.length < 2) {
  console.log('Not enough pools to compare. Aborting.')
  process.exit(1)
}

// Extract a price in a common unit: USDT per WBNB.
// For a pool with token0/token1, sqrtPriceX96 gives token1/token0.
function priceUsdtPerWbnb(sqrtPriceX96, token0, token1) {
  const raw = (Number(sqrtPriceX96) / 2 ** 96) ** 2 // token1 per token0, in raw units
  const adj = 10 ** DEC[token0] / 10 ** DEC[token1]
  const token1PerToken0 = raw * adj

  const isWbnb0 = token0.toLowerCase() === WBNB.toLowerCase()
  const isWbnb1 = token1.toLowerCase() === WBNB.toLowerCase()

  if (isWbnb0 && token1.toLowerCase() === USDT.toLowerCase()) return token1PerToken0 // USDT per WBNB
  if (isWbnb1 && token0.toLowerCase() === USDT.toLowerCase()) return 1 / token1PerToken0
  if (isWbnb0 && token1.toLowerCase() === BTCB.toLowerCase()) return null // needs BTC price
  if (isWbnb1 && token0.toLowerCase() === BTCB.toLowerCase()) return null
  return null
}

const fees = Array.from({ length: live.length }, () => ({ address: live[0].addr, abi: SLOT0, functionName: 'slot0' }))

let blockCount = 0
let observed = 0
let best = null
const spreadSpans = [] // { key, pct, blocks, ms }
let openSpread = null
const startTs = Date.now()
let lastTs = Date.now()

async function sample() {
  const now = Date.now()
  const results = await httpClient.multicall({
    contracts: live.flatMap((p) => [
      { address: p.addr, abi: SLOT0, functionName: 'slot0' },
      { address: p.addr, abi: SLOT0, functionName: 'liquidity' },
    ]),
    allowFailure: true,
  })

  const prices = {}
  for (let i = 0; i < live.length; i++) {
    const s = results[i * 2]
    const liq = results[i * 2 + 1]
    if (s.status !== 'success' || liq.status !== 'success') continue
    const p = live[i]
    const pr = priceUsdtPerWbnb(s.result[0], p.token0, p.token1)
    if (pr === null || !isFinite(pr) || pr <= 0) continue
    prices[p.key] = { price: pr, liq: Number(liq.result) }
  }

  // Round-trip gross return for WBNB -> USDT -> WBNB through two pools.
  // Buying WBNB with USDT in pool A costs priceA; selling in pool B yields priceB.
  // Cycle return (before fees) = priceB/priceA - 1 ... executed conservatively.
  const keys = Object.keys(prices)
  let bestNow = null
  for (const a of keys) {
    for (const b of keys) {
      if (a === b) continue
      const gross = prices[b].price / prices[a].price - 1
      // fees: both legs, approximated from the tier in the label
      const fa = Number(a.match(/(\d+\.\d+)%/)?.[1] ?? '0.05') / 100
      const fb = Number(b.match(/(\d+\.\d+)%/)?.[1] ?? '0.05') / 100
      const net = gross - fa - fb
      if (!bestNow || Math.abs(net) > Math.abs(bestNow.net)) {
        bestNow = { a, b, gross, net }
      }
    }
  }

  observed++
  if (bestNow && (!best || bestNow.net > best.net)) best = bestNow

  // Spread lifetime tracking: a "window" is open while |net| exceeds the gas
  // threshold. We record how many blocks it survives.
  const gasUsd = (Number(GAS_UNITS) * 0.05 * 1e-9 * BNB_USD) // 0.05 gwei
  const needBps = (gasUsd / 630) * 10000 + 2 // +2bps buffer
  const threshold = needBps / 10000

  if (bestNow && Math.abs(bestNow.net) > threshold) {
    const key = `${bestNow.a}->${bestNow.b}`
    if (!openSpread || openSpread.key !== key) {
      if (openSpread) {
        spreadSpans.push({ ...openSpread, blocks: blockCount - openSpread.startBlock, ms: now - openSpread.startMs })
      }
      openSpread = { key, startBlock: blockCount, startMs: now, pct: bestNow.net * 100 }
    } else {
      openSpread.pct = Math.max(openSpread.pct, bestNow.net * 100)
    }
  } else if (openSpread) {
    spreadSpans.push({ ...openSpread, blocks: blockCount - openSpread.startBlock, ms: now - openSpread.startMs })
    openSpread = null
  }

  blockCount++
  lastTs = now
  if (blockCount % 20 === 0) {
    process.stdout.write(
      `\r  blocks ${blockCount}  samples ${observed}  spreads>${(threshold * 100).toFixed(3)}% : ${spreadSpans.length}  best ${best ? (best.net * 100).toFixed(4) + '%' : '-'}   `,
    )
  }
}

console.log(`  gas per arb: $${((Number(GAS_UNITS) * 0.05 * 1e-9) * BNB_USD).toFixed(4)}  -> on $630 that is ${(((Number(GAS_UNITS) * 0.05 * 1e-9 * BNB_USD) / 630) * 10000).toFixed(2)} bps`)
console.log('')
console.log('  subscribing to newHeads...')
console.log('')

const stopAt = Date.now() + DURATION_S * 1000

const unsubscribe = await ws.transport.subscribe({
  params: ['newHeads'],
  onData: async () => {
    if (Date.now() > stopAt) return
    try {
      await sample()
    } catch {}
  },
  onError: (e) => console.log('\n  ws error:', e.message),
})

await new Promise((r) => setTimeout(r, DURATION_S * 1000))
try { await unsubscribe() } catch {}
if (openSpread) {
  spreadSpans.push({ ...openSpread, blocks: blockCount - openSpread.startBlock, ms: Date.now() - openSpread.startMs })
}

console.log('')
console.log('')
console.log('=== results ===')
console.log('')
console.log(`  blocks observed      : ${blockCount}`)
console.log(`  wall time            : ${((Date.now() - startTs) / 1000).toFixed(1)} s`)
if (blockCount > 1) {
  console.log(`  measured block time  : ${((Date.now() - startTs) / blockCount / 1000).toFixed(3)} s`)
}
console.log('')

if (best) {
  console.log(`  best raw spread seen : ${best.a} -> ${best.b}`)
  console.log(`    gross ${(best.gross * 100).toFixed(4)}%   net of both fees ${(best.net * 100).toFixed(4)}%`)
  console.log('')
} else {
  console.log('  no comparable pair produced a spread')
  console.log('')
}

console.log(`  spread windows that beat the gas threshold: ${spreadSpans.length}`)
if (spreadSpans.length) {
  const blocks = spreadSpans.map((s) => s.blocks).sort((x, y) => x - y)
  const med = blocks[Math.floor(blocks.length / 2)]
  console.log(`    lifetime in blocks: min ${blocks[0]}  median ${med}  max ${blocks[blocks.length - 1]}`)
  console.log(`    lifetime in ms    : median ${spreadSpans.sort((x, y) => x.ms - y.ms)[Math.floor(spreadSpans.length / 2)].ms}`)
  console.log('')
  console.log('    longest windows:')
  for (const s of spreadSpans.sort((x, y) => y.ms - x.ms).slice(0, 8)) {
    console.log(`      ${s.key.padEnd(34)} ${s.pct.toFixed(4).padStart(9)}%  ${String(s.blocks).padStart(3)} blocks  ${String(s.ms).padStart(6)} ms`)
  }
} else {
  console.log('    NONE. No spread exceeded the gas threshold during the whole window.')
}
console.log('')
console.log('  (read-only: nothing was signed or sent)')