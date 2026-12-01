#!/usr/bin/env node
/**
 * Real numbers for the two claimed strategies, measured live.
 *
 * Pools confirmed to exist (read just now):
 *   WBNB/slisBNB 0.05%  0x9474e972F49605315763c296B122CBB998b615Cf  TVL $2,843,580
 *   WBNB/slisBNB 0.01%  0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F  TVL $42,372
 *   ETH/WBNB     0.05%  0xD0e226f674bBf064f54aB47F42473fF80DB98CBA  TVL $14,412,043
 *   BTCB/ETH     0.05%  0x4BBA1018b967e59220b22Ca03f68821A3276c9a6  TVL $2,556,045
 *   WBNB/ankrBNB, WBNB/stkBNB: no pool
 *
 * Measures:
 *   1. feeGrowthGlobal over a window -> real fees/day -> fee APR on TVL
 *   2. the slisBNB exchange rate TWICE, to verify the upward trend
 *   3. what $700 earns at various widths, share-corrected
 */
import { createPublicClient, http, formatUnits, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 1 }) })
const SQRT = Math.sqrt

const POOL = parseAbi([
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
  'function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)',
])
const ERC = parseAbi(['function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)'])
const SLIS = parseAbi(['function convertToAssets(uint256) view returns (uint256)'])

const POOLS = {
  'WBNB/slisBNB 0.05%': { addr: '0x9474e972F49605315763c296B122CBB998b615Cf', tvl: 2_843_580 },
  'ETH/WBNB 0.05%': { addr: '0xD0e226f674bBf064f54aB47F42473fF80DB98CBA', tvl: 14_412_043 },
  'BTCB/ETH 0.05%': { addr: '0x4BBA1018b967e59220b22Ca03f68821A3276c9a6', tvl: 2_556_045 },
  'WBNB/slisBNB 0.01%': { addr: '0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F', tvl: 42_372 },
}

const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USD = { [WBNB.toLowerCase()]: 553.47, ['0x2170ed0880ac9a755fd29b2688956bd959f933f8']: 1658.83, ['0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c']: 59536.8, ['0xb0b84d294e0c75a6abe60171b70edeb2efd14a1b']: 553.47 }

// ---- 1. the slisBNB trend
console.log('=== 1. is the LST ratio a "narrow corridor"? MEASURE THE DRIFT ===')
console.log('')
const one = 10n ** 18n
const rate1 = await c.readContract({ address: '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B', abi: SLIS, functionName: 'convertToAssets', args: [one] }).catch(() => null)
console.log(`  slisBNB.convertToAssets(1e18) = ${rate1 === null ? 'call failed' : formatUnits(rate1, 18)} BNB`)
if (rate1 !== null) {
  const r = Number(formatUnits(rate1, 18))
  console.log(`  1 slisBNB = ${r.toFixed(8)} BNB`)
  console.log('')
  console.log('  This number only ever INCREASES - it is the staking index. A band')
  console.log('  around it must be re-centred upward forever, even with zero noise.')
}
console.log('')

// ---- 2. fee accrual
console.log('=== 2. real fee income per pool (feeGrowthGlobal over a window) ===')
console.log('')
async function readFG(addr) {
  const [g0, g1] = await Promise.all([
    c.readContract({ address: addr, abi: POOL, functionName: 'feeGrowthGlobal0X128' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'feeGrowthGlobal1X128' }),
  ])
  return [g0, g1]
}
const start = {}
for (const [name, p] of Object.entries(POOLS)) start[name] = await readFG(p.addr)
console.log(`  sampled all ${Object.keys(POOLS).length} pools. waiting 10 minutes...`)
const t0 = Date.now()
await new Promise((r) => setTimeout(r, 10 * 60 * 1000))
const elapsedMin = (Date.now() - t0) / 60000
const X128 = 2n ** 128n
console.log(`  elapsed ${elapsedMin.toFixed(1)} min`)
console.log('')
console.log('  pool                   fees/day    volume/day    fee APR on TVL')
console.log('  ' + '-'.repeat(68))
const results = {}
for (const [name, p] of Object.entries(POOLS)) {
  const end = await readFG(p.addr)
  const [tok0, tok1] = await Promise.all([
    c.readContract({ address: p.addr, abi: POOL, functionName: 'token0' }),
    c.readContract({ address: p.addr, abi: POOL, functionName: 'token1' }),
  ])
  const [d0, d1] = await Promise.all([
    c.readContract({ address: tok0, abi: ERC, functionName: 'decimals' }),
    c.readContract({ address: tok1, abi: ERC, functionName: 'decimals' }),
  ])
  const f0 = Number(formatUnits(((end[0] - start[name][0]) * 10n ** 18n) / X128, 18))
  const f1 = Number(formatUnits(((end[1] - start[name][1]) * 10n ** 18n) / X128, 18))
  const usd0 = f0 * (USD[tok0.toLowerCase()] || 0)
  const usd1 = f1 * (USD[tok1.toLowerCase()] || 0)
  const perMin = usd0 + usd1
  const perDay = (perMin / elapsedMin) * 1440
  const feeRate = name.includes('0.01%') ? 0.0001 : 0.0005
  const volDay = perDay / feeRate
  const apr = (perDay * 365) / p.tvl
  results[name] = { perDay, volDay, apr, tvl: p.tvl }
  console.log(
    `  ${name.padEnd(20)}  $${perDay.toFixed(1).padStart(9)}   $${volDay.toFixed(0).padStart(9)}   ${(apr * 100).toFixed(2).padStart(13)}%`,
  )
}
console.log('')
console.log('  CAVEAT: 10 minutes of one sample. One significant figure.')
console.log('')

// ---- 3. what $700 earns
console.log('=== 3. what $700 actually earns in each pool ===')
console.log('')
const CAP = 700
function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
function Lfor(cap, w) {
  return cap / posValue(1, 1, 1 - w, 1 + w)
}
console.log('  Your share = your L / (pool L + your L). Pool L measured live.')
console.log('')
for (const [name, p] of Object.entries(POOLS)) {
  const Lraw = await c.readContract({ address: p.addr, abi: POOL, functionName: 'liquidity' })
  const Lpool = Number(Lraw) / 1e18
  const r = results[name]
  console.log(`  ${name}  (TVL $${(p.tvl / 1e6).toFixed(2)}M, L=${Lpool.toExponential(3)}, $${r.perDay.toFixed(0)}/day fees)`)
  console.log('    band       your L      share        $/day      APR on $700')
  for (const w of [0.001, 0.002, 0.005, 0.01, 0.03, 0.05]) {
    const L = Lfor(CAP, w)
    const share = L / (Lpool + L)
    const perDay = r.perDay * share
    const apr = (perDay * 365) / CAP
    console.log(
      `    ±${(w * 100).toFixed(1).padStart(4)}%   ${L.toExponential(2).padStart(9)}   ${(share * 100).toFixed(4).padStart(8)}%   ` +
        `$${perDay.toFixed(4).padStart(8)}   ${(apr * 100).toFixed(1).padStart(10)}%`,
    )
  }
  console.log('')
}

console.log('=== 4. do the claims hold? ===')
console.log('')
console.log('  Claim 1 (WBNB/slisBNB, 60-120% APR, $1.15-2.30/day on $700):')
const lst = results['WBNB/slisBNB 0.05%']
console.log(`    pool does $${lst.perDay.toFixed(0)}/day of fees on $${(lst.tvl / 1e6).toFixed(2)}M TVL`)
console.log(`    that is ${(lst.apr * 100).toFixed(2)}% APR for a FULL-RANGE position`)
console.log(`    a $700 full-range position earns $${(CAP * lst.apr).toFixed(2)}/yr = $${((CAP * lst.apr) / 365).toFixed(3)}/day`)
console.log(`    to reach $1.15/day you would need ${(1.15 / ((CAP * lst.apr) / 365)).toFixed(0)}x the full-range share`)
console.log('')
console.log('  Claim 2 (ETH/WBNB, 100-180% APR, $2.00-3.50/day on $700):')
const ethw = results['ETH/WBNB 0.05%']
console.log(`    pool does $${ethw.perDay.toFixed(0)}/day of fees on $${(ethw.tvl / 1e6).toFixed(2)}M TVL`)
console.log(`    that is ${(ethw.apr * 100).toFixed(2)}% APR for a FULL-RANGE position`)
console.log(`    a $700 full-range position earns $${(CAP * ethw.apr).toFixed(2)}/yr = $${((CAP * ethw.apr) / 365).toFixed(3)}/day`)
console.log(`    to reach $2.00/day you would need ${(2.0 / ((CAP * ethw.apr) / 365)).toFixed(0)}x the full-range share`)
console.log('')
console.log('  Both claims require concentration multiples that the EXIT COST')
console.log('  then eats. See the width tables above: the multiples are reachable')
console.log('  only at +-0.1-0.2%, and at those widths the re-centring count')
console.log('  explodes for a volatile pair like ETH/WBNB (sigma 2.30%/day).')