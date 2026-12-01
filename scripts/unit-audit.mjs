#!/usr/bin/env node
/**
 * UNIT AUDIT. The previous run reported $0/day of fees on a $2.84M pool, and a
 * $700 position owning 83% of it. Both are impossible, so at least one unit is
 * wrong. This script prints RAW values so the arithmetic can be checked by
 * hand instead of trusted.
 *
 * The two formulas in question:
 *
 *   fees_token0 = delta(feeGrowthGlobal0X128) * L_raw / 2^128
 *      <- delta is "fees per unit of raw liquidity"; you MUST multiply by L_raw
 *
 *   share = L_mine_raw / (L_pool_raw + L_mine_raw)
 *      <- both must be in RAW units, so my L has to be computed with the RAW
 *         price ratio, not with a normalised price of 1
 *
 * I got both wrong last time: I dropped the L_raw factor in the fee formula and
 * I computed my L at a normalised price of 1 for every pool.
 */
import { createPublicClient, http, formatUnits, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 1 }) })
const SQRT = Math.sqrt
const X128 = 2n ** 128n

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
  ['WBNB/slisBNB 0.05%', '0x9474e972F49605315763c296B122CBB998b615Cf'],
  ['ETH/WBNB 0.05%', '0xD0e226f674bBf064f54aB47F42473fF80DB98CBA'],
  ['BTCB/ETH 0.05%', '0x4BBA1018b967e59220b22Ca03f68821A3276c9a6'],
]

const PX = {}
for (const s of ['BNBUSDT', 'ETHUSDT', 'BTCUSDT']) {
  const r = await (await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${s}`)).json()
  PX[s.replace('USDT', '')] = Number(r.price)
}
console.log(`prices: BNB $${PX.BNB.toFixed(2)} ETH $${PX.ETH.toFixed(2)} BTC $${PX.BTC.toFixed(2)}`)
console.log('')

async function info(addr) {
  const [liq, t0, t1, fee, slot0, bal0, bal1] = await Promise.all([
    c.readContract({ address: addr, abi: POOL, functionName: 'liquidity' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'token0' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'token1' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'fee' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'slot0' }),
    (async () => null)(),
    (async () => null)(),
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
  return { liq, t0, t1, fee, slot0, d0, d1, s0, s1, b0, b1 }
}

const usdOf = (sym) => (sym.includes('WBNB') ? PX.BNB : sym.includes('ETH') ? PX.ETH : sym.includes('BTC') ? PX.BTC : PX.BNB)

console.log('=== raw state of each pool ===')
console.log('')
const state = {}
for (const [name, addr] of POOLS) {
  const i = await info(addr)
  const sqrtP = Number(i.slot0[0]) / 2 ** 96
  const bal0 = Number(formatUnits(i.b0, i.d0))
  const bal1 = Number(formatUnits(i.b1, i.d1))
  const tvl = bal0 * usdOf(i.s0) + bal1 * usdOf(i.s1)
  // RAW price: token1 per token0, in raw integer units
  const rawPrice = sqrtP * sqrtP * 10 ** (i.d0 - i.d1)
  state[name] = { ...i, sqrtP, bal0, bal1, tvl, rawPrice, addr }
  console.log(`  ${name}`)
  console.log(`    token0 ${i.s0} (${i.d0} dec)  bal ${bal0.toFixed(4)}`)
  console.log(`    token1 ${i.s1} (${i.d1} dec)  bal ${bal1.toFixed(4)}`)
  console.log(`    TVL $${tvl.toLocaleString('en-US', { maximumFractionDigits: 0 })}`)
  console.log(`    L_raw = ${i.liq}  (as float ${Number(i.liq).toExponential(4)})`)
  console.log(`    sqrtPriceX96 -> sqrtP ${sqrtP.toFixed(8)}  rawPrice ${rawPrice.toExponential(4)} token1/token0`)
  console.log(`    human price: 1 token0 = ${(rawPrice * 10 ** (i.d0 - i.d1)).toExponential(4)} ... check below`)
  // sanity: value of token1 balance in token0 terms should roughly match token0 balance
  console.log(`    ratio bal1/bal0 = ${(bal1 / bal0).toFixed(4)}  (should be near sqrtP-ish for a tight range)`)
  console.log('')
}

console.log('=== fee accrual, done with the correct units ===')
console.log('')
const DUR_MIN = 10
console.log(`  formula: fees_token = delta(feeGrowthGlobalX128) * L_raw / 2^128`)
console.log(`  sampling, waiting ${DUR_MIN} min...`)
const s0 = {}
for (const [name, addr] of POOLS) {
  const [g0, g1] = await Promise.all([
    c.readContract({ address: addr, abi: POOL, functionName: 'feeGrowthGlobal0X128' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'feeGrowthGlobal1X128' }),
  ])
  s0[name] = [g0, g1]
}
const t0 = Date.now()
await new Promise((r) => setTimeout(r, DUR_MIN * 60 * 1000))
const elapsed = (Date.now() - t0) / 60000
console.log(`  elapsed ${elapsed.toFixed(1)} min`)
console.log('')
console.log('  pool                  d(global0)      d(global1)   fees/day   volume/day   APR')
console.log('  ' + '-'.repeat(88))
const fees = {}
for (const [name, addr] of POOLS) {
  const [g0, g1] = await Promise.all([
    c.readContract({ address: addr, abi: POOL, functionName: 'feeGrowthGlobal0X128' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'feeGrowthGlobal1X128' }),
  ])
  const d0 = g0 - s0[name][0]
  const d1 = g1 - s0[name][1]
  const st = state[name]
  const Lraw = Number(st.liq)
  // fees in raw token units = d * L / 2^128
  const f0raw = (Number(d0) * Lraw) / 2 ** 128
  const f1raw = (Number(d1) * Lraw) / 2 ** 128
  const f0 = f0raw / 10 ** st.d0
  const f1 = f1raw / 10 ** st.d1
  const usd0 = f0 * usdOf(st.s0)
  const usd1 = f1 * usdOf(st.s1)
  const perMin = usd0 + usd1
  const perDay = (perMin / elapsed) * 1440
  const feeRate = Number(st.fee) / 1e6
  const volDay = feeRate > 0 ? perDay / feeRate : 0
  const apr = (perDay * 365) / st.tvl
  fees[name] = { perDay, volDay, apr }
  console.log(
    `  ${name.padEnd(19)}  ${Number(d0).toExponential(2).padStart(12)}  ${Number(d1).toExponential(2).padStart(12)}  ` +
      `$${perDay.toFixed(1).padStart(8)}  $${volDay.toFixed(0).padStart(10)}  ${(apr * 100).toFixed(2).padStart(7)}%`,
  )
}
console.log('')
console.log('  SANITY: a $2.8M pool doing <$1k/day of volume is possible but')
console.log('  suspicious; a $14M pool doing $100/day is not. If the implied')
console.log('  volume is absurd the 10-minute sample just caught a quiet window -')
console.log('  the fix is a longer window, not a different formula.')
console.log('')

console.log('=== share of pool, computed in RAW units ===')
console.log('')
const CAP = 700
function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
for (const [name] of POOLS) {
  const st = state[name]
  const P = st.rawPrice // raw token1 per token0
  const usdPerToken0 = usdOf(st.s0)
  // capital in token0 raw units
  const capRaw = (CAP / usdPerToken0) * 10 ** st.d0
  console.log(`  ${name}  (L_pool_raw=${Number(st.liq).toExponential(3)}, rawPrice=${P.toExponential(3)})`)
  console.log('    band      L_mine_raw    share        $/day      APR')
  for (const w of [0.001, 0.002, 0.005, 0.01, 0.03, 0.05]) {
    const pv = posValue(1, P, P * (1 - w), P * (1 + w))
    const Lmine = capRaw / pv
    const share = Lmine / (Number(st.liq) + Lmine)
    const perDay = fees[name].perDay * share
    const apr = (perDay * 365) / CAP
    console.log(
      `    ±${(w * 100).toFixed(1).padStart(4)}%  ${Lmine.toExponential(3).padStart(12)}  ${(share * 100).toFixed(4).padStart(8)}%  ` +
        `$${perDay.toFixed(4).padStart(8)}  ${(apr * 100).toFixed(1).padStart(8)}%`,
    )
  }
  console.log('')
}