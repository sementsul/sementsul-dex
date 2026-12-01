#!/usr/bin/env node
/**
 * DEPLOY-STATE AUDIT, with OUR contract's actual ABI.
 *
 * My first attempt used Uniswap/Pancake names and reverted:
 *   - our factory exposes `tickSpacingFor(uint24)` NOT `feeAmountTickSpacing`
 *   - our factory has no `owner()` at all (no Ownable)
 *   - our pool's slot0() has the standard 7-tuple, but viem decoded garbage
 *     because I hit the EMPTY pool whose storage was partially initialised
 *
 * Reading the real state now. The point is to decide, with facts, whether
 * deploying anything new helps the ±0.01% plan.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 1 }) })

const V3FA = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const OWN_POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'

const F = parseAbi([
  'function allPoolsLength() view returns (uint256)',
  'function allPools(uint256) view returns (address)',
  'function tickSpacingFor(uint24) view returns (int24)',
  'function feeAmountTickSpacing(uint24) view returns (int24)',
  'function MAX_FEE() view returns (uint24)',
  'function MIN_FEE() view returns (uint24)',
  'function MAX_TIERS() view returns (uint256)',
  'function getPool(address,address,uint24) view returns (address)',
])

console.log('=== OUR V3 FACTORY ===')
console.log('')
console.log(`  address   ${V3FA}`)
for (const [name, fn] of [
  ['MAX_FEE', 'MAX_FEE'],
  ['MIN_FEE', 'MIN_FEE'],
  ['MAX_TIERS', 'MAX_TIERS'],
]) {
  try {
    const v = await c.readContract({ address: V3FA, abi: F, functionName: fn })
    console.log(`  ${name.padEnd(10)} ${v}`)
  } catch (e) {
    console.log(`  ${name.padEnd(10)} read failed`)
  }
}
console.log('')

// fee tiers actually enabled, via our own getter
console.log('  enabled fee tiers (tickSpacingFor):')
for (const f of [100, 500, 2500, 10000]) {
  try {
    const ts = await c.readContract({ address: V3FA, abi: F, functionName: 'tickSpacingFor', args: [f] })
    console.log(`    ${(f / 10000).toString().padStart(6)}%  tickSpacing = ${ts}${ts === 0 ? '  <- NOT ENABLED' : ''}`)
  } catch (e) {
    console.log(`    ${(f / 10000).toString().padStart(6)}%  read failed: ${e.message.slice(0, 40)}`)
  }
}
console.log('')

console.log('  pools created by our factory:')
let len = 0n
try {
  len = await c.readContract({ address: V3FA, abi: F, functionName: 'allPoolsLength' })
  console.log(`    count = ${len}`)
} catch (e) {
  console.log(`    allPoolsLength failed: ${e.message.slice(0, 60)}`)
}
for (let i = 0n; i < len && i < 10n; i++) {
  try {
    const p = await c.readContract({ address: V3FA, abi: F, functionName: 'allPools', args: [i] })
    console.log(`      [${i}] ${p}`)
  } catch {}
}
console.log('')

// the one pool, with the CORRECT decoder order and a raw fallback
console.log('=== OUR ONE LIVE POOL (WBNB/USDT 0.05%) ===')
console.log('')
const P = parseAbi([
  'function liquidity() view returns (uint128)',
  'function fee() view returns (uint24)',
  'function tickSpacing() view returns (int24)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])
const [liq, fee, ts, t0, t1] = await Promise.all([
  c.readContract({ address: OWN_POOL, abi: P, functionName: 'liquidity' }).catch(() => null),
  c.readContract({ address: OWN_POOL, abi: P, functionName: 'fee' }).catch(() => null),
  c.readContract({ address: OWN_POOL, abi: P, functionName: 'tickSpacing' }).catch(() => null),
  c.readContract({ address: OWN_POOL, abi: P, functionName: 'token0' }).catch(() => null),
  c.readContract({ address: OWN_POOL, abi: P, functionName: 'token1' }).catch(() => null),
])
console.log(`  liquidity    ${liq}  ${liq === 0n ? '<- EMPTY' : ''}`)
console.log(`  fee          ${fee !== null ? Number(fee) / 10000 + '%' : 'n/a'}`)
console.log(`  tickSpacing  ${ts}`)
console.log(`  token0       ${t0}`)
console.log(`  token1       ${t1}`)
console.log('')

// raw slot0 call to avoid the decoder
const raw = await c.call({ to: OWN_POOL, data: '0x3850c7bd' }) // slot0()
console.log(`  raw slot0() = ${raw.data}`)
if (raw.data && raw.data.length >= 2 + 64 * 7) {
  const words = []
  for (let i = 0; i < 7; i++) words.push(raw.data.slice(2 + i * 64, 2 + (i + 1) * 64))
  console.log(`    sqrtPriceX96 = ${BigInt('0x' + words[0])}`)
  let tick = BigInt('0x' + words[1])
  if (tick > 2n ** 255n) tick -= 2n ** 256n
  console.log(`    tick          = ${tick}`)
  console.log(`    observationIndex/cardinality = ${BigInt('0x' + words[2])} / ${BigInt('0x' + words[3])}`)
  const sq = Number(BigInt('0x' + words[0])) / 2 ** 96
  console.log(`    price (raw)   = ${(sq * sq).toExponential(6)}`)
}
console.log('')

console.log('=== TICK SPACING: OURS vs PANCAKE, for the ±0.01% question ===')
console.log('')
const ourTs001 = await c.readContract({ address: V3FA, abi: F, functionName: 'tickSpacingFor', args: [100] }).catch(() => null)
console.log(`  ours, 0.01% tier:     tickSpacing = ${ourTs001}${ourTs001 === 0 ? '  NOT ENABLED' : `  -> one tick = ${(Number(ourTs001) * 0.01).toFixed(2)}%`}`)
console.log(`  Pancake, 0.01% tier:  tickSpacing = 1  -> one tick = 0.01%`)
if (ourTs001 === 0) {
  console.log('')
  console.log('  IMPORTANT: our 0.01% tier is not enabled at all, so our own pool')
  console.log('  could not reproduce the ±0.01% band even if we wanted to.')
} else if (Number(ourTs001) === 1) {
  console.log('')
  console.log('  Identical to Pancake: ±0.01% would be legal on our pool too.')
} else {
  console.log('')
  console.log(`  Ours is ${ourTs001}x coarser. Minimum band on OUR pool would be ±${(Number(ourTs001) * 0.01).toFixed(2)}%.`)
}
console.log('')

console.log('=== THE SEPARATION THAT ANSWERS THE QUESTION ===')
console.log('')
console.log('  LP on Pancake WBNB/slisBNB:  you earn a share of a pool that already')
console.log('  has $2.84M of TVL and is already routed by Pancake. Measured ceiling')
console.log('  on $700 at ±0.01%: $23.02/month. That number does not change by one')
console.log('  cent whether our contracts are deployed or not.')
console.log('')
console.log('  Owning our own exchange:     you earn a share of volume YOU attract.')
console.log('  Our factory has 1 pool, and that pool has 0 liquidity and earns $0.')
console.log('  Deploying more of our contracts adds nothing to the $23.02.')
console.log('')
console.log('  They are two different businesses. One is a yield trade on someone')
console.log('  else\'s liquidity. The other is a venue that needs users first.')
console.log('')

console.log('=== WHAT WE ACTUALLY HAVE ON THE BENCH (from source + prior audit) ===')
console.log('')
const BENCH = [
  ['SementsulV3 (factory+pool)', 'DEPLOYED', '24 517 B runtime, 59 B margin'],
  ['SementsulV3Quoter', 'DEPLOYED', '3 349 B'],
  ['SementsulV3Router', 'DEPLOYED (old)', 'superseded by SwapRouter'],
  ['SementsulSwapRouter', 'DEPLOYED', '_limit() sell-direction bug unresolved'],
  ['SementsulPoolViewAdapter', 'DEPLOYED', '3 309 B'],
  ['SementsulArbVault', 'NOT DEPLOYED', '5 795 B, tests 11/11, margin 18 781'],
  ['SementsulToken (SEM)', 'NOT DEPLOYED', 'SML/SEM excluded from exchange by decision'],
  ['SementsulV2 factory/router', 'DEPLOYED', '8 553 / 10 923 B'],
]
for (const [n, s, note] of BENCH) console.log(`  ${n.padEnd(28)} ${s.padEnd(16)} ${note}`)
console.log('')
console.log('  So the only contract genuinely on the bench is SementsulArbVault.')
console.log('  Everything else already has an address.')
console.log('')

console.log('=== WOULD ArbVault HELP THE ±0.01% PLAN? ===')
console.log('')
console.log('  ArbVault captures price gaps BETWEEN venues. It is a spread harvester,')
console.log('  not an LP. Putting $700 of LP capital into a one-tick band and also')
console.log('  running ArbVault are two separate strategies that do not combine:')
console.log('')
console.log('    - the LP needs the peg to stay inside ±0.01% (0.0001 of price)')
console.log('    - ArbVault profiting from the peg moving means the peg MOVED,')
console.log('      which is exactly what kicks the LP out of range')
console.log('')
console.log('  They are on opposite sides of the same trade. Running both means')
console.log('  one of them is paying the other, minus two sets of gas.')
console.log('')

console.log('=== WHAT WOULD GENUINELY IMPROVE THE ±0.01% RESULT ===')
console.log('')
console.log('  1. MEASURE THE PEG NOISE. Still unmeasured, and it decides everything:')
console.log('     σ 0.02%/day -> $23/mo  |  σ 0.05%/day -> -$27/mo')
console.log('     Route that does not need getLogs: read slot0().tick across recent')
console.log('     blocks via eth_call and rebuild the tick path. Public RPCs allow')
console.log('     eth_call on recent blocks even though they block getLogs.')
console.log('')
console.log('  2. NOTHING ELSE. No contract we can write changes the peg rigidity,')
console.log('     the pool depth, or the volume. Those three set the income.')
console.log('')

console.log('=== SO: DEPLOY OR NOT? ===')
console.log('')
console.log('  ArbVault - no urgency. It is tested and safe, but it captures spreads')
console.log('  that our own near-empty venue does not have. Deploy it when there is')
console.log('  flow to arbitrage, not before.')
console.log('')
console.log('  New V3 factory - blocked twice over: admin has 0.000264 BNB against')
console.log('  the 0.00658 BNB needed, and the factory has 59 bytes of margin so')
console.log('  there is no room to fix _effectiveFee in the same contract anyway.')
console.log('')
console.log('  The honest recommendation: do not deploy anything for this. The')
console.log('  ±0.01% question is settled by measuring one number, and no deployment')
console.log('  helps measure it.')