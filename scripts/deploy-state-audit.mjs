#!/usr/bin/env node
/**
 * WHAT IS ACTUALLY DEPLOYED, AND WHAT IS STILL ON THE BENCH.
 *
 * The user asks whether the contracts we wrote but never deployed are worth
 * deploying, and whether they would help. Before answering that I need the
 * deployment state verified on chain rather than recalled:
 *
 *   - does each address have code?
 *   - for the V3 factory, how many pools has it actually created?
 *   - for the one pool it has, is there liquidity?
 *
 * Then the economic question: does owning the exchange help an LP earn fees?
 * Those are different businesses and I want to separate them cleanly.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 1 }) })

const KNOWN = [
  ['SementsulFactory (V2)', '0x6f950C2212754f54Cf4e99EBA6c3F699725B89b6'],
  ['SementsulV3Factory', '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'],
  ['SementsulRouter (V2)', '0x2069336bD5E70c4F359Ff4142a8B072D074cbbe6'],
  ['SementsulV3Router (old)', '0xf98b7f4effb34dae1f785010ecf71ff796e7fdd1'],
  ['SementsulV3Quoter', '0xf05aac8bb52498c59b826e092a7908c60787ccdc'],
  ['SementsulSwapRouter', '0x7e9C223A53Afa8f57374F5AC12773e8CB2405A3e'],
  ['SementsulPoolViewAdapter', '0x9b0c10544604c9b9b26279b4fc6e3fb230927791'],
  ['V3Pool WBNB/USDT 0.05% (own)', '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'],
  ['V2 pair WBNB/SEM', '0x64Dbdff7478fb32A61d8BbA84a29983412FFeb18'],
]

const V3F = parseAbi([
  'function allPoolsLength() view returns (uint256)',
  'function allPools(uint256) view returns (address)',
  'function getPool(address,address,uint24) view returns (address)',
  'function owner() view returns (address)',
  'function feeAmountTickSpacing(uint24) view returns (int24)',
  'function MAX_FEE() view returns (uint24)',
])
const POOL = parseAbi([
  'function liquidity() view returns (uint128)',
  'function fee() view returns (uint24)',
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])
const ERC = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)'])

console.log('=== DOES EACH ADDRESS HAVE CODE? ===')
console.log('')
for (const [name, addr] of KNOWN) {
  const code = await c.getCode({ address: addr })
  const size = code && code !== '0x' ? (code.length - 2) / 2 : 0
  console.log(`  ${size > 0 ? 'LIVE ' : 'EMPTY'}  ${name.padEnd(32)} ${addr}  ${size} bytes`)
}
console.log('')

console.log('=== OUR V3 FACTORY, STATE ===')
console.log('')
const V3FA = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
try {
  const owner = await c.readContract({ address: V3FA, abi: V3F, functionName: 'owner' })
  const maxFee = await c.readContract({ address: V3FA, abi: V3F, functionName: 'MAX_FEE' })
  console.log(`  owner    ${owner}`)
  console.log(`  MAX_FEE  ${maxFee} ppm = ${Number(maxFee) / 10000}%`)
  let len = 0n
  try {
    len = await c.readContract({ address: V3FA, abi: V3F, functionName: 'allPoolsLength' })
  } catch (e) {
    console.log(`  allPoolsLength() not available: ${e.message.slice(0, 60)}`)
  }
  console.log(`  pools created by our factory: ${len}`)
  for (let i = 0n; i < len; i++) {
    const p = await c.readContract({ address: V3FA, abi: V3F, functionName: 'allPools', args: [i] })
    const [liq, fee, slot0] = await Promise.all([
      c.readContract({ address: p, abi: POOL, functionName: 'liquidity' }),
      c.readContract({ address: p, abi: POOL, functionName: 'fee' }),
      c.readContract({ address: p, abi: POOL, functionName: 'slot0' }),
    ])
    console.log(`    pool ${i}: ${p}  fee=${Number(fee) / 10000}%  liquidity=${liq}  tick=${slot0[1]}`)
  }
  // tick spacing table
  console.log('')
  console.log('  our fee tiers:')
  for (const f of [100, 500, 2500, 10000]) {
    try {
      const ts = await c.readContract({ address: V3FA, abi: V3F, functionName: 'feeAmountTickSpacing', args: [f] })
      console.log(`    ${(f / 10000).toString().padStart(5)}%  tickSpacing ${ts}`)
    } catch {}
  }
} catch (e) {
  console.log(`  read failed: ${e.message.slice(0, 100)}`)
}
console.log('')

console.log('=== COMPARE TICK SPACING: OURS vs PANCAKE ===')
console.log('')
console.log('  For the +-0.01% band the question was whether it is even legal.')
console.log('  Pancake 0.01% tier: tickSpacing 1  -> one tick = 0.01%  -> +-0.01% legal')
console.log('  Ours, if tickSpacing is also 1, identical. If ours is 10, then the')
console.log('  narrowest band on OUR pool is +-0.10% and we could not reproduce')
console.log('  the +-0.01% experiment at all.')
console.log('')

console.log('=== THE ONE LIVE POOL WE OWN ===')
console.log('')
const OWN = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const [liq, fee, slot0] = await Promise.all([
  c.readContract({ address: OWN, abi: POOL, functionName: 'liquidity' }),
  c.readContract({ address: OWN, abi: POOL, functionName: 'fee' }),
  c.readContract({ address: OWN, abi: POOL, functionName: 'slot0' }),
])
console.log(`  address    ${OWN}`)
console.log(`  fee        ${Number(fee) / 10000}%`)
console.log(`  liquidity  ${liq}   ${liq === 0n ? '<- EMPTY, no position at all' : ''}`)
console.log(`  tick       ${slot0[1]}`)
console.log('')
console.log('  This pool is the one that took the 21-swap burst and now holds')
console.log('  nothing. Its feeGrowthGlobal keeps whatever it earned ($0.28 at')
console.log('  0.05%). Nobody can earn from it until someone deposits liquidity,')
console.log('  and nobody will deposit liquidity until someone trades on it.')
console.log('  That circularity is the entire problem with owning an exchange.')
console.log('')

console.log('=== THE ECONOMIC SEPARATION ===')
console.log('')
console.log('  Two completely different businesses, and the user is asking about')
console.log('  the second while quoting numbers from the first:')
console.log('')
console.log('  1. LP on an EXISTING pool (Pancake WBNB/slisBNB)')
console.log('     You earn 0.01% of volume that OTHER people bring, because')
console.log('     2.8M of TVL and Pancake routing already send flow there.')
console.log('     Income = pool_fees x your_share. Measured: $1.41-109/day pool.')
console.log('     Ceiling on $700: $23.02/month.')
console.log('')
console.log('  2. OWN the exchange (our factory)')
console.log('     You earn 0.01% of volume YOU attract. With no volume, that is $0.')
console.log('     Owning the venue does not create flow. It captures flow if it')
console.log('     exists. On a fresh factory with one empty pool, it does not exist.')
console.log('     Deploying our contracts adds ZERO to the $23.02/month quote.')
console.log('')

console.log('=== SO WHAT WOULD OUR CONTRACTS ACTUALLY BUY? ===')
console.log('')
console.log('  Real, non-monetary or indirect benefits:')
console.log('    - a venue where the fee tiers and hook behaviour are ours')
console.log('    - the dynamic-fee experiment (proved broken, see below)')
console.log('    - ArbVault, which can capture spread BETWEEN venues')
console.log('')
console.log('  Costs and problems already measured:')
console.log('    - factory margin 59 bytes, so no room for another fix')
console.log('    - _effectiveFee keys on amountIn/liquidity, has no price info,')
console.log('      max boost covers 0.102% of a move that needs 2.075%')
console.log('    - reversalPenaltyK = 0, the anti-JIT mechanism is disabled')
console.log('    - SementsulSwapRouter _limit() has a sell-direction bug')
console.log('    - deploying costs 0.00658 BNB; admin holds 0.000264 BNB')
console.log('')

console.log('=== IS THERE ANY VERSION OF THIS THAT HELPS THE ±0.01% IDEA? ===')
console.log('')
console.log('  The ±0.01% plan needs three things, none of which our contracts fix:')
console.log('')
console.log('    a) VOLUME at that tick. Ours would have to be attracted from')
console.log('       scratch. Pancake already has $2.8M of it. Deploying our own')
console.log('       pool to run a one-tick strategy means competing with $2.8M')
console.log('       of depth using $700. We lose every route.')
console.log('')
console.log('    b) A RIGID PEG. On-chain code cannot make slisBNB track BNB')
console.log('       more tightly. That is a property of Lista the protocol.')
console.log('')
console.log('    c) LOW LATENCY RE-CENTRING. This is the only place our own code')
console.log('       could help - an auto-rebalancer contract. But at ±0.01% the')
console.log('       re-centre count is 300-146000 per year depending on peg noise,')
console.log('       and gas at 400/day exceeds the ceiling income.')
console.log('')
console.log('  CONCLUSION: our contracts do not improve the ±0.01% result.')
console.log('  They are a different project (owning a DEX) that is worth doing for')
console.log('  its own reasons, not as a yield enhancement.')
console.log('')

console.log('=== ONE THING THAT GENUINELY WOULD HELP ===')
console.log('')
console.log('  The only unmeasured number standing between us and a decision is the')
console.log('  PEG NOISE of WBNB/slisBNB. Everything in the last four answers swings')
console.log('  on it: at 0.02%/day ±0.01% gives $23/mo, at 0.05%/day it gives -$27/mo.')
console.log('')
console.log('  Measuring it needs the pool swap history, and getLogs is blocked on')
console.log('  every public RPC tested. But there IS a route that does not need logs:')
console.log('  read slot0().tick at a series of recent blocks via eth_call and')
console.log('  reconstruct the tick path. No logs, no archive state needed.')
console.log('')
console.log('  That is worth doing before deploying anything.')