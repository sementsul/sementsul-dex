#!/usr/bin/env node
/**
 * Cross-check the yield number three independent ways:
 *   1. on-chain TVL from pool balances (done, matches UI)
 *   2. on-chain Swap volume over a real window, decoded properly
 *   3. feeGrowthGlobal accrual
 *
 * Method 2 is here because the UI volume is third-party. Decoding Swap events
 * with viem gives the actual traded notional, and fee = notional * fee_rate.
 */
import { createPublicClient, http, parseAbiItem } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http(process.env.BSC_RPC || 'https://bsc-rpc.publicnode.com') })

const POOLS = {
  'WBNB/USDT 0.01%': '0x172fcD41E0913e95784454622d1c3724f546f849',
  'WBNB/USDT 0.05%': '0x36696169C63e42cd08ce11f5deeBbCeBae652050',
  'WBNB/BTCB 0.05%': '0x6bbc40579ad1BBD243895cA0ACB086BB6300d636',
  'WBNB/BTCB 0.01%': '0x62Edaf2a56c9FB55be5F9B1399Ac067f6a37013b',
}

const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const BTCB = '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c'

// Pancake V3 does NOT use the Uniswap 7-field Swap event. It has two extra
// protocol-fee fields, which changes the topic hash. Using the Uniswap signature
// silently matches nothing (decoded 0 swaps while feeGrowthGlobal was moving).
const SWAP = parseAbiItem(
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint128 protocolFeesToken0, uint128 protocolFeesToken1)',
)
const ABI = [
  parseAbiItem('function token0() view returns (address)'),
  parseAbiItem('function token1() view returns (address)'),
  parseAbiItem('function fee() view returns (uint24)'),
]

// reference prices
const V2 = [
  parseAbiItem('function getReserves() view returns (uint112,uint112,uint32)'),
  parseAbiItem('function token0() view returns (address)'),
]
const [res, pt0] = await Promise.all([
  c.readContract({ address: '0x16b9a82891338f9bA80E2D6970FddA79D1eb0daE', abi: V2, functionName: 'getReserves' }),
  c.readContract({ address: '0x16b9a82891338f9bA80E2D6970FddA79D1eb0daE', abi: V2, functionName: 'token0' }),
])
const bnbIs0 = pt0.toLowerCase() === WBNB.toLowerCase()
const BNB_USD =
  Number(((bnbIs0 ? res[1] : res[0]) * 10n ** 18n) / (bnbIs0 ? res[0] : res[1])) / 1e18

// BTC price via a deep BTCB/WBNB pool. It is a V3 pool, so getReserves does not
// exist on it - price comes from slot0 sqrtPriceX96.
const SLOT0 = [parseAbiItem('function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)')]
let BTC_USD = 0
{
  const bp = '0x6bbc40579ad1BBD243895cA0ACB086BB6300d636'
  try {
    const [s, b0, b1] = await Promise.all([
      c.readContract({ address: bp, abi: SLOT0, functionName: 'slot0' }),
      c.readContract({ address: bp, abi: ABI, functionName: 'token0' }),
      c.readContract({ address: bp, abi: ABI, functionName: 'token1' }),
    ])
    const Q96 = 1n << 96n
    const scaled = (s[0] * s[0] * 10n ** 18n) / (Q96 * Q96)
    const p = Number(scaled) / 1e18 // token1 per token0
    const isWbnb0 = b0.toLowerCase() === WBNB.toLowerCase()
    // token0=BTCB, token1=WBNB -> p is already WBNB per BTCB
    // token0=WBNB, token1=BTCB -> p is BTCB per WBNB, so invert
    const wbnbPerBtcb = isWbnb0 ? 1 / p : p
    BTC_USD = wbnbPerBtcb * BNB_USD
  } catch {
    BTC_USD = 0
  }
}

console.log('=== on-chain Swap volume cross-check ===')
console.log('')
console.log(`  BNB $${BNB_USD.toFixed(2)}   BTCB $${BTC_USD.toFixed(2)}`)
console.log('')

const head = Number(await c.getBlockNumber())
const SPAN = Number(process.env.SPAN || 4000) // ~30 min at 0.45 s
const CHUNK = 800

console.log(`  blocks ${head - SPAN}..${head}  (~${((SPAN * 0.451) / 60).toFixed(0)} min)`)
console.log('')

for (const [name, pool] of Object.entries(POOLS)) {
  const [t0, t1, feePpm] = await Promise.all([
    c.readContract({ address: pool, abi: ABI, functionName: 'token0' }),
    c.readContract({ address: pool, abi: ABI, functionName: 'token1' }),
    c.readContract({ address: pool, abi: ABI, functionName: 'fee' }),
  ])
  const a0 = t0.toLowerCase()
  const a1 = t1.toLowerCase()
  const usdOf = (addr, amt) => {
    const a = Math.abs(amt)
    if (addr === USDT.toLowerCase()) return a
    if (addr === WBNB.toLowerCase()) return a * BNB_USD
    if (addr === BTCB.toLowerCase()) return a * BTC_USD
    return 0
  }

  let vol = 0
  let n = 0
  let ok = 0
  let fail = 0
  for (let start = head - SPAN; start <= head; start += CHUNK) {
    const end = Math.min(start + CHUNK - 1, head)
    try {
      const logs = await c.getLogs({ address: pool, event: SWAP, fromBlock: BigInt(start), toBlock: BigInt(end) })
      ok++
      for (const l of logs) {
        // amount0/amount1 are 18-decimal in all these pools
        const x0 = Number(l.args.amount0 < 0n ? -l.args.amount0 : l.args.amount0) / 1e18
        const x1 = Number(l.args.amount1 < 0n ? -l.args.amount1 : l.args.amount1) / 1e18
        // amount0 and amount1 describe the SAME trade in both tokens, so summing
        // them double-counts. Take one leg: whichever token we can price.
        const u0 = usdOf(a0, x0)
        const u1 = usdOf(a1, x1)
        vol += u0 > 0 ? u0 : u1
        n++
      }
    } catch {
      fail++
    }
  }

  const minutes = (SPAN * 0.451) / 60
  const volDay = (vol / minutes) * 1440
  const feeDay = volDay * (feePpm / 1e6)

  // TVL
  const ERC20 = [parseAbiItem('function balanceOf(address) view returns (uint256)')]
  const [b0, b1] = await Promise.all([
    c.readContract({ address: t0, abi: ERC20, functionName: 'balanceOf', args: [pool] }),
    c.readContract({ address: t1, abi: ERC20, functionName: 'balanceOf', args: [pool] }),
  ])
  const tvl = usdOf(a0, Number(b0) / 1e18) + usdOf(a1, Number(b1) / 1e18)
  const apr = tvl > 0 ? (feeDay / tvl) * 365 * 100 : 0

  console.log(`  ${name}`)
  console.log(`    swaps ${String(n).padStart(5)}   chunks ok ${ok} fail ${fail}`)
  console.log(`    volume in window   $${vol.toLocaleString('en-US', { maximumFractionDigits: 0 })}`)
  console.log(`    volume/day         $${(volDay / 1e6).toFixed(2)}M`)
  console.log(`    TVL                $${(tvl / 1e6).toFixed(2)}M`)
  console.log(`    fee/day            $${feeDay.toFixed(0)}`)
  console.log(`    implied APR        ${apr.toFixed(2)}%`)
  console.log('')
}