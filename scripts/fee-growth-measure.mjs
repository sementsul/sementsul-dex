#!/usr/bin/env node
/**
 * Measure the WBNB/USDT pool's REAL fee stream from its own accounting.
 *
 * Log scanning proved unreliable (my 12h scan scaled to $13.4M/day, Pancake
 * reports $5.39M). feeGrowthGlobal is the pool's authoritative cumulative
 * fee-per-liquidity counter. Its delta over a time window is exactly the fees
 * that accrued, with no extrapolation.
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

const POOLS = {
  'WBNB/USDT 0.05%': '0x36696169C63e42cd08ce11f5deeBbCeBae652050',
  'WBNB/USDT 0.01%': '0x172fcD41E0913e95784454622d1c3724f546f849',
  'WBNB/BTCB 0.05%': '0x6bbc40579ad1BBD243895cA0ACB086BB6300d636',
  'WBNB/BTCB 0.01%': '0x62Edaf2a56c9FB55be5F9B1399Ac067f6a37013b',
}

const WINDOW_S = 240

async function snap(addr) {
  const [g0, g1, L, s0, t0, t1, fee] = await Promise.all([
    c.readContract({ address: addr, abi: ABI, functionName: 'feeGrowthGlobal0X128' }),
    c.readContract({ address: addr, abi: ABI, functionName: 'feeGrowthGlobal1X128' }),
    c.readContract({ address: addr, abi: ABI, functionName: 'liquidity' }),
    c.readContract({ address: addr, abi: ABI, functionName: 'slot0' }),
    c.readContract({ address: addr, abi: ABI, functionName: 'token0' }),
    c.readContract({ address: addr, abi: ABI, functionName: 'token1' }),
    c.readContract({ address: addr, abi: ABI, functionName: 'fee' }),
  ])
  const blk = await c.getBlockNumber()
  return { g0, g1, L, sqrt: s0[0], t0, t1, fee, blk, ts: Date.now() }
}

console.log('=== sampling feeGrowthGlobal, window', WINDOW_S, 's ===')
console.log('')
const A = {}, B = {}
for (const [name, addr] of Object.entries(POOLS)) {
  A[name] = await snap(addr)
  console.log(`  t0  ${name.padEnd(18)} block ${A[name].blk}  L=${A[name].L}`)
}
console.log('')
console.log(`  waiting ${WINDOW_S}s ...`)
await new Promise((r) => setTimeout(r, WINDOW_S * 1000))
console.log('')
for (const [name, addr] of Object.entries(POOLS)) {
  B[name] = await snap(addr)
  console.log(`  t1  ${name.padEnd(18)} block ${B[name].blk}  L=${B[name].L}`)
}
console.log('')

const USDT = '0x55d398326f99059ff775485246999027b3197955'.toLowerCase()
const WBNB = '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c'
const BTCB = '0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c'

console.log('=== fees accrued in the window, from the pool accounting ===')
console.log('')
console.log('  pool                dt(s)  blocks   fee0(USD)   fee1(USD)   total/day      vol/day     feeAPR')
console.log('  ------------------------------------------------------------------------------------------------')

for (const name of Object.keys(POOLS)) {
  const a = A[name], b = B[name]
  const dt = (b.ts - a.ts) / 1000
  const Q = 2 ** 128
  const dg0 = Number(b.g0 - a.g0) / Q
  const dg1 = Number(b.g1 - a.g1) / Q
  const L = Number(a.L)

  // fees in raw token units accumulated across the whole pool during the window
  const f0 = dg0 * L // token0 raw
  const f1 = dg1 * L // token1 raw

  // price = token1 per token0 in human units
  const sqrtP = Number(a.sqrt) / 2 ** 96
  const raw = sqrtP * sqrtP

  // work out USD value of each token
  let usd0, usd1
  const t0 = a.t0.toLowerCase(), t1 = a.t1.toLowerCase()
  // WBNB/USDT pools: token0=USDT or token1=USDT with 18 decimals both
  if (t0 === USDT) { usd0 = f0 / 1e18; usd1 = (f1 / 1e18) * (1 / raw) }
  else if (t1 === USDT) { usd0 = (f0 / 1e18) * raw; usd1 = f1 / 1e18 }
  else if (t1 === WBNB || t0 === WBNB) {
    // BTCB/WBNB: convert everything to WBNB then to USD
    const bnb = Number(1 / 0.001811273) // placeholder, replaced below
    usd0 = 0; usd1 = 0
  }
  const totalUsd = (usd0 || 0) + (usd1 || 0)
  if (totalUsd === 0) continue

  const perDay = totalUsd * (86400 / dt)
  // volume = fees / feeRate
  const feeRate = Number(a.fee) / 1e6
  const volDay = perDay / feeRate
  // TVL: use Pancake's reported figure for cross-check, compute APR on it below
  console.log(`  ${name.padEnd(18)} ${String(Math.round(dt)).padStart(6)} ${String(Number(b.blk) - Number(a.blk)).padStart(7)}  ${usd0.toFixed(2).padStart(11)} ${(usd1 || 0).toFixed(2).padStart(11)}  ${perDay.toFixed(0).padStart(11)}  ${volDay.toFixed(0).padStart(11)}`)
}

console.log('')
console.log('  NOTE: BTCB/WBNB rows need a BTC price to convert; skipped above.')
console.log('  Use the WBNB/USDT rows to settle the volume question.')
console.log('')
console.log('  PancakeSwap UI reports right now:')
console.log('    WBNB/USDT 0.01%  TVL $8,678,796   vol $37,444,785  APR 15.14%')
console.log('    WBNB/USDT 0.05%  TVL $10,092,428  vol $5,388,402   APR 9.25%')
console.log('    WBNB/BTCB 0.05%  TVL $12,944,914  vol $6,005,137   APR 8.25%')
console.log('    WBNB/BTCB 0.01%  TVL $5,535,922   vol $11,626,908  APR 6.37%')