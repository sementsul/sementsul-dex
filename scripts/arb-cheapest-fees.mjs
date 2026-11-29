#!/usr/bin/env node
/**
 * Where arbitrage could actually live: routes whose COMBINED FEE is lowest.
 *
 * The core accounting: a 2-hop round trip pays feeA + feeB. On majors the
 * observed gross spread is ~4 bps, so a route only has a chance if
 * feeA + feeB < 4 bps, i.e. both legs must be in the 0.01% tier (2 bps total).
 *
 * This script enumerates every (pair, feeA, feeB) combination that exists,
 * quotes the real executable round trip at our size, and reports
 * gross / fees / net side by side, sorted by fee cost. That shows directly
 * which directions are structurally cheapest, and whether any is profitable.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http(process.env.BSC_RPC || 'https://bsc-rpc.publicnode.com') })
const TRADE_USD = Number(process.env.TRADE_USD || 630)

const TOK = {
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  USDT: '0x55d398326f99059fF775485246999027B3197955',
  USDC: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d',
  FDUSD: '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409',
  BTCB: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c',
  ETH: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8',
  CAKE: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19cE82'.replace('cE82', 'cE82'),
  BUSD: '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56',
}
const NAME = Object.fromEntries(Object.entries(TOK).map(([k, v]) => [v.toLowerCase(), k]))

const V3F = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const POOLS0 = parseAbi([
  'function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])

const V3DEX = {
  PancakeV3: '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865',
  UniswapV3: '0xdB1d10011AD0Ff90774D0C6Bb92e5C5c8b4461F7',
  THENAv3: '0x306F06C147f064A010530292A1EB6737c3e378e4',
}
const TIERS = [100, 500, 2500]

const syms = Object.keys(TOK)
const pairs = []
for (let i = 0; i < syms.length; i++) for (let j = i + 1; j < syms.length; j++) pairs.push([syms[i], syms[j]])

console.log('=== discovering V3 pools (Pancake / Uniswap / THENA) ===')
console.log('')

const cand = []
for (const [dex, factory] of Object.entries(V3DEX)) {
  const calls = []
  const meta = []
  for (const [a, b] of pairs) {
    for (const t of TIERS) {
      calls.push({ address: factory, abi: V3F, functionName: 'getPool', args: [TOK[a], TOK[b], t] })
      meta.push({ a, b, t })
    }
  }
  const res = await c.multicall({ contracts: calls, allowFailure: true })
  let n = 0
  for (let i = 0; i < res.length; i++) {
    if (res[i].status !== 'success') continue
    const addr = res[i].result
    if (!addr || /^0x0+$/.test(addr)) continue
    cand.push({ dex, addr, ...meta[i] })
    n++
  }
  console.log(`  ${dex.padEnd(10)} ${String(n).padStart(3)} pools`)
}
console.log('')

// read tokens, slot0, liquidity
const calls = cand.flatMap((p) => [
  { address: p.addr, abi: POOLS0, functionName: 'token0' },
  { address: p.addr, abi: POOLS0, functionName: 'token1' },
])
const r0 = await c.multicall({ contracts: calls, allowFailure: true })

const withTokens = []
for (let i = 0; i < cand.length; i++) {
  const a = r0[i * 2], b = r0[i * 2 + 1]
  if (a.status !== 'success' || b.status !== 'success') continue
  withTokens.push({ ...cand[i], token0: a.result.toLowerCase(), token1: b.result.toLowerCase() })
}

const sCalls = withTokens.flatMap((p) => [
  { address: p.addr, abi: POOLS0, functionName: 'slot0' },
  { address: p.addr, abi: POOLS0, functionName: 'liquidity' },
])
const r1 = await c.multicall({ contracts: sCalls, allowFailure: true })

const livePools = []
for (let i = 0; i < withTokens.length; i++) {
  const s = r1[i * 2], l = r1[i * 2 + 1]
  if (s.status !== 'success' || l.status !== 'success' || l.result === 0n) continue
  livePools.push({ ...withTokens[i], sqrt: s.result[0], L: l.result })
}
console.log(`  ${livePools.length} pools with live liquidity`)
console.log('')

const Q96 = 2 ** 96
function v3Out(sqrtP, L, feePpm, in0, amtIn) {
  if (L <= 0n || sqrtP <= 0n) return null
  const inAfter = (amtIn * BigInt(1_000_000 - feePpm)) / 1_000_000n
  if (inAfter <= 0n) return null
  const sq = Number(sqrtP) / Q96, l = Number(L), a = Number(inAfter)
  if (in0) {
    const n = (l * sq) / (l + a * sq)
    if (n <= 0) return null
    return { out: BigInt(Math.floor(l * (sq - n))), impact: Math.abs(n / sq - 1) * 100 }
  }
  const n = sq + a / l
  return { out: BigInt(Math.floor(l * (1 / sq - 1 / n))), impact: Math.abs(n / sq - 1) * 100 }
}

// BNB price
const refPool = livePools.find((p) =>
  p.dex === 'PancakeV3' && p.t === 500 &&
  ((p.token0 === TOK.WBNB.toLowerCase() && p.token1 === TOK.USDT.toLowerCase()) ||
   (p.token0 === TOK.USDT.toLowerCase() && p.token1 === TOK.WBNB.toLowerCase())))
let BNB_USD = 560
if (refPool) {
  const sq = Number(refPool.sqrt) / Q96
  const raw = sq * sq
  BNB_USD = refPool.token0 === TOK.USDT.toLowerCase() ? 1 / raw : raw
}
console.log(`  BNB $${BNB_USD.toFixed(2)}   trade $${TRADE_USD}`)
console.log('')

// group by pair
const byPair = {}
for (const p of livePools) {
  const key = [NAME[p.token0], NAME[p.token1]].sort().join('/')
  ;(byPair[key] ||= []).push(p)
}

function seedAmt(token) {
  const t = token.toLowerCase()
  if ([TOK.USDT, TOK.USDC, TOK.BUSD, TOK.FDUSD].map((x) => x.toLowerCase()).includes(t)) {
    return BigInt(Math.round(TRADE_USD)) * 10n ** 18n
  }
  if (t === TOK.WBNB.toLowerCase()) return BigInt(Math.round((TRADE_USD / BNB_USD) * 1e18))
  // find a route to stables/WBNB to price 1 unit
  for (const p of livePools) {
    if (p.token0 !== t && p.token1 !== t) continue
    const other = p.token0 === t ? p.token1 : p.token0
    const otherIsUsd = [TOK.USDT, TOK.USDC, TOK.BUSD, TOK.FDUSD].map((x) => x.toLowerCase()).includes(other)
    const otherIsBnb = other === TOK.WBNB.toLowerCase()
    if (!otherIsUsd && !otherIsBnb) continue
    const q = v3Out(p.sqrt, p.L, p.t, p.token0 === t, 10n ** 18n)
    if (!q || q.out === 0n) continue
    const per = Number(q.out) / 1e18
    const usd = otherIsBnb ? per * BNB_USD : per
    if (usd > 0) return BigInt(Math.round((TRADE_USD / usd) * 1e18))
  }
  return null
}

function quote(p, from, amt) {
  const in0 = p.token0 === from.toLowerCase()
  const q = v3Out(p.sqrt, p.L, p.t, in0, amt)
  if (!q) return null
  return q
}

const rows = []
for (const [pair, list] of Object.entries(byPair)) {
  if (list.length < 2) continue
  // Evaluate BOTH directions. Starting only from list[0].token0 hides half the
  // cycles, and a large negative gross in one direction is a large positive in
  // the other.
  for (const tA of [list[0].token0, list[0].token1]) {
    const seed = seedAmt(tA)
    if (!seed) continue
    for (const a of list) {
      for (const b of list) {
        if (a.addr === b.addr) continue
        const leg1 = quote(a, tA, seed)
        if (!leg1 || leg1.out === 0n || leg1.impact > 0.5) continue
        const tB = a.token0 === tA ? a.token1 : a.token0
        const leg2 = quote(b, tB, leg1.out)
        if (!leg2 || leg2.out === 0n || leg2.impact > 0.5) continue
        const net = Number(leg2.out) / Number(seed) - 1
        const feePct = (a.t + b.t) / 1e6
        rows.push({
          pair, net, feePct,
          gross: net + feePct,
          feePpm: a.t + b.t,
          desc: `${NAME[tA]}->${NAME[tB]} @${a.dex} ${a.t / 1e4}%  then ${b.dex} ${b.t / 1e4}%`,
          liqMin: Math.min(Number(a.L), Number(b.L)),
        })
      }
    }
  }
}

console.log('=== all routes, sorted by CHEAPEST fees first ===')
console.log('')
console.log('  fee cost   gross      net        $ on $630   route')
console.log('  ------------------------------------------------------------------------------------------------------')
rows.sort((x, y) => x.feePpm - y.feePpm || y.net - x.net)
const shown = new Set()
let printed = 0
for (const r of rows) {
  const k = r.desc
  if (shown.has(k)) continue
  shown.add(k)
  if (printed++ >= 30) break
  // feePct is a fraction: 600 ppm = 0.0006 = 0.06% = 6 bps
  const feeBps = r.feePct * 10000
  console.log(
    `  ${feeBps.toFixed(1).padStart(5)}bps  ${(r.gross * 100).toFixed(3).padStart(8)}%  ${(r.net * 100).toFixed(4).padStart(9)}%  ${(r.net * TRADE_USD).toFixed(3).padStart(10)}   ${r.desc}`,
  )
}
console.log('')

console.log('=== ONLY routes whose fee cost is under 4 bps (the observed gross) ===')
console.log('')
const cheap = rows.filter((r) => r.feePpm <= 200).sort((a, b) => b.net - a.net)
if (!cheap.length) {
  console.log('  none exist')
} else {
  const seen2 = new Set()
  for (const r of cheap) {
    if (seen2.has(r.desc)) continue
    seen2.add(r.desc)
    console.log(`  ${(r.net * 100).toFixed(4).padStart(9)}%  ${(r.net * TRADE_USD).toFixed(3).padStart(9)}  ${r.desc}`)
  }
}
console.log('')

const bestByNet = rows.slice().sort((a, b) => b.net - a.net)
console.log('=== best net across everything ===')
console.log('')
const seen3 = new Set()
let k3 = 0
for (const r of bestByNet) {
  if (seen3.has(r.desc)) continue
  seen3.add(r.desc)
  if (k3++ >= 10) break
  console.log(`  ${(r.net * 100).toFixed(4).padStart(9)}%  ${(r.net * TRADE_USD).toFixed(3).padStart(9)}  ${r.desc}`)
}
console.log('')
console.log(`  total routes evaluated: ${rows.length}`)
console.log(`  profitable after gas  : ${rows.filter((r) => r.net > 0.008 / TRADE_USD).length}`)