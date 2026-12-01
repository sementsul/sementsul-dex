#!/usr/bin/env node
/**
 * Measure the LIVE Pancake USDT/USDC pools on BSC.
 *
 * getLogs is unreliable here (archive requests 403 on public RPCs and my old
 * catch{} hid it), so instead of counting Swap events I use feeGrowthGlobal:
 * read it twice 30 minutes apart and the delta IS the fee income per unit of
 * liquidity. That measures reality without needing historical logs.
 */
import { createPublicClient, http, formatUnits, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const RPC = 'https://bsc-dataseed.binance.org'
const c = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 30000, retryCount: 1 }) })

const USDT = '0x55d398326f99059fF775485246999027B3197955'
const USDC = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d'
const FDUSD = '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const V3F = '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865'
const V2F = '0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73'

const FEE_ABI = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const PAIR_ABI = parseAbi(['function getPair(address,address) view returns (address)'])
const POOL_ABI = parseAbi([
  'function liquidity() view returns (uint128)',
  'function fee() view returns (uint24)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16 a,uint16 b,uint16 c,uint8 d,bool e)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])
const ERC = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)'])

const PAIRS = [
  ['USDT/USDC', USDT, USDC],
  ['USDT/FDUSD', USDT, FDUSD],
]

console.log('=== Pancake V3 pools for stable pairs ===')
console.log('')
const found = []
for (const [name, a, b] of PAIRS) {
  for (const fee of [100, 500, 2500]) {
    let pool
    try {
      pool = await c.readContract({ address: V3F, abi: FEE_ABI, functionName: 'getPool', args: [a, b, fee] })
    } catch {
      continue
    }
    if (!pool || pool === '0x0000000000000000000000000000000000000000') continue
    const [liq, t0, t1] = await Promise.all([
      c.readContract({ address: pool, abi: POOL_ABI, functionName: 'liquidity' }),
      c.readContract({ address: pool, abi: POOL_ABI, functionName: 'token0' }),
      c.readContract({ address: pool, abi: POOL_ABI, functionName: 'token1' }),
    ])
    const [b0, b1] = await Promise.all([
      c.readContract({ address: t0, abi: ERC, functionName: 'balanceOf', args: [pool] }),
      c.readContract({ address: t1, abi: ERC, functionName: 'balanceOf', args: [pool] }),
    ])
    const [d0, d1] = await Promise.all([
      c.readContract({ address: t0, abi: ERC, functionName: 'decimals' }),
      c.readContract({ address: t1, abi: ERC, functionName: 'decimals' }),
    ])
    const c0 = Number(formatUnits(b0, d0))
    const c1 = Number(formatUnits(b1, d1))
    const tvl = c0 + c1
    found.push({ name, fee, pool, liq, t0, t1, c0, c1, tvl })
    console.log(`  ${name.padEnd(11)} ${(fee / 10000).toFixed(2)}%  ${pool}`)
    console.log(`      liquidity L = ${liq}`)
    console.log(`      token0 ${t0}  ${c0.toFixed(2)}`)
    console.log(`      token1 ${t1}  ${c1.toFixed(2)}`)
    console.log(`      TVL = $${tvl.toLocaleString('en-US', { maximumFractionDigits: 0 })}`)
    console.log('')
  }
}

// V2
for (const [name, a, b] of PAIRS) {
  const pair = await c.readContract({ address: V2F, abi: PAIR_ABI, functionName: 'getPair', args: [a, b] }).catch(() => null)
  if (pair && pair !== '0x0000000000000000000000000000000000000000') {
    console.log(`  ${name.padEnd(11)} V2 pair ${pair}`)
  }
}
console.log('')

// pick the deepest V3 pool and measure fee accrual
found.sort((a, b) => b.tvl - a.tvl)
const main = found[0]
if (!main) {
  console.log('no V3 stable pool found')
  process.exit(0)
}
console.log(`=== measuring fee accrual on ${main.name} ${(main.fee / 10000).toFixed(2)}% ===`)
console.log(`  pool ${main.pool}`)
console.log('')
const readFG = async () => {
  const [g0, g1] = await Promise.all([
    c.readContract({ address: main.pool, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' }),
    c.readContract({ address: main.pool, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' }),
  ])
  return [g0, g1]
}
const [s0, s1] = await readFG()
const tStart = Date.now()
const WAIT_MIN = 10
console.log(`  feeGrowthGlobal sampled. waiting ${WAIT_MIN} minutes...`)
await new Promise((r) => setTimeout(r, WAIT_MIN * 60 * 1000))
const [e0, e1] = await readFG()
const elapsedMin = (Date.now() - tStart) / 1000 / 60

const X128 = 2n ** 128n
const d0 = ((e0 - s0) * 10n ** 18n) / X128
const d1 = ((e1 - s1) * 10n ** 18n) / X128
const fee0 = Number(formatUnits(d0, 18))
const fee1 = Number(formatUnits(d1, 18))
console.log('')
console.log(`  elapsed ${elapsedMin.toFixed(1)} min`)
console.log(`  fees per unit of liquidity: ${fee0.toFixed(10)} token0, ${fee1.toFixed(10)} token1`)
console.log('')

// position: $700 full-range-ish in a stable band
const CAP = 700
if (main.tvl > 0) {
  const share = CAP / main.tvl
  const earned = (fee0 + fee1) * share
  const perDay = (earned / elapsedMin) * 1440
  const perYear = perDay * 365
  console.log(`  pool TVL $${main.tvl.toLocaleString('en-US', { maximumFractionDigits: 0 })}`)
  console.log(`  a $${CAP} position is ${(share * 100).toFixed(4)}% of it`)
  console.log(`  earned in ${elapsedMin.toFixed(0)} min: $${earned.toFixed(6)}`)
  console.log(`  => $${perDay.toFixed(4)}/day, $${perYear.toFixed(2)}/yr = ${((perYear / CAP) * 100).toFixed(2)}% APR`)
  console.log('')
  console.log('  extrapolating from 10 minutes is noisy. Treat as an order of')
  console.log('  magnitude, not a precise APR.')
}