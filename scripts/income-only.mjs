#!/usr/bin/env node
/**
 * THE ONLY QUESTION: what does $700 EARN, in dollars per day and per month.
 *
 * No TVL tables, no APR-for-its-own-sake. Just: dollars in, dollars out.
 *
 * I need a LONGER sample before quoting any number. The 10-minute read gave
 * BTCB/ETH $533/day of fees, which could easily be a lucky window. This script
 * samples feeGrowthGlobal over 60 minutes across the candidate pools, then
 * converts to $700 income at several widths.
 *
 * Sampling is cheap; being wrong about income is not.
 */
import { createPublicClient, http, formatUnits, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 1 }) })
const SQRT = Math.sqrt

const POOL = parseAbi([
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
  'function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)',
])
const ERC = parseAbi(['function decimals() view returns (uint8)', 'function symbol() view returns (string)', 'function balanceOf(address) view returns (uint256)'])

const POOLS = [
  ['BTCB/ETH 0.05%', '0x4BBA1018b967e59220b22Ca03f68821A3276c9a6'],
  ['BTCB/ETH 0.25%', '0xD4dCA84E1808da3354924cD243c66828cf775470'],
  ['ETH/WBNB 0.05%', '0xD0e226f674bBf064f54aB47F42473fF80DB98CBA'],
  ['USDT/USDC 0.05%', '0x4f31Fa980a675570939B737Ebdde0471a4Be40Eb'],
  ['WBNB/slisBNB 0.05%', '0x9474e972F49605315763c296B122CBB998b615Cf'],
]

const PX = {}
for (const s of ['BNBUSDT', 'ETHUSDT', 'BTCUSDT']) {
  const r = await (await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${s}`)).json()
  PX[s.replace('USDT', '')] = Number(r.price)
}
const usdOf = (sym) => (sym.includes('WBNB') ? PX.BNB : sym.includes('slisBNB') ? PX.BNB : sym.includes('ETH') ? PX.ETH : sym.includes('BTC') ? PX.BTC : 1)

async function snap(addr) {
  const [g0, g1, liq, t0, t1, fee] = await Promise.all([
    c.readContract({ address: addr, abi: POOL, functionName: 'feeGrowthGlobal0X128' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'feeGrowthGlobal1X128' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'liquidity' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'token0' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'token1' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'fee' }),
  ])
  const [d0, d1, s0, s1] = await Promise.all([
    c.readContract({ address: t0, abi: ERC, functionName: 'decimals' }),
    c.readContract({ address: t1, abi: ERC, functionName: 'decimals' }),
    c.readContract({ address: t0, abi: ERC, functionName: 'symbol' }),
    c.readContract({ address: t1, abi: ERC, functionName: 'symbol' }),
  ])
  const [b0, b1] = await Promise.all([
    c.readContract({ address: t0, abi: ERC, functionName: 'balanceOf', args: [addr] }),
    c.readContract({ address: t1, abi: ERC, functionName: 'balanceOf', args: [addr] }),
  ])
  const sqrtP = Number((await c.readContract({ address: addr, abi: POOL, functionName: 'slot0' }))[0]) / 2 ** 96
  return { g0, g1, liq, t0, t1, fee, d0, d1, s0, s1, b0, b1, sqrtP, rawPrice: sqrtP * sqrtP * 10 ** (d0 - d1) }
}

const WINDOW_MIN = 60
const start = {}
for (const [n, a] of POOLS) start[n] = await snap(a)
const t0 = Date.now()
console.log(`sampling ${POOLS.length} pools for ${WINDOW_MIN} minutes...`)
await new Promise((r) => setTimeout(r, WINDOW_MIN * 60 * 1000))
const elapsed = (Date.now() - t0) / 60000
console.log(`elapsed ${elapsed.toFixed(1)} min`)
console.log('')

const CAP = 700
function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
function Lfor(capUsd, p, w, usdPerToken0, dec0) {
  const capRaw = (capUsd / usdPerToken0) * 10 ** dec0
  return capRaw / posValue(1, p, p * (1 - w), p * (1 + w))
}

const out = []
for (const [name, addr] of POOLS) {
  const s = start[name]
  const e = await snap(addr)
  const d0 = e.g0 - s.g0
  const d1 = e.g1 - s.g1
  const Lraw = Number(e.liq)
  const f0 = (Number(d0) * Lraw) / 2 ** 128 / 10 ** e.d0
  const f1 = (Number(d1) * Lraw) / 2 ** 128 / 10 ** e.d1
  const usd0 = f0 * usdOf(e.s0)
  const usd1 = f1 * usdOf(e.s1)
  const perDay = ((usd0 + usd1) / elapsed) * 1440
  const feeRate = Number(e.fee) / 1e6
  const volDay = feeRate > 0 ? perDay / feeRate : 0
  out.push({ name, addr, e, perDay, volDay, feeRate })
  console.log(`${name}`)
  console.log(`  fees in window: $${(usd0 + usd1).toFixed(4)} -> $${perDay.toFixed(2)}/day`)
  console.log(`  implied volume: $${volDay.toFixed(0)}/day`)
  console.log('')
}

console.log('=== WHAT $700 EARNS, in dollars (the only thing asked) ===')
console.log('')
for (const o of out) {
  const e = o.e
  const usdPerToken0 = usdOf(e.s0)
  console.log(`${o.name}   (pool earns $${o.perDay.toFixed(2)}/day)`)
  console.log('  band      $/day      $/week     $/month      $/year')
  console.log('  ' + '-'.repeat(58))
  for (const w of [0.001, 0.002, 0.005, 0.01, 0.02, 0.03, 0.05]) {
    const Lmine = Lfor(CAP, e.rawPrice, w, usdPerToken0, e.d0)
    const share = Lmine / (Number(e.liq) + Lmine)
    const d = o.perDay * share
    console.log(
      `  ±${(w * 100).toFixed(1).padStart(4)}%  $${d.toFixed(4).padStart(8)}  $${(d * 7).toFixed(3).padStart(8)}  ` +
        `$${(d * 30).toFixed(2).padStart(8)}  $${(d * 365).toFixed(1).padStart(9)}`,
    )
  }
  console.log('')
}

console.log('=== subtract the costs to get NET dollars ===')
console.log('')
const GAS = 0.0072 * 3
const sigs = { 'BTCB/ETH 0.05%': 0.01987, 'BTCB/ETH 0.25%': 0.01987, 'ETH/WBNB 0.05%': 0.02297, 'USDT/USDC 0.05%': 0.0004818, 'WBNB/slisBNB 0.05%': 0.02297 }
console.log('  NET = gross - gas - IL from re-centring')
console.log('')
for (const o of out) {
  const e = o.e
  const usdPerToken0 = usdOf(e.s0)
  const sig = sigs[o.name]
  console.log(`${o.name}`)
  console.log('  band      gross/yr   gas/yr    IL/yr     NET $/yr    NET $/mo')
  console.log('  ' + '-'.repeat(66))
  for (const w of [0.002, 0.005, 0.01, 0.02, 0.03, 0.05]) {
    const Lmine = Lfor(CAP, e.rawPrice, w, usdPerToken0, e.d0)
    const share = Lmine / (Number(e.liq) + Lmine)
    const gross = o.perDay * share * 365
    // expected exits from variance: E[time] = w^2/sigma^2 days
    const daysInBand = (w * w) / (sig * sig)
    const exitsPerYear = daysInBand > 0 ? Math.min(365 / daysInBand, 365) : 0
    const gasYr = exitsPerYear * GAS
    // IL locked per exit for a band of width w at the edge
    const ilEdge = 1 - (posValue(1, 1 - w, 1 - w, 1 + w) / ((1 - 1 / SQRT(1 + w)) * (1 - w) + (1 - SQRT(1 - w))))
    const ilYr = exitsPerYear * ilEdge * CAP
    const net = gross - gasYr - ilYr
    console.log(
      `  ±${(w * 100).toFixed(1).padStart(4)}%  $${gross.toFixed(0).padStart(8)}  $${gasYr.toFixed(1).padStart(7)}  ` +
        `$${ilYr.toFixed(0).padStart(7)}  $${net.toFixed(0).padStart(9)}  $${(net / 12).toFixed(2).padStart(8)}`,
    )
  }
  console.log('')
}
console.log('  NOTE: IL here is the divergence locked at each re-centre. For a')
console.log('  mean-reverting pair it overstates the true cost, because price')
console.log('  often comes back. For a trending pair it understates it. Treat')
console.log('  NET as a conservative floor, and gross as an optimistic ceiling.')
console.log('')
console.log('  The honest range is between the two columns, and the sample is')
console.log(`  ${elapsed.toFixed(0)} minutes. One hour of one day is still not a season.`)