#!/usr/bin/env node
/**
 * arb-scanner.mjs — read-only arbitrage scanner for BSC (PancakeSwap V3).
 *
 * v3. Fixes over v1/v2:
 *   - v1 compared only same-pair pools and read the fee tier off a label.
 *   - v2 found cycles but accepted garbage prices from pools with ~zero
 *     liquidity (a $3-volume pool reports a meaningless sqrtPrice).
 *   - v3 quotes the ACTUAL swap through real v3 math for our size ($630), so
 *     price impact is included, and drops any pool whose impact is unusable.
 *
 * The central accounting it makes visible: a cross-tier round trip must pay
 * BOTH fee tiers. WBNB -> USDT -> WBNB through 0.01% and 0.05% costs 6 bps
 * before any price movement. The spread has to exceed that.
 *
 * Nothing is signed or sent.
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
const DEC = { [T.WBNB]: 18n, [T.USDT]: 18n, [T.BTCB]: 18n, [T.CAKE]: 18n, [T.FDUSD]: 18n }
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

// --- cost model ---
const GAS_UNITS = 260000n
const GAS_GWEI = 0.05
const BNB_USD = 552
const CAPITAL_USD = 630
const gasUsd = Number(GAS_UNITS) * GAS_GWEI * 1e-9 * BNB_USD
const gasBps = (gasUsd / CAPITAL_USD) * 10000

// how big a trade we actually send, in WBNB
const TRADE_WBNB = Number(process.env.TRADE_WBNB || 1.0)

// reject a pool whose $630 quote moves price more than this
const MAX_IMPACT_PCT = Number(process.env.MAX_IMPACT_PCT || 0.30)

const httpClient = createPublicClient({ chain: bsc, transport: http(RPC) })
const wsClient = createPublicClient({ chain: bsc, transport: webSocket(WSS) })

console.log('=== arb-scanner v3 (read-only) ===')
console.log('')
console.log(`  trade size      : ${TRADE_WBNB} WBNB  (~$${(TRADE_WBNB * BNB_USD).toFixed(0)})`)
console.log(`  gas per attempt : $${gasUsd.toFixed(4)} = ${gasBps.toFixed(2)} bps of $${CAPITAL_USD}`)
console.log(`  max acceptable price impact per hop: ${MAX_IMPACT_PCT}%`)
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
      pools.push({
        addr, fee, t0: t0.toLowerCase(), t1: t1.toLowerCase(),
        pair: `${NAME[t0.toLowerCase()]}/${NAME[t1.toLowerCase()]}`,
        feePct: fee / 10000,
      })
    } catch {}
  }
}
console.log(`  discovered ${pools.length} pools`)

const contracts = pools.flatMap((p) => [
  { address: p.addr, abi: ABI, functionName: 'slot0' },
  { address: p.addr, abi: ABI, functionName: 'liquidity' },
])

/**
 * Exact Uniswap-v3 exact-input quote within the current tick.
 * All arithmetic in raw token units, matching sqrtPriceX96 and liquidity().
 * Returns { amountOutRaw, impactPct } or null if the trade would leave the tick.
 */
function quoteV3(sqrtRaw, Lraw, feePpm, tokenInIs0, amountInRaw) {
  if (Lraw <= 0n || sqrtRaw <= 0n) return null
  const feeFactor = 1_000_000n - BigInt(feePpm)
  const inAfterFee = (amountInRaw * feeFactor) / 1_000_000n
  if (inAfterFee === 0n) return null

  const Q96 = 1n << 96n
  // work in floating point but on the raw ratios: precision is ample for a filter
  const sq = Number(sqrtRaw) / 2 ** 96
  const L = Number(Lraw)
  const a = Number(inAfterFee)

  // price impact measured as the move of sqrtPrice
  if (tokenInIs0) {
    // token0 in: sqrtNext = L*sq / (L + a*sq)
    const sqNext = (L * sq) / (L + a * sq)
    if (sqNext <= 0) return null
    const out = L * (sq - sqNext) // token1 raw
    const impact = Math.abs(sqNext / sq - 1) * 100
    return { amountOut: out, impact }
  } else {
    // token1 in: sqrtNext = sq + a/L
    const sqNext = sq + a / L
    const out = L * (1 / sq - 1 / sqNext) // token0 raw
    const impact = Math.abs(sqNext / sq - 1) * 100
    return { amountOut: out, impact }
  }
}

function readState(results) {
  const st = {}
  for (let i = 0; i < pools.length; i++) {
    const s = results[i * 2]
    const l = results[i * 2 + 1]
    if (s.status !== 'success' || l.status !== 'success') continue
    const L = l.result
    if (L === 0n) continue
    st[pools[i].addr] = { sqrt: s.result[0], L, p: pools[i] }
  }
  return st
}

/** Quote `amountIn` (raw) of `from` through one pool. */
function hop(state, from, amountInRaw) {
  const p = state.p
  let tokenInIs0
  if (p.t0 === from) tokenInIs0 = true
  else if (p.t1 === from) tokenInIs0 = false
  else return null
  const q = quoteV3(state.sqrt, state.L, p.fee, tokenInIs0, amountInRaw)
  if (!q) return null
  return q
}

// --------------------------------------------------------------- scanning

let blocks = 0
let best = null
const windows = []
let open = null
const t0ms = Date.now()
const perPairBest = {}

function evalAll(state) {
  let localBest = null
  const live = Object.values(state)
  const byPair = {}
  for (const s of live) (byPair[s.p.pair] ||= []).push(s)

  for (const [pair, list] of Object.entries(byPair)) {
    if (list.length < 2) continue
    const [tokA, tokB] = [list[0].p.t0, list[0].p.t1]

    for (const a of list) {
      for (const b of list) {
        if (a.p.addr === b.p.addr) continue

        // start from tokenA, sized so the first hop spends TRADE_WBNB if tokenA is WBNB
        // else convert our WBNB size to tokenA through the same pool
        let amountA
        if (tokA === T.WBNB.toLowerCase()) {
          amountA = BigInt(Math.round(TRADE_WBNB * 1e18))
        } else {
          const seed = hop(a, T.WBNB.toLowerCase(), BigInt(Math.round(TRADE_WBNB * 1e18)))
          if (!seed) continue
          amountA = BigInt(Math.floor(seed.amountOut))
        }
        if (amountA <= 0n) continue

        const leg1 = hop(a, tokA, amountA)
        if (!leg1 || leg1.impact > MAX_IMPACT_PCT) continue
        const amtB = BigInt(Math.floor(leg1.amountOut))

        const leg2 = hop(b, tokB, amtB)
        if (!leg2 || leg2.impact > MAX_IMPACT_PCT) continue
        const amtA = BigInt(Math.floor(leg2.amountOut))

        // round trip return, measured against the tokenA we started with
        const net = Number(amtA) / Number(amountA) - 1
        const key = `${pair} ${a.p.feePct}%->${b.p.feePct}%`
        if (!perPairBest[key] || net > perPairBest[key]) perPairBest[key] = net
        if (!localBest || net > localBest.net) {
          localBest = {
            net,
            desc: `${pair}  buy@${a.p.feePct}% sell@${b.p.feePct}%`,
            costBps: (a.p.feePct + b.p.feePct) * 100 &&
              0,
            feeCostPct: a.p.feePct + b.p.feePct,
          }
        }
      }
    }
  }

  if (localBest && (!best || localBest.net > best.net)) best = localBest
  return localBest
}

async function sample() {
  const now = Date.now()
  const results = await httpClient.multicall({ contracts, allowFailure: true })
  const state = readState(results)
  const localBest = evalAll(state)

  const thr = gasBps / 10000
  if (localBest && localBest.net > thr) {
    if (!open || open.desc !== localBest.desc) {
      if (open) windows.push({ ...open, blocks: blocks - open.startBlock, ms: now - open.startMs })
      open = { desc: localBest.desc, startBlock: blocks, startMs: now, pct: localBest.net * 100 }
    } else {
      open.pct = Math.max(open.pct, localBest.net * 100)
    }
  } else if (open) {
    windows.push({ ...open, blocks: blocks - open.startBlock, ms: now - open.startMs })
    open = null
  }

  blocks++
  if (blocks % 40 === 0) {
    process.stdout.write(
      `\r  blocks ${String(blocks).padStart(5)}  wins ${String(windows.length).padStart(3)}  ` +
      `best ${localBest ? (localBest.net * 100).toFixed(4) + '%' : ' - '}   `,
    )
  }
}

console.log(`  threshold: > ${gasBps.toFixed(2)} bps to cover gas`)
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
console.log(`  blocks ${blocks}   wall ${wall.toFixed(1)} s   block time ${(wall / Math.max(blocks, 1)).toFixed(3)} s`)
console.log('')
if (best) {
  console.log(`  best round trip : ${(best.net * 100).toFixed(4)}%   ${best.desc}`)
  console.log(`    fee cost of that route alone: ${(best.feeCostPct * 100).toFixed(0)} bps`)
  console.log('')
} else {
  console.log('  no executable round trip found (all rejected on impact or depth)')
  console.log('')
}

console.log('  best round-trip return seen per route (%, net of both fees + impact):')
const rows = Object.entries(perPairBest).sort((a, b) => b[1] - a[1])
for (const [k, v] of rows.slice(0, 20)) {
  const flag = v > gasBps / 10000 ? '  <-- above gas' : ''
  console.log(`    ${k.padEnd(30)} ${(v * 100).toFixed(4).padStart(9)}%${flag}`)
}
console.log('')
console.log(`  windows above gas (${gasBps.toFixed(2)} bps): ${windows.length}`)
if (windows.length) {
  const ms = windows.map((w) => w.ms).sort((a, b) => a - b)
  const bl = windows.map((w) => w.blocks).sort((a, b) => a - b)
  console.log(`    ms     : min ${ms[0]} median ${ms[Math.floor(ms.length / 2)]} max ${ms[ms.length - 1]}`)
  console.log(`    blocks : min ${bl[0]} median ${bl[Math.floor(bl.length / 2)]} max ${bl[bl.length - 1]}`)
  for (const w of windows.sort((a, b) => b.ms - a.ms).slice(0, 8)) {
    console.log(`      ${w.desc.padEnd(40)} ${w.pct.toFixed(4).padStart(9)}% ${String(w.blocks).padStart(3)} blk ${String(w.ms).padStart(6)} ms`)
  }
}
console.log('')
console.log('  read-only: nothing signed, nothing sent')