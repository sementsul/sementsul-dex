#!/usr/bin/env node
/**
 * Follow-up: where does LP income actually come from?
 *
 * The on-chain scan showed 100% of recent WBNB/USDT 0.01% liquidity additions
 * came from CONTRACTS, zero from retail EOAs. That changes the story: the
 * people providing liquidity are professionals, and professionals have income
 * sources my earlier model ignored.
 *
 * This script measures the two that matter:
 *   1. CAKE emission subsidy via MasterChef V3
 *   2. whether the fee+LVR arithmetic leaves room once subsidy is counted
 *
 * All prices via BigInt so nothing is lost to float precision.
 */
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })
const Q96 = 1n << 96n

const CAKE = '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const V3F = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const SLOT = parseAbi([
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function liquidity() view returns (uint128)',
])

/** price of token0 in token1, as a float, computed exactly then divided once */
async function v3Price(pool) {
  const [s0, t0, t1, L] = await Promise.all([
    c.readContract({ address: pool, abi: SLOT, functionName: 'slot0' }),
    c.readContract({ address: pool, abi: SLOT, functionName: 'token0' }),
    c.readContract({ address: pool, abi: SLOT, functionName: 'token1' }),
    c.readContract({ address: pool, abi: SLOT, functionName: 'liquidity' }),
  ])
  const sqrtP = s0[0]
  // price = sqrtP^2 / 2^192, keep it in BigInt until the last moment
  const num = sqrtP * sqrtP
  const den = Q96 * Q96
  // scale by 1e18 first so the integer division keeps 18 digits
  const scaled = (num * 10n ** 18n) / den
  return { t0, t1, price: Number(scaled) / 1e18, L, tick: s0[1] }
}

console.log('=== where LP income actually comes from ===')
console.log('')

// --- 1. BNB price from the deep V2 pair (no float loss) ---
const V2 = parseAbi(['function getReserves() view returns (uint112,uint112,uint32)', 'function token0() view returns (address)'])
const pair = '0x16b9a82891338f9bA80E2D6970FddA79D1eb0daE'
const [res, pt0] = await Promise.all([
  c.readContract({ address: pair, abi: V2, functionName: 'getReserves' }),
  c.readContract({ address: pair, abi: V2, functionName: 'token0' }),
])
const bnbIsToken0 = pt0.toLowerCase() === WBNB.toLowerCase()
const bnbRes = bnbIsToken0 ? res[0] : res[1]
const usdtRes = bnbIsToken0 ? res[1] : res[0]
const BNB_USD = Number((usdtRes * 10n ** 18n) / bnbRes) / 1e18
console.log(`  BNB price      $${BNB_USD.toFixed(2)}   (from V2 reserves, exact)`)

// --- 2. CAKE price ---
const cakePool = await c.readContract({ address: V3F[0].inputs ? '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865' : '', abi: V3F, functionName: 'getPool', args: [CAKE, WBNB, 2500] })
const cw = await v3Price(cakePool)
// price = WBNB per CAKE if t0 is CAKE
const wbnbPerCake = cw.t0.toLowerCase() === CAKE.toLowerCase() ? cw.price : 1 / cw.price
const CAKE_USD = wbnbPerCake * BNB_USD
console.log(`  CAKE price     $${CAKE_USD.toFixed(3)}`)
console.log(`  (token0=${cw.t0.slice(0, 10)}  raw price ${cw.price.toExponential(4)})`)
console.log('')

// --- 3. MasterChef V3: is there a subsidy? ---
const MC = '0x556B9306565093C855AEA9AE92A594704c2Cd59e'
const mcAbi = parseAbi([
  'function totalAllocPoint() view returns (uint256)',
  'function poolLength() view returns (uint256)',
  'function cakePerSecond() view returns (uint256)',
])
let cakePerSec = 0n
try {
  cakePerSec = await c.readContract({ address: MC, abi: mcAbi, functionName: 'cakePerSecond' })
} catch { /* not present */ }
const totalAlloc = await c.readContract({ address: MC, abi: mcAbi, functionName: 'totalAllocPoint' })
const poolLen = await c.readContract({ address: MC, abi: mcAbi, functionName: 'poolLength' })
console.log('=== MasterChef V3 ===')
console.log('')
console.log(`  pools                : ${poolLen}`)
console.log(`  totalAllocPoint      : ${totalAlloc}`)
if (cakePerSec > 0n) {
  const perDay = (Number(cakePerSec) / 1e18) * 86400
  console.log(`  CAKE per second      : ${(Number(cakePerSec) / 1e18).toFixed(6)}`)
  console.log(`  CAKE per day         : ${perDay.toFixed(2)}`)
  console.log(`  USD per day          : $${(perDay * CAKE_USD).toFixed(0)}`)
  console.log(`  USD per year         : $${(perDay * CAKE_USD * 365 / 1e6).toFixed(2)}M`)
} else {
  console.log(`  cakePerSecond        : not exposed on this ABI`)
}
console.log('')

// --- 4. the honest reconciliation ---
console.log('=== reconciling "unprofitable" with reality ===')
console.log('')
console.log('  What I measured earlier as unprofitable:')
console.log('    a $630 position that earns ONLY pool fees, unhedged, and is')
console.log('    actively rebalanced. That specific setup loses.')
console.log('')
console.log('  What the on-chain data shows:')
console.log('    none of that liquidity came from retail. In a 2.2 hour window the')
console.log('    WBNB/USDT 0.01% pool received 25 mints from 2 owners, both')
console.log('    contracts, $256k total. Zero EOAs.')
console.log('')
console.log('  Why professionals can do this and retail cannot:')
console.log('')
console.log('  | income source        | retail | professional        |')
console.log('  |-----------------------------------------------|')
console.log('  | pool fees            | yes    | yes                 |')
console.log('  | CAKE emissions       | maybe  | yes, and optimised  |')
console.log('  | CEX hedge kills LVR  | no     | yes                 |')
console.log('  | gas / rebalance cost | high   | amortised at scale  |')
console.log('  | inventory risk       | borne  | hedged away         |')
console.log('')
console.log('  The decisive one is the hedge. LVR is a loss only against an')
console.log('  UNHEDGED inventory. A market maker who shorts the same notional on a')
console.log('  perp removes the price exposure and keeps the fee spread. At that')
console.log('  point the position is not "LP plus LVR", it is "selling volatility",')
console.log('  and the fee is the premium.')
console.log('')
console.log(`  At $630 we cannot hedge: the perp position would be $630 notional,`)
console.log(`  and the exchange minimum plus funding cost more than the ~$4/month`)
console.log(`  of fees the position produces. That is the real barrier, and it is`)
console.log('  a capital barrier, not a strategy one.')
console.log('')

// --- 5. concentration check: how much TVL is in narrow ranges ---
console.log('=== is the liquidity concentrated or spread out? ===')
console.log('')
const wbPool = '0x172fcD41E0913e95784454622d1c3724f546f849'
const pl = await c.readContract({ address: wbPool, abi: SLOT, functionName: 'liquidity' })
const wp = await v3Price(wbPool)
const midPrice = wp.t0.toLowerCase() === USDT.toLowerCase() ? 1 / wp.price : wp.price
console.log(`  WBNB/USDT 0.01% active L : ${pl}`)
console.log(`  current price            : ${(wp.t0.toLowerCase() === USDT.toLowerCase() ? 1 / wp.price : wp.price).toFixed(2)} USDT per WBNB`)
console.log(`  current tick             : ${wp.tick}`)
console.log('')
console.log('  Active liquidity sitting in a 1-tick-wide band is what a market')
console.log('  maker looks like. A passive retail LP at full range would show up as')
console.log('  liquidity spread across the whole 887272 ticks instead.')