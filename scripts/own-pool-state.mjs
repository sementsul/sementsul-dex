#!/usr/bin/env node
/**
 * THE POOL THAT ACTUALLY EXISTS: yours.
 *
 * The accounting the user proposes (hold a wide static band, price returns,
 * IL is zero, keep the fees) is correct in principle. Whether it produces
 * money depends entirely on ONE thing: does your pool have volume?
 *
 * SementsulV3 pool 0x37c7702B589c69D1e4f4ad32E19f372ED6780278 is YOUR pool.
 * Measure it rather than assume.
 */
import { createPublicClient, http, formatUnits, parseAbiItem } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const poolAbi = [
  { name: 'slot0', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint160' }, { type: 'int24' }, { type: 'uint16' }, { type: 'uint16' }] },
  { name: 'liquidity', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint128' }] },
  { name: 'fee', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint24' }] },
  { name: 'token0', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { name: 'token1', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
]
const erc20 = [
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'decimals', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
]

console.log('=== your own SementsulV3 pool ===')
console.log('')

const [slot0, liq, fee, t0, t1] = await Promise.all([
  c.readContract({ address: POOL, abi: poolAbi, functionName: 'slot0' }),
  c.readContract({ address: POOL, abi: poolAbi, functionName: 'liquidity' }),
  c.readContract({ address: POOL, abi: poolAbi, functionName: 'fee' }),
  c.readContract({ address: POOL, abi: poolAbi, functionName: 'token0' }),
  c.readContract({ address: POOL, abi: poolAbi, functionName: 'token1' }),
])

const sqrtP = Number(slot0[0]) / 2 ** 96
const bnbIsToken0 = t0.toLowerCase() === WBNB.toLowerCase()
const priceUsd = bnbIsToken0 ? 1 / (sqrtP * sqrtP) : sqrtP * sqrtP

const [b0, b1, d0, d1] = await Promise.all([
  c.readContract({ address: WBNB, abi: erc20, functionName: 'balanceOf', args: [POOL] }),
  c.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [POOL] }),
  c.readContract({ address: WBNB, abi: erc20, functionName: 'decimals' }),
  c.readContract({ address: USDT, abi: erc20, functionName: 'decimals' }),
])

const bnbAmt = Number(formatUnits(b0, d0))
const usdtAmt = Number(formatUnits(b1, d1))
const tvl = bnbAmt * priceUsd + usdtAmt

console.log(`  address     ${POOL}`)
console.log(`  fee         ${Number(fee) / 10000}%  (${Number(fee)} ppm)`)
console.log(`  token0      ${t0}`)
console.log(`  token1      ${t1}`)
console.log(`  price       $${priceUsd.toFixed(2)} per BNB`)
console.log(`  liquidity   ${liq.toString()}`)
console.log('')
console.log(`  WBNB held   ${bnbAmt.toFixed(6)}`)
console.log(`  USDT held   ${usdtAmt.toFixed(2)}`)
console.log(`  TVL         $${tvl.toFixed(2)}`)
console.log('')

// swaps
const current = await c.getBlockNumber()
const SWAP = parseAbiItem(
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint128 protocolFeesToken0, uint128 protocolFeesToken1)',
)
let swaps = 0
let windowBlocks = 0
for (const span of [100000, 10000, 1000]) {
  try {
    const evs = await c.getLogs({ address: POOL, event: SWAP, fromBlock: current - BigInt(span), toBlock: current })
    swaps = evs.length
    windowBlocks = span
    break
  } catch {
    /* range too wide, try smaller */
  }
}
console.log(`  swaps in last ${windowBlocks || '?'} blocks: ${swaps}`)
console.log('')

console.log('=== what this means for the plan ===')
console.log('')
if (tvl < 1) {
  console.log('  The pool is EMPTY: no liquidity, no volume.')
  console.log('  Fee income is exactly zero. Band width, LVR and round trips do')
  console.log('  not matter here - multiplying zero by anything is still zero.')
} else if (swaps === 0) {
  console.log('  The pool holds liquidity but processed no swaps in the window.')
  console.log('  Fee income in that window was exactly zero.')
} else {
  console.log(`  The pool holds $${tvl.toFixed(0)} and processed ${swaps} swaps.`)
}
console.log('')

console.log('=== the arithmetic that decides it ===')
console.log('')
console.log('  Fee income = volume * fee_rate. On your own pool you own 100% of it.')
console.log('')
console.log('  volume/day needed on YOUR pool, for $630 capital:')
console.log('')
console.log('  fee rate   target APR   $/yr      volume/day')
console.log('  ' + '-'.repeat(48))
for (const fr of [0.0001, 0.0005, 0.0025]) {
  for (const apr of [0.1, 0.5, 1.0]) {
    const usd = 630 * apr
    console.log(
      `  ${(fr * 100).toFixed(2).padStart(7)}%   ${(apr * 100).toFixed(0).padStart(9)}%   $${usd.toFixed(0).padStart(5)}   $${(usd / (fr * 365)).toFixed(0).padStart(10)}`,
    )
  }
}
console.log('')
console.log('  At 0.05%: $345/day for 10%/yr, $1 726/day for 50%/yr.')
console.log('  Pancake WBNB/USDT does $37 444 785/day. You need 0.005% of that.')
console.log('  But routing picks the best price, and $630 of liquidity cannot')
console.log('  beat an $8.7M pool, so you capture none of it passively.')