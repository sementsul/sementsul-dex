#!/usr/bin/env node
/**
 * Watch the tightest route found (USDT/BUSD, USDT/USDC across DEXes, 0.01%
 * tiers) for a few minutes and record how often it goes positive, and for how
 * long. This is the concrete test of "is there any direction that works".
 *
 * Route of interest (cheapest fees available on BSC):
 *   USDT -> USDC  PancakeV3 0.01%   then  USDC -> USDT  UniswapV3 0.01%
 *   combined fee 2 bps
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http(process.env.BSC_RPC || 'https://bsc-rpc.publicnode.com') })
const DURATION = Number(process.env.DURATION_S || 300)
const TRADE = Number(process.env.TRADE_USD || 630)

const USDT = '0x55d398326f99059fF775485246999027B3197955'
const USDC = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d'
const BUSD = '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const NAME = { [USDT.toLowerCase()]: 'USDT', [USDC.toLowerCase()]: 'USDC', [BUSD.toLowerCase()]: 'BUSD', [WBNB.toLowerCase()]: 'WBNB' }

const V3F = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const P = parseAbi([
  'function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])

const DEX = { PancakeV3: '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865', UniswapV3: '0xdB1d10011AD0Ff90774D0C6Bb92e5C5c8b4461F7' }
const WANT = [[USDT, USDC], [USDT, BUSD], [USDT, WBNB]]

// find the 0.01% pools for each pair on each DEX
const poolSet = []
for (const [a, b] of WANT) {
  for (const [dex, f] of Object.entries(DEX)) {
    try {
      const addr = await c.readContract({ address: f, abi: V3F, functionName: 'getPool', args: [a, b, 100] })
      if (!addr || /^0x0+$/.test(addr)) continue
      poolSet.push({ dex, addr, a, b })
    } catch {}
  }
}
console.log('=== watching the cheapest-fee routes (0.01% tiers only) ===')
console.log('')
for (const p of poolSet) console.log(`  ${NAME[p.a.toLowerCase()]}/${NAME[p.b.toLowerCase()]}  ${p.dex}  0.01%  ${p.addr}`)
console.log('')

const calls = poolSet.flatMap((p) => [
  { address: p.addr, abi: P, functionName: 'slot0' },
  { address: p.addr, abi: P, functionName: 'liquidity' },
  { address: p.addr, abi: P, functionName: 'token0' },
  { address: p.addr, abi: P, functionName: 'token1' },
])

const Q96 = 2 ** 96
function out(sqrtP, L, ppm, in0, amt) {
  if (L <= 0n || sqrtP <= 0n) return null
  const a = (amt * BigInt(1_000_000 - ppm)) / 1_000_000n
  if (a <= 0n) return null
  const sq = Number(sqrtP) / Q96, l = Number(L), ai = Number(a)
  if (in0) {
    const n = (l * sq) / (l + ai * sq)
    if (n <= 0) return null
    return { out: BigInt(Math.floor(l * (sq - n))) }
  }
  const n = sq + ai / l
  return { out: BigInt(Math.floor(l * (1 / sq - 1 / n))) }
}

let ticks = 0
let bestEver = { net: -Infinity }
const positives = []
let open = null
const t0 = Date.now()
const stopAt = t0 + DURATION * 1000

while (Date.now() < stopAt) {
  let res
  try { res = await c.multicall({ contracts: calls, allowFailure: true }) } catch { continue }
  const st = []
  for (let i = 0; i < poolSet.length; i++) {
    const s = res[i * 4], l = res[i * 4 + 1], t0r = res[i * 4 + 2], t1r = res[i * 4 + 3]
    if (s.status !== 'success' || l.status !== 'success') continue
    if (t0r.status !== 'success' || t1r.status !== 'success') continue
    st.push({ ...poolSet[i], sqrt: s.result[0], L: l.result, t0: t0r.result.toLowerCase(), t1: t1r.result.toLowerCase() })
  }

  let best = null
  for (const a of st) for (const b of st) {
    const pair = [NAME[a.a.toLowerCase()], NAME[a.b.toLowerCase()]].sort().join('/')
    const pair2 = [NAME[b.a.toLowerCase()], NAME[b.b.toLowerCase()]].sort().join('/')
    if (pair !== pair2 || a.addr === b.addr) continue
    const start = USDT
    const seed = BigInt(Math.round(TRADE)) * 10n ** 18n
    const l1 = out(a.sqrt, a.L, 100, a.t0 === start.toLowerCase(), seed)
    if (!l1) continue
    const mid = a.t0 === start.toLowerCase() ? a.t1 : a.t0
    const l2 = out(b.sqrt, b.L, 100, b.t0 === mid, l1.out)
    if (!l2) continue
    const net = Number(l2.out) / Number(seed) - 1
    if (!best || net > best.net) best = { net, desc: `${NAME[start.toLowerCase()]}->${NAME[mid]} @${a.dex} then ${b.dex}`, pair }
  }

  ticks++
  if (best) {
    if (best.net > bestEver.net) bestEver = { ...best, at: new Date().toISOString() }
    const gasBps = (0.008 / TRADE)
    if (best.net > gasBps) {
      if (!open || open.desc !== best.desc) {
        if (open) positives.push({ ...open, ms: Date.now() - open.t })
        open = { desc: best.desc, t: Date.now(), net: best.net }
      } else open.net = Math.max(open.net, best.net)
    } else if (open) { positives.push({ ...open, ms: Date.now() - open.t }); open = null }
  }
  if (ticks % 40 === 0) process.stdout.write(`\r  samples ${ticks}  best ${best ? (best.net * 100).toFixed(4) + '%' : '-'}  windows ${positives.length}   `)
  await new Promise((r) => setTimeout(r, 1000))
}
if (open) positives.push({ ...open, ms: Date.now() - open.t })

console.log('')
console.log('')
console.log('=== result ===')
console.log('')
console.log(`  samples             : ${ticks}`)
console.log(`  wall                : ${((Date.now() - t0) / 1000).toFixed(0)} s`)
console.log(`  best gross ever     : ${(bestEver.net * 100).toFixed(4)}%  ${bestEver.desc || ''}`)
console.log(`  (that is already net of the 2 bps of fees)`)
console.log(`  $ on $${TRADE}          : ${(bestEver.net * TRADE).toFixed(3)}`)
console.log('')
console.log(`  windows above gas   : ${positives.length}`)
if (positives.length) {
  const ms = positives.map((p) => p.ms).sort((a, b) => a - b)
  console.log(`  lifetime ms         : min ${ms[0]} median ${ms[Math.floor(ms.length / 2)]} max ${ms[ms.length - 1]}`)
  for (const p of positives.slice(0, 10)) console.log(`    ${p.desc}  ${(p.net * 100).toFixed(4)}%  ${p.ms} ms`)
} else {
  console.log('  none — even the cheapest route never went positive')
}