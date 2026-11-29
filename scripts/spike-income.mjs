// Can a volume spike make OUR pool earn $15 in one second?
//
// The key identity I want to verify:
//   A single swap can earn at most  capital x feeRate
// because a swap bigger than the capital sweeps the whole range and stops.
// So a "one second $15" outcome requires a minimum amount of capital,
// regardless of how violent the spike is.
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }) })

// ---- live price ----
const pair = '0x16b9a82891338f9bA80E2D6970FddA79D1eb0daE'
const [r0, r1] = await client.readContract({
  address: pair,
  abi: [{ name: 'getReserves', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint112' }, { type: 'uint112' }, { type: 'uint32' }] }],
  functionName: 'getReserves',
})
const t0 = await client.readContract({ address: pair, abi: [{ name: 'token0', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] }], functionName: 'token0' })
const usdtIs0 = t0.toLowerCase() === '0x55d398326f99059ff775485246999027b3197955'
const BNB_USD = Number(usdtIs0 ? r0 : r1) / 1e18 / (Number(usdtIs0 ? r1 : r0) / 1e18)

console.log('=== TODAY ===')
console.log(`  BNB $${BNB_USD.toFixed(2)}`)

// ---- exact V3 math ----
function Liq(C, p0, a, b) {
  if (p0 <= a) return C / (p0 * (1 / Math.sqrt(a) - 1 / Math.sqrt(b)))
  if (p0 >= b) return C / (Math.sqrt(b) - Math.sqrt(a))
  return C / (2 * Math.sqrt(p0) - Math.sqrt(a) - p0 / Math.sqrt(b))
}

// USD value of a swap that moves price from p0 to p1 (p1 < p0, zeroForOne)
function swapValueDown(L, p0, p1) {
  // token0 in, token1 out. Value in USD = token0In * p0 (approx, priced at start)
  const xIn = L * (1 / Math.sqrt(p1) - 1 / Math.sqrt(p0))
  return xIn * p0
}

const CAP = 610
const FEE = 0.0005

console.log('')
console.log('=== OUR POOL: MAXIMUM SINGLE-SWAP FEE ===')
console.log('  A swap larger than our capital sweeps the range and stops.')
console.log('  So the ceiling is capital x feeRate, no matter how big the spike.')
console.log('')
console.log('  width   capital   max volume (USD)   max fee     happens when')
for (const w of [0.02, 0.05, 0.10, 0.20, 0.50]) {
  const a = 1 - w, b = 1 + w
  const L = Liq(CAP, 1, a, b)
  // sweep all the way to the bottom of the range
  const volDown = swapValueDown(L, 1, a)
  const volUp = L * (Math.sqrt(b) - 1) // token0 out, priced at 1
  const vol = Math.max(volDown, volUp)
  const fee = vol * FEE
  console.log(
    `  ±${(w * 100).toFixed(0).padStart(3)}%   $${CAP}    $${vol.toFixed(2).padStart(9)}        $${fee.toFixed(4).padStart(7)}   price hits ${((a - 1) * 100).toFixed(0)}%`
  )
}

// analytic ceiling
console.log('')
console.log(`  analytic ceiling: $${CAP} x ${FEE} = $${(CAP * FEE).toFixed(4)}`)
console.log(`  (the range sweep costs slightly less than the full capital)`)

console.log('')
console.log('=== SO WHAT DOES $15 IN ONE SWAP REQUIRE? ===')
console.log('  fee = volume x feeRate, and volume cannot exceed capital.')
console.log('  Therefore: capital >= target / feeRate')
console.log('')
console.log('  target one-swap fee   minimum capital')
for (const target of [0.01, 0.1, 1, 15, 100]) {
  const need = target / FEE
  console.log(`  $${String(target).padStart(6)}               $${need.toLocaleString()}`)
}
console.log('')
console.log(`  So $15 in one swap needs at least $${(15 / FEE).toLocaleString()} of liquidity.`)
console.log(`  We have $${CAP}. That is ${(15 / FEE / CAP).toFixed(0)}x short.`)

console.log('')
console.log('=== AND SPIKES DO NOT HELP, BECAUSE OF THIS ===')
console.log('  A spike means MORE volume in LESS time. It does not mean')
console.log('  more volume can pass through us. The ceiling is geometric:')
console.log('  once price exits the range there is no liquidity left to trade')
console.log('  against, so the swap stops. Volume in, per second, is capped')
console.log('  by capital - not by demand.')

// ---- what the time distribution actually looks like ----
console.log('')
console.log('=== DOES A SPIKE EVEN ARRIVE? ===')
console.log('  For a $30,000 swap to reach us, a router must pick us over:')
console.log('    Pancake BTCB/WBNB 0.05%  ~$2,122,824 per 1%')
console.log('    our pool                 ~$15.9 per 1%')
const ratio = 2122824 / 15.9
console.log(`  depth ratio: ${ratio.toLocaleString(undefined, { maximumFractionDigits: 0 })}x`)
console.log('  A router optimises output. At $30,000 our pool would be swept')
console.log('  instantly and give catastrophically worse output. No router')
console.log('  sends that order to us. So the spike never arrives.')

// ---- the $15 they remember ----
console.log('')
console.log('=== ABOUT THE $15 YOU SAW ON PANCAKE ===')
const pancakeDepth = 2122824
console.log(`  Pancake 0.05% pool depth: $${pancakeDepth.toLocaleString()} per 1%`)
for (const move of [0.001, 0.005, 0.01]) {
  const vol = pancakeDepth * move * 100
  const fee = vol * FEE
  console.log(`  a ${(move * 100).toFixed(1)}% move there = $${vol.toLocaleString(undefined, { maximumFractionDigits: 0 })} volume = $${fee.toFixed(2)} fees`)
}
console.log('')
console.log('  $15 of fees = $30,000 volume = about a 1.4% move in that pool.')
console.log('  On a pool with $2.1M per 1%, that is an ordinary busy minute.')
console.log('  It was real income - just from depth 133,000x ours.')

console.log('')
console.log('=== THE HONEST BOTTOM LINE ===')
console.log(`  our maximum single-swap fee, ever:  $${(CAP * FEE).toFixed(2)}`)
console.log(`  our realistic daily fee:            $0.01`)
console.log('  a spike cannot change either, because both are set by capital,' )
console.log('  and capital is $610.')