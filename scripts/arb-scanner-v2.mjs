#!/usr/bin/env node
/**
 * arb-scanner.mjs — read-only arbitrage scanner for BSC (PancakeSwap V3).
 *
 * v2. What v1 got wrong: it only compared pools that shared the same pair,
 * and it derived the fee tier from a display label. v2 discovers pools from
 * the factory, builds a token graph, and evaluates real cycles.
 *
 * Three cycle families are evaluated every block:
 *   1. SAME-PAIR, CROSS-TIER  (e.g. WBNB/USDT 0.01% <-> 0.05% <-> 0.25%)
 *      This is the dominant real arb on BSC and the one our capital can reach.
 *   2. TRIANGLES within one fee tier (WBNB -> USDT -> CAKE -> WBNB)
 *   3. CROSS-TIER TRIANGLES (best pool per leg)
 *
 * Nothing is signed or sent. Read-only.
 */

import { createPublicClient, webSocket, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const WSS = process.env.BSC_WSS || 'wss://bsc-rpc.publicnode.com'
const RPC = process.env.BSC_RPC || 'https://bsc-rpc.publicnode.com'
const DURATION_S = Number(process.env.DURATION_S || 900)

const T = {
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  USDT: '0x55d398326f99059fF775485246999027B3197955',
  BTCB: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c',
  CAKE: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82',
  FDUSD: '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409',
}
const DEC = { [T.WBNB]: 18, [T.USDT]: 18, [T.BTCB]: 18, [T.CAKE]: 18, [T.FDUSD]: 18 }
const NAME = Object.fromEntries(Object.entries(T).map(([k, v]) => [v.toLowerCase(), k]))

const FACTORY = '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865'
const FEES = [100, 500, 2500, 10000]
const PAIRS = [
  [T.WBNB, T.USDT],
  [T.BTCB, T.WBNB],
  [T.CAKE, T.WBNB],
  [T.CAKE, T.USDT],
  [T.FDUSD, T.WBNB],
]

const ABI = parseAbi([
  'function getPool(address,address,uint24) view returns (address)',
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 a, uint16 b, uint16 c, uint8 d, bool e)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])

const GAS_UNITS = 260000n
const GAS_PRICE_GWEI = 0.05
const BNB_USD = 552
const CAPITAL = 630

const gasUsd = Number(GAS_UNITS) * GAS_PRICE_GWEI * 1e-9 * BNB_USD
const gasBps = (gasUsd / CAPITAL) * 10000

const httpClient = createPublicClient({ chain: bsc, transport: http(RPC) })
const wsClient = createPublicClient({ chain: bsc, transport: webSocket(WSS) })

console.log('=== arb-scanner v2 (read-only) ===')
console.log('')
console.log(`  capital assumed : $${CAPITAL}`)
console.log(`  gas per arb     : $${gasUsd.toFixed(4)}  =  ${gasBps.toFixed(2)} bps of capital`)
console.log('')

// ------------------------------------------------------------- discovery

const pools = []
for (const [a, b] of PAIRS) {
  for (const fee of FEES) {
    try {
      const addr = await httpClient.readContract({
        address: FACTORY, abi: ABI, functionName: 'getPool', args: [a, b, fee],
      })
      if (!addr || /^0x0+$/.test(addr)) continue
      const [t0, t1] = await Promise.all([
        httpClient.readContract({ address: addr, abi: ABI, functionName: 'token0' }),
        httpClient.readContract({ address: addr, abi: ABI, functionName: 'token1' }),
      ])
      pools.push({ addr, fee, t0, t1, pair: `${NAME[t0.toLowerCase()]}/${NAME[t1.toLowerCase()]}`, feePct: fee / 10000 })
    } catch {}
  }
}
console.log(`  discovered ${pools.length} live pools`)
const byPair = {}
for (const p of pools) (byPair[p.pair] ||= []).push(p)
for (const [k, v] of Object.entries(byPair)) {
  console.log(`    ${k.padEnd(12)} ${v.map((p) => p.feePct + '%').join('  ')}`)
}
console.log('')

const active = pools.slice()
const contracts = active.flatMap((p) => [
  { address: p.addr, abi: ABI, functionName: 'slot0' },
  { address: p.addr, abi: ABI, functionName: 'liquidity' },
])

function pricesFromResults(results) {
  const out = {}
  for (let i = 0; i < active.length; i++) {
    const s = results[i * 2]
    const l = results[i * 2 + 1]
    if (s.status !== 'success') continue
    const p = active[i]
    const raw = (Number(s.result[0]) / 2 ** 96) ** 2
    const adj = 10 ** DEC[p.t0] / 10 ** DEC[p.t1]
    let r = raw * adj // t1 per t0
    if (!isFinite(r) || r <= 0) continue
    out[p.addr] = {
      t0perT1: 1 / r,
      t1perT0: r,
      liq: l.status === 'success' ? Number(l.result) : 0,
      p,
    }
  }
  return out
}

// realized output of swapping `amt` of `from` into the pool, in `to` units,
// ignoring price impact (fees applied, which is what matters for the spread)
function rate(poolState, from, to) {
  const p = poolState.p
  if (p.t0.toLowerCase() === from.toLowerCase() && p.t1.toLowerCase() === to.toLowerCase()) {
    return poolState.t1perT0 * (1 - p.fee)
  }
  if (p.t1.toLowerCase() === from.toLowerCase() && p.t0.toLowerCase() === to.toLowerCase()) {
    return poolState.t0perT1 * (1 - p.fee)
  }
  return null
}

// --------------------------------------------------------------- scanning

let blocks = 0
let best2 = null
let best3 = null
const windows = []
let open = null
const t0ms = Date.now()

function evalBlock(prices) {
  // --- family 1: same pair, cross tier
  let localBest2 = null
  for (const [pair, list] of Object.entries(byPair)) {
    const live = list.filter((p) => prices[p.addr])
    if (live.length < 2) continue
    const [A, B] = live[0].t0
      ? [live[0].t0, live[0].t1]
      : [null, null]
    for (const a of live) {
      for (const b of live) {
        if (a.addr === b.addr) continue
        // buy token B-side in pool a, sell in pool b
        const rIn = rate(prices[a.addr], A, B)
        const rOut = rate(prices[b.addr], B, A)
        if (rIn === null || rOut === null) continue
        const net = rIn * rOut - 1
        if (!localBest2 || net > localBest2.net) {
          localBest2 = { net, desc: `${pair} buy@${a.feePct}% sell@${b.feePct}%`, pair, a: a.feePct, b: b.feePct }
        }
      }
    }
  }

  // --- family 2: triangles through the graph
  let localBest3 = null
  const pairs = Object.values(byPair)
  const edgesByPair = {}
  for (const [pair, list] of Object.entries(byPair)) edgesByPair[pair] = list

  const triples = [
    [T.WBNB, T.USDT, T.CAKE],
    [T.WBNB, T.USDT, T.FDUSD],
    [T.WBNB, T.BTCB, T.USDT],
  ]
  for (const [X, Y, Z] of triples) {
    const legPool = (a, b) => {
      const key = [NAME[a.toLowerCase()], NAME[b.toLowerCase()]].sort().join('/')
      return byPair[key] || []
    }
    for (const p1 of legPool(X, Y)) {
      for (const p2 of legPool(Y, Z)) {
        for (const p3 of legPool(Z, X)) {
          if (!prices[p1.addr] || !prices[p2.addr] || !prices[p3.addr]) continue
          const r1 = rate(prices[p1.addr], X, Y)
          const r2 = rate(prices[p2.addr], Y, Z)
          const r3 = rate(prices[p3.addr], Z, X)
          if (r1 === null || r2 === null || r3 === null) continue
          const net = r1 * r2 * r3 - 1
          if (!localBest3 || net > localBest3.net) {
            localBest3 = {
              net,
              desc: `${NAME[X.toLowerCase()]}->${NAME[Y.toLowerCase()]}(${p1.feePct}%)->${NAME[Z.toLowerCase()]}(${p2.feePct}%)->${NAME[X.toLowerCase()]}(${p3.feePct}%)`,
            }
          }
        }
      }
    }
  }

  if (localBest2 && (!best2 || localBest2.net > best2.net)) best2 = localBest2
  if (localBest3 && (!best3 || localBest3.net > best3.net)) best3 = localBest3
  return { localBest2, localBest3 }
}

async function sample() {
  const now = Date.now()
  const results = await httpClient.multicall({ contracts, allowFailure: true })
  const prices = pricesFromResults(results)
  const { localBest2, localBest3 } = evalBlock(prices)

  const bestNet = Math.max(localBest2?.net ?? -1, localBest3?.net ?? -1)
  const thr = gasBps / 10000

  if (bestNet > thr) {
    const which = localBest3 && localBest3.net > (localBest2?.net ?? -1) ? localBest3 : localBest2
    if (!open || open.desc !== which.desc) {
      if (open) windows.push({ ...open, blocks: blocks - open.startBlock, ms: now - open.startMs })
      open = { desc: which.desc, startBlock: blocks, startMs: now, pct: bestNet * 100 }
    } else {
      open.pct = Math.max(open.pct, bestNet * 100)
    }
  } else if (open) {
    windows.push({ ...open, blocks: blocks - open.startBlock, ms: now - open.startMs })
    open = null
  }

  blocks++
  if (blocks % 40 === 0) {
    process.stdout.write(
      `\r  blocks ${String(blocks).padStart(5)}  wins ${String(windows.length).padStart(3)}  ` +
      `2leg ${localBest2 ? (localBest2.net * 100).toFixed(3) : '  -  '}%  ` +
      `tri ${localBest3 ? (localBest3.net * 100).toFixed(3) : '  -  '}%   `,
    )
  }
}

console.log(`  threshold to beat gas: ${gasBps.toFixed(2)} bps`)
console.log('')
console.log('  subscribing to newHeads...')
console.log('')

const stopAt = Date.now() + DURATION_S * 1000
const unsub = await wsClient.transport.subscribe({
  params: ['newHeads'],
  onData: async () => {
    if (Date.now() > stopAt) return
    try { await sample() } catch {}
  },
  onError: (e) => console.log('\n  ws error:', e.message),
})

await new Promise((r) => setTimeout(r, DURATION_S * 1000))
try { await unsub() } catch {}
if (open) windows.push({ ...open, blocks: blocks - open.startBlock, ms: Date.now() - open.startMs })

const wall = (Date.now() - t0ms) / 1000
console.log('')
console.log('')
console.log('=== results ===')
console.log('')
console.log(`  blocks observed     : ${blocks}`)
console.log(`  wall time           : ${wall.toFixed(1)} s`)
console.log(`  measured block time : ${(wall / blocks).toFixed(3)} s`)
console.log('')
console.log(`  best 2-leg spread   : ${best2 ? (best2.net * 100).toFixed(4) + '%  ' + best2.desc : 'none'}`)
console.log(`  best triangle       : ${best3 ? (best3.net * 100).toFixed(4) + '%  ' + best3.desc : 'none'}`)
console.log('')
console.log(`  windows above gas threshold (${gasBps.toFixed(2)} bps): ${windows.length}`)
if (windows.length) {
  const ms = windows.map((w) => w.ms).sort((a, b) => a - b)
  const bl = windows.map((w) => w.blocks).sort((a, b) => a - b)
  console.log(`    lifetime ms    : min ${ms[0]}  median ${ms[Math.floor(ms.length / 2)]}  max ${ms[ms.length - 1]}`)
  console.log(`    lifetime blocks: min ${bl[0]}  median ${bl[Math.floor(bl.length / 2)]}  max ${bl[bl.length - 1]}`)
  console.log('')
  console.log('    longest windows:')
  for (const w of windows.sort((a, b) => b.ms - a.ms).slice(0, 10)) {
    console.log(`      ${w.desc.padEnd(56)} ${w.pct.toFixed(4).padStart(9)}%  ${String(w.blocks).padStart(3)} blk  ${String(w.ms).padStart(6)} ms`)
  }
} else {
  console.log('    none — no cycle exceeded the gas cost during the window')
}
console.log('')
console.log('  read-only: nothing signed, nothing sent')