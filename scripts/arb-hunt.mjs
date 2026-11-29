#!/usr/bin/env node
/**
 * arb-hunt.mjs — find the best REAL arbitrage routes on BSC for a given size.
 *
 * Scope, deliberately wider than the earlier scanner:
 *   DEXes : PancakeSwap V2, PancakeSwap V3 (4 tiers), Uniswap V3 on BSC,
 *           Biswap V2, ApeSwap V2
 *   Tokens: WBNB, USDT, USDC, FDUSD, BUSD, BTCB, ETH, CAKE, XRP, DOGE, ADA, LINK
 *
 * For every pool it reads real reserves / liquidity and quotes an executable
 * swap of the ACTUAL size we would send, including price impact. Then it
 * enumerates all 2-hop and 3-hop cycles and ranks them by net return.
 *
 * Read-only: nothing is signed or sent.
 */

import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const RPC = process.env.BSC_RPC || 'https://bsc-rpc.publicnode.com'
const TRADE_USD = Number(process.env.TRADE_USD || 630)
const MAX_IMPACT = Number(process.env.MAX_IMPACT || 0.5) // % per hop

const c = createPublicClient({ chain: bsc, transport: http(RPC) })

// ---------------------------------------------------------------- addresses

const TOK = {
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  USDT: '0x55d398326f99059fF775485246999027B3197955',
  USDC: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d',
  FDUSD: '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409',
  BUSD: '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56',
  BTCB: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c',
  ETH: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8',
  CAKE: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82',
  XRP: '0x1D2F0da169ceB9fC7B3144628dB156f3F6c60dBE',
  DOGE: '0xbA2aE424d960c26247Dd6c32edC70B295c744C43',
  ADA: '0x3EE2200Efb3400fAbB9AacF31297cBdD1d435D47',
  LINK: '0xF8A0BF9cF54Bb92F17374d9e9A321E6a111a51bD',
}
const NAME = Object.fromEntries(Object.entries(TOK).map(([k, v]) => [v.toLowerCase(), k]))
const DEC = Object.fromEntries(Object.keys(TOK).map((k) => [TOK[k].toLowerCase(), 18]))

const DEX = {
  'PancakeV2': { kind: 'v2', factory: '0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73', feeBps: 25, getPair: 'getPair' },
  'BiswapV2': { kind: 'v2', factory: '0x858E3312ed3A876947EA49d572A7C42DE08af7EE', feeBps: 10, getPair: 'getPair' },
  'ApeSwapV2': { kind: 'v2', factory: '0x0841BD0B734E4F5853f0dD8d7Ea041c241fb0Da6', feeBps: 20, getPair: 'getPair' },
  'PancakeV3': { kind: 'v3', factory: '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865', tiers: [100, 500, 2500, 10000], getPool: 'getPool' },
  'UniswapV3': { kind: 'v3', factory: '0xdB1d10011AD0Ff90774D0C6Bb92e5C5c8b4461F7', tiers: [100, 500, 2500, 10000], getPool: 'getPool' },
}

const V2F = parseAbi(['function getPair(address,address) view returns (address)'])
const V3F = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const PAIR = parseAbi([
  'function getReserves() view returns (uint112, uint112, uint32)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])
const POOL = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 a, uint16 b, uint16 c, uint8 d, bool e)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])

// ---------------------------------------------------------------- discovery

const symbols = Object.keys(TOK)
const pairList = []
for (let i = 0; i < symbols.length; i++) {
  for (let j = i + 1; j < symbols.length; j++) pairList.push([TOK[symbols[i]], TOK[symbols[j]]])
}

console.log('=== discovering pools ===')
console.log('')
console.log(`  ${symbols.length} tokens, ${pairList.length} pairs, ${Object.keys(DEX).length} DEXes`)

const found = [] // { dex, kind, addr, feeBps, token0, token1 }

for (const [dexName, d] of Object.entries(DEX)) {
  const calls = []
  const meta = []
  for (const [a, b] of pairList) {
    if (d.kind === 'v2') {
      calls.push({ address: d.factory, abi: V2F, functionName: 'getPair', args: [a, b] })
      meta.push({ a, b, fee: d.feeBps })
    } else {
      for (const fee of d.tiers) {
        calls.push({ address: d.factory, abi: V3F, functionName: 'getPool', args: [a, b, fee] })
        meta.push({ a, b, fee })
      }
    }
  }
  const res = await c.multicall({ contracts: calls, allowFailure: true })
  let n = 0
  for (let i = 0; i < res.length; i++) {
    if (res[i].status !== 'success') continue
    const addr = res[i].result
    if (!addr || /^0x0+$/.test(addr)) continue
    found.push({ dex: dexName, kind: d.kind, addr, feeBps: meta[i].fee, a: meta[i].a, b: meta[i].b })
    n++
  }
  console.log(`  ${dexName.padEnd(11)} ${String(n).padStart(3)} pools`)
}
console.log('')

// read token0/token1 for all, in one multicall
const metaCalls = found.flatMap((p) => [
  { address: p.addr, abi: p.kind === 'v2' ? PAIR : POOL, functionName: 'token0' },
  { address: p.addr, abi: p.kind === 'v2' ? PAIR : POOL, functionName: 'token1' },
])
const metaRes = await c.multicall({ contracts: metaCalls, allowFailure: true })

const pools = []
for (let i = 0; i < found.length; i++) {
  const t0 = metaRes[i * 2]
  const t1 = metaRes[i * 2 + 1]
  if (t0.status !== 'success' || t1.status !== 'success') continue
  const p = found[i]
  const a0 = t0.result.toLowerCase()
  const a1 = t1.result.toLowerCase()
  if (!NAME[a0] || !NAME[a1]) continue // keep only our token universe
  pools.push({ ...p, token0: a0, token1: a1 })
}

console.log(`  ${pools.length} pools with both sides in our token set`)
console.log('')

// ---------------------------------------------------------------- pricing

const Q96 = 2 ** 96

function v2Out(rIn, rOut, feeBps, amountIn) {
  if (rIn <= 0n || rOut <= 0n) return null
  const inAfter = (amountIn * BigInt(10000 - feeBps)) / 10000n
  if (inAfter <= 0n) return null
  return (inAfter * rOut) / (rIn + inAfter)
}

function v3Out(sqrtP, L, feePpm, tokenInIs0, amountIn) {
  if (L <= 0n || sqrtP <= 0n) return null
  const inAfter = (amountIn * BigInt(1_000_000 - feePpm)) / 1_000_000n
  if (inAfter <= 0n) return null
  const sq = Number(sqrtP) / Q96
  const l = Number(L)
  const a = Number(inAfter)
  if (tokenInIs0) {
    const sqNext = (l * sq) / (l + a * sq)
    if (sqNext <= 0) return null
    return { out: BigInt(Math.floor(l * (sq - sqNext))), impact: Math.abs(sqNext / sq - 1) * 100 }
  }
  const sqNext = sq + a / l
  return { out: BigInt(Math.floor(l * (1 / sq - 1 / sqNext))), impact: Math.abs(sqNext / sq - 1) * 100 }
}

// live state read
console.log('=== reading live state ===')
const stateCalls = []
for (const p of pools) {
  if (p.kind === 'v2') {
    stateCalls.push({ address: p.addr, abi: PAIR, functionName: 'getReserves' })
  } else {
    stateCalls.push({ address: p.addr, abi: POOL, functionName: 'slot0' })
    stateCalls.push({ address: p.addr, abi: POOL, functionName: 'liquidity' })
  }
}
const stRes = await c.multicall({ contracts: stateCalls, allowFailure: true })

const live = []
let k = 0
for (const p of pools) {
  if (p.kind === 'v2') {
    const r = stRes[k++]
    if (r.status !== 'success') continue
    const [r0, r1] = r.result
    if (r0 === 0n || r1 === 0n) continue
    live.push({ ...p, r0, r1 })
  } else {
    const s = stRes[k++]
    const l = stRes[k++]
    if (s.status !== 'success' || l.status !== 'success') continue
    if (l.result === 0n) continue
    live.push({ ...p, sqrt: s.result[0], L: l.result })
  }
}
console.log(`  ${live.length} pools with live liquidity`)
console.log('')

// build adjacency: token -> [{pool, out}]
const adj = {}
for (const p of live) {
  ;(adj[p.token0] ||= []).push({ p, to: p.token1 })
  ;(adj[p.token1] ||= []).push({ p, to: p.token0 })
}

function quote(p, from, amountIn) {
  const is0 = p.token0 === from
  if (p.kind === 'v2') {
    const rIn = is0 ? p.r0 : p.r1
    const rOut = is0 ? p.r1 : p.r0
    const out = v2Out(rIn, rOut, p.feeBps, amountIn)
    if (out === null) return null
    const mid = (Number(rOut) / Number(rIn))
    const eff = Number(out) / Number(amountIn)
    const impact = Math.abs((eff / mid) - 1) * 100
    return { out, impact, feeBps: p.feeBps }
  }
  const q = v3Out(p.sqrt, p.L, p.feeBps, is0, amountIn)
  if (!q) return null
  return { out: q.out, impact: q.impact, feeBps: p.feeBps / 100 }
}

// USD value helper: price everything through the deepest WBNB or USDT pool
function usdPrice() {
  // WBNB/USDT reference
  const ref = live.find((x) => x.dex === 'PancakeV3' && x.feeBps === 500 &&
    ((x.token0 === TOK.WBNB.toLowerCase() && x.token1 === TOK.USDT.toLowerCase()) ||
     (x.token0 === TOK.USDT.toLowerCase() && x.token1 === TOK.WBNB.toLowerCase())))
  if (!ref) return 560
  const sq = Number(ref.sqrt) / Q96
  const raw = sq * sq // token1 per token0
  if (ref.token0 === TOK.USDT.toLowerCase()) return 1 / raw // USDT per WBNB
  return raw
}
const BNB_USD = usdPrice()

// seed amount per token, so every cycle starts from ~$630
async function seedOf(token) {
  if (token === TOK.USDT.toLowerCase() || token === TOK.USDC.toLowerCase() ||
      token === TOK.FDUSD.toLowerCase() || token === TOK.BUSD.toLowerCase()) {
    return BigInt(Math.round(TRADE_USD)) * 10n ** 18n
  }
  if (token === TOK.WBNB.toLowerCase()) {
    return BigInt(Math.round((TRADE_USD / BNB_USD) * 1e18))
  }
  // price it by walking one hop to WBNB or USDT
  const edges = (adj[token] || []).filter((e) =>
    e.to === TOK.WBNB.toLowerCase() || e.to === TOK.USDT.toLowerCase())
  edges.sort((x, y) => Number(y.p.kind === 'v3' ? y.p.L : y.p.r0) - Number(x.p.kind === 'v3' ? x.p.L : x.p.r0))
  for (const e of edges) {
    const probe = 10n ** 18n // 1 token unit probe
    const q = quote(e.p, token, probe)
    if (!q || q.out === 0n) continue
    const perUnit = Number(q.out) / 1e18
    const usdPer = e.to === TOK.WBNB.toLowerCase() ? perUnit * BNB_USD : perUnit
    if (usdPer <= 0) continue
    const units = TRADE_USD / usdPer
    return BigInt(Math.round(units * 1e18))
  }
  return null
}

console.log('=== scanning cycles ===')
console.log('')

const tokens = Object.keys(adj)
const seeds = {}
for (const t of tokens) seeds[t] = await seedOf(t)

function evalCycle(start, path) {
  let amount = seeds[start]
  if (!amount) return null
  const hops = []
  for (const e of path) {
    const q = quote(e.p, e.from, amount)
    if (!q || q.out === 0n) return null
    if (q.impact > MAX_IMPACT) return null
    hops.push({ pool: e.p, from: e.from, to: e.to, amountIn: amount, amountOut: q.out, impact: q.impact })
    amount = q.out
  }
  const net = Number(amount) / Number(seeds[start]) - 1
  return { start, hops, net, out: amount }
}

const best = []
const seen = new Set()

// 2-hop: A -> B -> A
for (const A of tokens) {
  for (const e1 of adj[A] || []) {
    const B = e1.to
    for (const e2 of adj[B] || []) {
      if (e2.to !== A) continue
      if (e1.p.addr === e2.p.addr) continue
      const key = [e1.p.addr, e2.p.addr].sort().join(':')
      if (seen.has(key)) continue
      seen.add(key)
      const r = evalCycle(A, [
        { p: e1.p, from: A, to: B },
        { p: e2.p, from: B, to: A },
      ])
      if (r) best.push(r)
    }
  }
}

// 3-hop: A -> B -> C -> A
for (const A of tokens) {
  for (const e1 of adj[A] || []) {
    const B = e1.to
    for (const e2 of adj[B] || []) {
      const C = e2.to
      if (C === A) continue
      for (const e3 of adj[C] || []) {
        if (e3.to !== A) continue
        const key = [e1.p.addr, e2.p.addr, e3.p.addr].join(':')
        if (seen.has(key)) continue
        seen.add(key)
        const r = evalCycle(A, [
          { p: e1.p, from: A, to: B },
          { p: e2.p, from: B, to: C },
          { p: e3.p, from: C, to: A },
        ])
        if (r) best.push(r)
      }
    }
  }
}

const desc = (r) =>
  r.hops.map((h) => `${NAME[h.from.toLowerCase()]}->${NAME[h.to.toLowerCase()]}(${h.pool.dex} ${h.pool.feeBps}bps)`).join('  ')

const GAS_USD = 0.008
const thr = GAS_USD / TRADE_USD

console.log(`  evaluated ${best.length} cycles, ${seen.size} unique`)
console.log(`  BNB $${BNB_USD.toFixed(2)}, trade size $${TRADE_USD}, gas $${GAS_USD} (${(thr * 10000).toFixed(2)} bps)`)
console.log('')

best.sort((a, b) => b.net - a.net)

console.log('=== TOP 25 routes by net return ===')
console.log('')
console.log('  net%      $ profit   route')
console.log('  -----------------------------------------------------------------------------------------------')
for (const r of best.slice(0, 25)) {
  const usd = r.net * TRADE_USD
  console.log(`  ${(r.net * 100).toFixed(4).padStart(8)}  ${usd.toFixed(3).padStart(9)}   ${desc(r)}`)
}
console.log('')

console.log('=== TOP 25 that actually beat gas ===')
console.log('')
const positive = best.filter((r) => r.net > thr)
if (positive.length === 0) {
  console.log('  NONE. Every cycle of every length across all DEXes loses money at this')
  console.log('  size. The best is listed above.')
} else {
  console.log('  net%      $ profit   route')
  for (const r of positive.slice(0, 25)) {
    console.log(`  ${(r.net * 100).toFixed(4).padStart(8)}  ${(r.net * TRADE_USD).toFixed(3).padStart(9)}   ${desc(r)}`)
  }
}
console.log('')

console.log('=== best per token, regardless of sign (where the market is tightest) ===')
console.log('')
for (const t of tokens) {
  const arr = best.filter((r) => r.start === t)
  if (!arr.length) continue
  arr.sort((a, b) => b.net - a.net)
  const r = arr[0]
  console.log(`  ${NAME[t]}`.padEnd(8) + ` ${(r.net * 100).toFixed(4).padStart(8)}%  ${desc(r)}`)
}