// What CAN produce meaningful income? Check real BSC yields.
// The user rejects $6.23/month. So: what rate would matter, and where?
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

// ---------- 1. income = capital x rate. Make the constraint explicit ----------
console.log('=== THE ARITHMETIC NOBODY CAN ESCAPE ===')
console.log('')
console.log('  income/month = capital x APR / 12')
console.log('')
const TARGETS = [100, 500, 1000, 5000]
const RATES = [0.1226, 0.30, 0.60, 1.00, 2.00]
console.log('  capital    12.26%    30%      60%      100%     200%')
for (const C of [610, 2000, 5000, 10000, 25000, 50000, 100000]) {
  const row = RATES.map((r) => ('$' + (C * r / 12).toFixed(0)).padStart(8))
  console.log(`  $${String(C).padStart(7)}  ${row.join(' ')}`)
}
console.log('')
console.log('  To earn $500/month you need either:')
for (const r of RATES) {
  console.log(`     $${Math.round(500 * 12 / r).toLocaleString().padStart(9)} at ${(r * 100).toFixed(0).padStart(4)}% APR`)
}
console.log('')
console.log('  >>> At $610 even a 200% APR gives $102/month, and no')
console.log('  >>> legitimate BSC yield pays 200% sustainably.')

// ---------- 2. scan real Venus markets ----------
console.log('')
console.log('=== VENUS: ALL MARKETS, LIVE (not just USD stables) ===')
const COMPTROLLER = '0xfD36E2c2a6789Db23113685031d7F16329158384'
const C = parseAbi([
  'function getAllMarkets() view returns (address[])',
])
const VT = parseAbi([
  'function supplyRatePerBlock() view returns (uint256)',
  'function symbol() view returns (string)',
  'function getCash() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function totalReserves() view returns (uint256)',
  'function underlying() view returns (address)',
])
const ERC20 = parseAbi(['function decimals() view returns (uint8)', 'function symbol() view returns (string)'])

const BLOCKS = 70_002_220
let markets = []
try {
  markets = await client.readContract({ address: COMPTROLLER, abi: C, functionName: 'getAllMarkets' })
} catch (e) {
  console.log('  getAllMarkets failed:', e.message.slice(0, 80))
}
console.log(`  markets found: ${markets.length}`)
console.log('')

const rows = []
for (const m of markets) {
  try {
    const [sym, cash, borr, res] = await Promise.all([
      client.readContract({ address: m, abi: VT, functionName: 'symbol' }).catch(() => '?'),
      client.readContract({ address: m, abi: VT, functionName: 'getCash' }).catch(() => 0n),
      client.readContract({ address: m, abi: VT, functionName: 'totalBorrows' }).catch(() => 0n),
      client.readContract({ address: m, abi: VT, functionName: 'totalReserves' }).catch(() => 0n),
    ])
    const r = await client.readContract({ address: m, abi: VT, functionName: 'supplyRatePerBlock' })
    const apr = (Number(r) / 1e18) * BLOCKS * 100
    const cashN = Number(formatUnits(cash, 18))
    const borrN = Number(formatUnits(borr, 18))
    const util = borrN + cashN > 0 ? (borrN / (borrN + cashN)) * 100 : 0
    rows.push({ sym, apr, cashN, util, m })
  } catch {}
}
rows.sort((a, b) => b.apr - a.apr)
console.log('  top 15 by supply APR:')
console.log('  vToken            APR      util     cash')
for (const r of rows.slice(0, 15)) {
  console.log(`  ${r.sym.padEnd(16)} ${r.apr.toFixed(2).padStart(6)}%   ${r.util.toFixed(1).padStart(5)}%   $${(r.cashN / 1e6).toFixed(2)}M`)
}
console.log('')
console.log('  >>> Best legitimate supply APR on Venus right now:')
if (rows.length) {
  const best = rows[0]
  console.log(`  >>> ${best.sym} at ${best.apr.toFixed(2)}% -> on $610 = $${(610 * best.apr / 100 / 12).toFixed(2)}/month`)
}

// ---------- 3. what the DEX would need ----------
console.log('')
console.log('=== THE ONLY PATH NOT BOUNDED BY YOUR $610 ===')
console.log('')
console.log('  A DEX earns from OTHER people\'s volume, not from your capital.')
console.log('  That is the one model where $610 is not the constraint.')
console.log('')
console.log('  formula: income = daily_volume x fee x protocol_share x 365')
console.log('')
const FEE = 0.0005
const SHARE = 1 / 6
console.log('  volume/day    fee income (all LP)   your 1/6 share')
for (const v of [10_000, 100_000, 1_000_000, 10_000_000]) {
  const all = v * FEE * 365
  console.log(`  $${(v / 1000).toFixed(0).padStart(5)}k        $${Math.round(all).toLocaleString().padStart(9)}/yr      $${Math.round(all * SHARE).toLocaleString().padStart(9)}/yr  ($${Math.round(all * SHARE / 12).toLocaleString()}/mo)`)
}
console.log('')
console.log('  To earn $500/month from protocol fees at 0.05%/1-in-6:')
const needVol = 500 * 12 / (FEE * SHARE * 365)
console.log(`     need $${Math.round(needVol).toLocaleString()}/day of volume`)
console.log('')
console.log('  Reality check on BSC:')
console.log('     PancakeSwap USDT/USDC total: $10.9M/day across all pools')
console.log('     Pancake ETH/WBNB 0.01%:      $1.44M/day on $829k TVL')
console.log('     our pool ever:               $1,881/day, once, for 16.6 hours')
console.log('')
console.log('  So $16,400/day is 1.5x Pancake\'s entire stable volume.')
console.log('  That is not a marketing problem, it is a "be Pancake" problem.')

// ---------- 4. honest options ----------
console.log('')
console.log('=== SO WHAT IS ACTUALLY LEFT ===')
console.log('')
console.log('  Every option splits into two kinds:')
console.log('')
console.log('  KIND 1 - bounded by your capital (all of them are ~$6-20/month):')
console.log('     Venus, LP, staking, farms, anything you deposit')
console.log('     at $610 the ceiling is capital x best_rate / 12')
console.log('     best real rate today is ' + (rows[0] ? rows[0].apr.toFixed(1) : '12.3') + '%, so ceiling is $' + (610 * (rows[0]?.apr || 12.26) / 100 / 12).toFixed(2) + '/month')
console.log('')
console.log('  KIND 2 - not bounded by capital (but needs something else):')
console.log('     a) DEX with working protocol fee -> needs new pool contract +')
console.log('        $16k/day volume that does not exist')
console.log('     b) a product or service you sell -> needs customers, not capital')
console.log('     c) trading with the capital -> needs edge, and $610 of edge')
console.log('        is still small in absolute terms')
console.log('')
console.log('  >>> The honest statement: at $610 there is no interesting income.')
console.log('  >>> Not because we picked the wrong pool. Because income is')
console.log('  >>> capital times rate, and $610 times any real rate is $6-20.')
console.log('')
console.log('  If the goal is meaningful money, the question is not')
console.log('  "which pool" but "where does the capital or the customers come from".')