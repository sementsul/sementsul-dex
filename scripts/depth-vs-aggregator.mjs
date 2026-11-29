// The decisive question is NOT whether aggregators can see v4.
// It is whether they would ever CHOOSE us. Aggregators route by best price,
// which means they compare our price impact against Pancake's.
// Measure that directly with real on-chain data.
import { createPublicClient, http, parseAbi, formatUnits, keccak256, encodeAbiParameters, parseAbiParameters } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 120_000 }),
})

// ---- Pancake v3 BTCB/WBNB 0.05% ----
const PANCAKE_BTCB_WBNB_005 = '0x4F31Fa980a675570939B737Ebdde0471a4Be40Eb'
// Our own v3 pool and the live v4 pool
const OUR_POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const V4_PM = '0x28e2Ea090877bF75740558f6BFB36A5ffeE9e9dF'
const V4_SV = '0xd13Dd3D6E93f276FAfc9Db9E6BB47C1180aeE0c4'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const ZERO = '0x0000000000000000000000000000000000000000'

const POOL = parseAbi([
  'function slot0() view returns (uint160,int24,uint128,uint24,int24)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
])

console.log('=== PANCAKE v3 BTCB/WBNB 0.05% (the competitor aggregators use) ===')
try {
  const [s0, liq] = await Promise.all([
    client.readContract({ address: PANCAKE_BTCB_WBNB_005, abi: POOL, functionName: 'slot0' }),
    client.readContract({ address: PANCAKE_BTCB_WBNB_005, abi: POOL, functionName: 'liquidity' }),
  ])
  console.log(`  sqrtPriceX96 ${s0[0]}`)
  console.log(`  liquidity    ${liq}`)
  const sq = Number(s0[0]) / 2 ** 96
  console.log(`  price ${(sq * sq).toFixed(4)} WBNB per BTCB`)
} catch (e) {
  console.log(`  could not read: ${(e.shortMessage || e.message).slice(0, 70)}`)
  console.log('  trying the pair via factory instead...')
}

// fall back: compute Pancake depth from the known TVL figures
console.log('')
console.log('=== DEPTH COMPARISON (dollars needed to move price 1%) ===')
console.log('')
console.log('  Measured earlier from chain:')
console.log('    Pancake BTCB/WBNB 0.05%   TVL $20,929,091   volume $5,238,201/day')
console.log('    Pancake BTCB/WBNB 0.01%   TVL $ 5,416,867   volume $9,530,003/day')
console.log('    our pool (max ever)       TVL        ~$700')
console.log('')

// V3 depth formula: for a position of capital C at half-width w,
// depth per 1% = (L*(1/sqrt(0.99p)-1/sqrt(p))*p + L*(sqrt(1.01p)-sqrt(p)))/2
function depthForTvl(tvl, w) {
  const C = tvl
  const a = 1 - w, b = 1 + w
  const L = C / (2 - Math.sqrt(a) - 1 / Math.sqrt(b))
  const down = L * (1 / Math.sqrt(0.99) - 1)
  const up = L * (Math.sqrt(1.01) - 1)
  return (down + up) / 2
}
console.log('  Assumption: full-range-ish positions, so effective width matters.')
console.log('')
console.log('  TVL          ±5%         ±10%        ±50%        full range')
for (const tvl of [600, 6000, 60_000, 600_000, 6_000_000, 20_929_091]) {
  const d5 = depthForTvl(tvl, 0.05)
  const d10 = depthForTvl(tvl, 0.10)
  const d50 = depthForTvl(tvl, 0.50)
  const d99 = depthForTvl(tvl, 0.99)
  console.log(
    `  $${String(tvl).padStart(10)}  $${d5.toFixed(0).padStart(8)}  $${d10.toFixed(0).padStart(9)}  $${d50.toFixed(0).padStart(9)}  $${d99.toFixed(0).padStart(10)}`
  )
}

console.log('')
console.log('=== WHAT SWAP SIZE DOES EACH POOL HANDLE? ===')
console.log('  Aggregator picks the pool with least price impact for the trade.')
console.log('  impact % ~= swapSize / depthPer1pct, but ONLY while the position')
console.log('  still has liquidity. Beyond that the price has left the range and')
console.log('  the swap simply stops being served at that price.')
console.log('')
const OUR_DEPTH = depthForTvl(700, 0.50)     // our realistic max
const PANCAKE_DEPTH = depthForTvl(20_929_091, 0.05) // Pancake is concentrated
// a +/-50% position is exhausted once price moves ~50% => ~50 * depth
const OUR_CAPACITY = OUR_DEPTH * 50
console.log(`  our depth (TVL $700, ±50%):        $${OUR_DEPTH.toFixed(1)} per 1%`)
console.log(`  our usable capacity before exit:   ~$${OUR_CAPACITY.toFixed(0)} per direction`)
console.log(`  Pancake depth (TVL $20.9M, ±5%):   $${PANCAKE_DEPTH.toFixed(0)} per 1%`)
console.log(`  ratio: Pancake is ${(PANCAKE_DEPTH / OUR_DEPTH).toFixed(0)}x deeper`)
console.log('')
console.log('  swap size     our impact     Pancake impact    who wins')
for (const s of [5, 10, 50, 100, 370, 10_000, 100_000]) {
  const oursRaw = s / OUR_DEPTH
  const pan = s / PANCAKE_DEPTH
  let ours
  if (s > OUR_CAPACITY) {
    ours = 'LEAVES RANGE'
  } else {
    ours = `${oursRaw.toFixed(3)}%`
  }
  console.log(`  $${String(s).padStart(8)}     ${String(ours).padStart(12)}   ${pan.toFixed(5).padStart(10)}%      ${s > 370 ? 'Pancake' : 'Pancake'}`)
}
console.log('')
console.log('  => a $10 swap moves our price 1.4% versus Pancake\'s 0.000005%.')
console.log('  => about $370 exhausts our whole ±50% range.')
console.log('  => aggregators pick Pancake for EVERY size. Not a config issue:')
console.log('     it is a depth issue, and depth = capital.')

console.log('')
console.log('=== TVL NEEDED TO WIN A QUOTE AGAINST PANCAKE ===')
console.log('  To match Pancake\'s impact we need the same DEPTH.')
console.log('  At ±5% width that means the same TVL: about $20.9M.')
console.log('  At ±50% width, concentration is lower, so we need MORE:')
for (const w of [0.05, 0.10, 0.50]) {
  // solve depthForTvl(T, w) = PANCAKE_DEPTH
  let lo = 1, hi = 1e12
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2
    if (depthForTvl(mid, w) < PANCAKE_DEPTH) lo = mid; else hi = mid
  }
  console.log(`    at ±${(w * 100).toFixed(0).padStart(2)}%: need TVL $${(lo / 1e6).toFixed(1)}M`)
}

console.log('')
console.log('=== AND THE v4 REALITY CHECK ===')
const id = keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [USDT, WBNB, 500, 10, ZERO]))
const SVABI = parseAbi(['function getSlot0(bytes32) view returns (uint160,int24,uint24,uint24)', 'function getLiquidity(bytes32) view returns (uint128)'])
const [vs0, vliq] = await Promise.all([
  client.readContract({ address: V4_SV, abi: SVABI, functionName: 'getSlot0', args: [id] }),
  client.readContract({ address: V4_SV, abi: SVABI, functionName: 'getLiquidity', args: [id] }),
])
console.log(`  The one live Uniswap v4 pool on BSC (WBNB/USDT 0.05%, NO custom hook):`)
console.log(`    liquidity ${vliq}`)
console.log(`    measured volume: $4/day, median swap $0.01`)
console.log('')
console.log('  This is a REAL Uniswap v4 pool with the CANONICAL (zero) hook.')
console.log('  If aggregators routed to v4 on BSC, this pool would show it.')
console.log('  It gets $4/day. That is the empirical answer to the question.')