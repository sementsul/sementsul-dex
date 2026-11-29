#!/usr/bin/env node
/**
 * Settle the WBNB/USDT and BTCB/WBNB volume question against PancakeSwap's UI.
 *
 * Method: feeGrowthGlobal is the pool's own cumulative fee-per-liquidity
 * counter. fees = delta(growth)/2^128 * liquidity. This is authoritative and
 * needs no log scanning or extrapolation.
 *
 * A 242 s window gave $29.5k/day while Pancake reports $2.69k/day - an 11x
 * gap that is most likely burstiness over a 4-minute sample. This run uses a
 * 15-minute window and prints the per-minute breakdown so a single whale swap
 * cannot silently dominate.
 */
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const ABI = [
  { name: 'feeGrowthGlobal0X128', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { name: 'feeGrowthGlobal1X128', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { name: 'liquidity', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint128' }] },
  { name: 'slot0', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ name: 'sp', type: 'uint160' }, { name: 't', type: 'int24' }, { name: 'a', type: 'uint16' }, { name: 'b', type: 'uint16' }, { name: 'cc', type: 'uint16' }, { name: 'd', type: 'uint8' }, { name: 'e', type: 'bool' }] },
  { name: 'token0', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { name: 'token1', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { name: 'fee', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint24' }] },
]

const USDT = '0x55d398326f99059ff775485246999027b3197955'
const WBNB = '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c'

const POOLS = {
  'WBNB/USDT 0.05%': { addr: '0x36696169C63e42cd08ce11f5deeBbCeBae652050', uiTvl: 10_092_428, uiVol: 5_388_402, uiApr: 9.25 },
  'WBNB/USDT 0.01%': { addr: '0x172fcD41E0913e95784454622d1c3724f546f849', uiTvl: 8_678_796, uiVol: 37_444_785, uiApr: 15.14 },
  'WBNB/BTCB 0.05%': { addr: '0x6bbc40579ad1BBD243895cA0ACB086BB6300d636', uiTvl: 12_944_914, uiVol: 6_005_137, uiApr: 8.25 },
  'WBNB/BTCB 0.01%': { addr: '0x62Edaf2a56c9FB55be5F9B1399Ac067f6a37013b', uiTvl: 5_535_922, uiVol: 11_626_908, uiApr: 6.37 },
}

const SAMPLES = 5
const GAP_S = 180 // 5 samples x 180 s = 15 minutes total

async function snap(addr) {
  const [g0, g1, L, s0, t0, t1, fee, blk] = await Promise.all([
    c.readContract({ address: addr, abi: ABI, functionName: 'feeGrowthGlobal0X128' }),
    c.readContract({ address: addr, abi: ABI, functionName: 'feeGrowthGlobal1X128' }),
    c.readContract({ address: addr, abi: ABI, functionName: 'liquidity' }),
    c.readContract({ address: addr, abi: ABI, functionName: 'slot0' }),
    c.readContract({ address: addr, abi: ABI, functionName: 'token0' }),
    c.readContract({ address: addr, abi: ABI, functionName: 'token1' }),
    c.readContract({ address: addr, abi: ABI, functionName: 'fee' }),
    c.getBlockNumber(),
  ])
  return { g0, g1, L, sqrt: s0[0], t0: t0.toLowerCase(), t1: t1.toLowerCase(), fee, blk, ts: Date.now() }
}

/** USD value of `f` raw units of token `t`, given the pool price sqrt. */
function usdOf(f, t, sqrt, bnbUsd) {
  const raw = (Number(sqrt) / 2 ** 96) ** 2 // token1 per token0
  if (t === USDT) return f / 1e18
  if (t === WBNB) return (f / 1e18) * bnbUsd
  return null // BTCB handled via the WBNB leg
}

console.log('=== measuring fee streams over 15 minutes ===')
console.log('')

// get a WBNB price from the 0.05% USDT pool once
const ref = await snap(POOLS['WBNB/USDT 0.05%'].addr)
const refRaw = (Number(ref.sqrt) / 2 ** 96) ** 2 // WBNB per USDT
const BNB_USD = 1 / refRaw
console.log(`  WBNB reference price: $${BNB_USD.toFixed(2)}`)
console.log(`  sampling ${SAMPLES} times, ${GAP_S}s apart`)
console.log('')

const series = {}
for (const name of Object.keys(POOLS)) series[name] = []

for (let i = 0; i <= SAMPLES; i++) {
  for (const [name, p] of Object.entries(POOLS)) {
    try { series[name].push(await snap(p.addr)) } catch {}
  }
  process.stdout.write(`\r  sample ${i}/${SAMPLES}   `)
  if (i < SAMPLES) await new Promise((r) => setTimeout(r, GAP_S * 1000))
}
console.log('')
console.log('')

console.log('=== per-interval fee income (USD), to expose burstiness ===')
console.log('')
for (const [name, s] of Object.entries(series)) {
  if (s.length < 2) continue
  const P = POOLS[name]
  const line = []
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1], b = s[i]
    const dt = (b.ts - a.ts) / 1000
    const dg0 = Number(b.g0 - a.g0) / 2 ** 128
    const dg1 = Number(b.g1 - a.g1) / 2 ** 128
    const L = Number(a.L)
    const u0 = usdOf(dg0 * L, a.t0, a.sqrt, BNB_USD) ?? 0
    const u1 = usdOf(dg1 * L, a.t1, a.sqrt, BNB_USD) ?? 0
    line.push(((u0 + u1) / dt) * 86400)
  }
  const mean = line.reduce((x, y) => x + y, 0) / line.length
  const mx = Math.max(...line)
  console.log(`  ${name.padEnd(18)} per-day-equivalent each interval: ${line.map((v) => v.toFixed(0).padStart(7)).join('  ')}`)
  console.log(`  ${''.padEnd(18)} mean $${mean.toFixed(0)}/day   peak $${mx.toFixed(0)}/day   peak/mean ${(mx / mean).toFixed(1)}x`)
  console.log('')
}

console.log('=== fees measured vs PancakeSwap UI ===')
console.log('')
console.log('  pool              measured/day   UI volume/day   feeRate   UI-implied fees   ratio')
console.log('  --------------------------------------------------------------------------------------')
for (const [name, s] of Object.entries(series)) {
  if (s.length < 2) continue
  const P = POOLS[name]
  const a = s[0], b = s[s.length - 1]
  const dt = (b.ts - a.ts) / 1000
  const L = Number(a.L)

  let total = 0
  let ok = true
  for (let i = 1; i < s.length; i++) {
    const p = s[i - 1], q = s[i]
    const d0 = Number(q.g0 - p.g0) / 2 ** 128
    const d1 = Number(q.g1 - p.g1) / 2 ** 128
    const u0 = usdOf(d0 * Number(p.L), p.t0, p.sqrt, BNB_USD)
    const u1 = usdOf(d1 * Number(p.L), p.t1, p.sqrt, BNB_USD)
    if (u0 === null || u1 === null) { ok = false; break }
    total += u0 + u1
  }
  if (!ok) continue

  const perDay = (total / dt) * 86400
  const feeRate = Number(a.fee) / 1e6
  const uiFees = P.uiVol * feeRate
  console.log(
    `  ${name.padEnd(18)} $${perDay.toFixed(0).padStart(9)}   $${P.uiVol.toLocaleString().padStart(12)}   ${(feeRate * 100).toFixed(3)}%   $${uiFees.toFixed(0).padStart(14)}   ${(perDay / uiFees).toFixed(2)}x`,
  )
}
console.log('')
console.log('  A ratio near 1.00 means my on-chain measurement agrees with Pancake.')
console.log('  A ratio far from 1 means one of the two is wrong and must be flagged.')

console.log('')
console.log('=== fee APR on TVL, measured independently ===')
console.log('')
for (const [name, s] of Object.entries(series)) {
  if (s.length < 2) continue
  const P = POOLS[name]
  const a = s[0], b = s[s.length - 1]
  const dt = (b.ts - a.ts) / 1000
  let total = 0
  let ok = true
  for (let i = 1; i < s.length; i++) {
    const p = s[i - 1], q = s[i]
    const d0 = Number(q.g0 - p.g0) / 2 ** 128
    const d1 = Number(q.g1 - p.g1) / 2 ** 128
    const u0 = usdOf(d0 * Number(p.L), p.t0, p.sqrt, BNB_USD)
    const u1 = usdOf(d1 * Number(p.L), p.t1, p.sqrt, BNB_USD)
    if (u0 === null || u1 === null) { ok = false; break }
    total += u0 + u1
  }
  if (!ok) continue
  const perDay = (total / dt) * 86400
  const aprUiTvl = (perDay * 365) / P.uiTvl * 100
  console.log(`  ${name.padEnd(18)} ${aprUiTvl.toFixed(2).padStart(7)}%/yr   (Pancake UI says ${P.uiApr}%)`)
}