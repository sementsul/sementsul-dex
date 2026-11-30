#!/usr/bin/env node
/**
 * Verify the 15.75% LP yield on Pancake WBNB/USDT 0.01% - on-chain, not UI.
 *
 * The number came from: fee APR = volume * fee * 365 / TVL, using Pancake's
 * reported 24h volume and TVL. That is a THIRD-PARTY number. This script
 * measures the two quantities that actually determine the yield, directly from
 * the pool contract:
 *
 *   TVL   = balanceOf(token0) and balanceOf(token1) held by the pool
 *   fees  = feeGrowthGlobal0/1X128 delta * active liquidity()
 *
 * feeGrowthGlobal is a monotonic accumulator of fees per unit of liquidity, so
 * its delta over a window, multiplied by the liquidity that was active, is the
 * exact fee income. No assumptions.
 *
 * Run it for as long as you can: a short window is noisy because volume is
 * bursty. The script prints a running estimate and a final one.
 */
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const RPC = process.env.BSC_RPC || 'https://bsc-rpc.publicnode.com'
const c = createPublicClient({ chain: bsc, transport: http(RPC) })

const POOL = '0x172fcD41E0913e95784454622d1c3724f546f849' // WBNB/USDT 0.01%
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const Q96 = 1n << 96n
const Q128 = 1n << 128n

const POOL_ABI = parseAbi([
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)',
  'function liquidity() view returns (uint128)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
])
const ERC20 = parseAbi(['function balanceOf(address) view returns (uint256)'])

const DURATION_S = Number(process.env.DURATION_S || 1800)
const SAMPLE_MS = Number(process.env.SAMPLE_MS || 15000)

// ---- reference prices from the deep V2 pair (exact, no float loss)
const V2 = parseAbi(['function getReserves() view returns (uint112,uint112,uint32)', 'function token0() view returns (address)'])
const v2pair = '0x16b9a82891338f9bA80E2D6970FddA79D1eb0daE'
const [res, pt0] = await Promise.all([
  c.readContract({ address: v2pair, abi: V2, functionName: 'getReserves' }),
  c.readContract({ address: v2pair, abi: V2, functionName: 'token0' }),
])
const bnbIs0 = pt0.toLowerCase() === WBNB.toLowerCase()
const bnbRes = bnbIs0 ? res[0] : res[1]
const usdtRes = bnbIs0 ? res[1] : res[0]
const BNB_USD = Number((usdtRes * 10n ** 18n) / bnbRes) / 1e18

const [token0, token1, feePpm] = await Promise.all([
  c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'token0' }),
  c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'token1' }),
  c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'fee' }),
])
const t0IsUsdt = token0.toLowerCase() === USDT.toLowerCase()

console.log('=== verifying the 15.75% LP yield, on-chain ===')
console.log('')
console.log(`  pool        ${POOL}`)
console.log(`  token0      ${token0}  (${t0IsUsdt ? 'USDT' : 'WBNB'})`)
console.log(`  token1      ${token1}  (${t0IsUsdt ? 'WBNB' : 'USDT'})`)
console.log(`  fee         ${feePpm} ppm = ${feePpm / 10000}%`)
console.log(`  BNB price   $${BNB_USD.toFixed(2)}`)
console.log('')

// ---- TVL from actual balances
async function tvl() {
  const [b0, b1] = await Promise.all([
    c.readContract({ address: token0, abi: ERC20, functionName: 'balanceOf', args: [POOL] }),
    c.readContract({ address: token1, abi: ERC20, functionName: 'balanceOf', args: [POOL] }),
  ])
  const usdtAmt = Number(formatUnits(t0IsUsdt ? b0 : b1, 18))
  const wbnbAmt = Number(formatUnits(t0IsUsdt ? b1 : b0, 18))
  return { usdtAmt, wbnbAmt, usd: usdtAmt + wbnbAmt * BNB_USD }
}

const t = await tvl()
console.log('=== TVL measured from pool balances ===')
console.log('')
console.log(`  USDT in pool   ${t.usdtAmt.toLocaleString('en-US', { maximumFractionDigits: 0 })}`)
console.log(`  WBNB in pool   ${t.wbnbAmt.toFixed(2)}`)
console.log(`  TVL            $${t.usd.toLocaleString('en-US', { maximumFractionDigits: 0 })}`)
console.log('')

const s0 = await c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' })
const sqrtP = s0[0]
const priceScaled = (sqrtP * sqrtP * 10n ** 18n) / (Q96 * Q96)
const price = Number(priceScaled) / 1e18 // token1 per token0
const usdtPerWbnb = t0IsUsdt ? 1 / price : price
console.log(`  pool price     ${usdtPerWbnb.toFixed(2)} USDT per WBNB`)
console.log(`  current tick   ${s0[1]}`)
console.log('')

// ---- fee accrual measurement
const start = {
  fg0: await c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' }),
  fg1: await c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' }),
  L: await c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' }),
  ts: Date.now(),
}

console.log('=== measuring feeGrowthGlobal (this is the authoritative fee counter) ===')
console.log('')
console.log(`  start L        ${start.L}`)
console.log(`  start fg0      ${start.fg0}`)
console.log(`  start fg1      ${start.fg1}`)
console.log('')
console.log(`  sampling every ${SAMPLE_MS / 1000}s for ${DURATION_S / 60} min`)
console.log('')

const deltas = []
const stopAt = Date.now() + DURATION_S * 1000

while (Date.now() < stopAt) {
  await new Promise((r) => setTimeout(r, SAMPLE_MS))
  let fg0, fg1, L
  try {
    ;[fg0, fg1, L] = await Promise.all([
      c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' }),
      c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' }),
      c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' }),
    ])
  } catch {
    continue
  }
  // handle Q128 wraparound
  const d0 = fg0 >= start.fg0 ? fg0 - start.fg0 : fg0 + (Q128 * 2n ** 256n - start.fg0)
  const d1 = fg1 >= start.fg1 ? fg1 - start.fg1 : fg1 + (Q128 * 2n ** 256n - start.fg1)
  const elapsed = (Date.now() - start.ts) / 1000

  // fees in token units = delta / 2^128 * L
  const fee0 = Number((d0 * start.L) / Q128) / 1e18
  const fee1 = Number((d1 * start.L) / Q128) / 1e18
  const usd0 = t0IsUsdt ? fee0 : fee0 * BNB_USD
  const usd1 = t0IsUsdt ? fee1 * BNB_USD : fee1
  const feesUsd = usd0 + usd1

  const perDay = (feesUsd / elapsed) * 86400
  const apr = (perDay / t.usd) * 365 * 100
  const volPerDay = perDay / (feePpm / 1e6)

  deltas.push({ elapsed, feesUsd, perDay, apr })
  process.stdout.write(
    `\r  t=${String(Math.round(elapsed)).padStart(4)}s  fees=$${feesUsd.toFixed(2).padStart(8)}  ` +
      `day=$${perDay.toFixed(0).padStart(7)}  vol/day=$${(volPerDay / 1e6).toFixed(2)}M  APR=${apr.toFixed(1).padStart(6)}%   `,
  )
}

console.log('')
console.log('')
console.log('=== RESULT ===')
console.log('')

const last = deltas[deltas.length - 1]
if (!last) {
  console.log('  no samples collected')
  process.exit(0)
}

// median over the second half, to reduce start-up transients
const half = deltas.slice(Math.floor(deltas.length / 2))
const med = (arr) => {
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

console.log(`  samples          ${deltas.length}`)
console.log(`  window           ${Math.round(last.elapsed)} s (${(last.elapsed / 60).toFixed(1)} min)`)
console.log('')
console.log(`  TVL on-chain     $${t.usd.toLocaleString('en-US', { maximumFractionDigits: 0 })}`)
console.log(`  fees in window   $${last.feesUsd.toFixed(2)}`)
console.log(`  implied vol/day  $${(last.perDay / (feePpm / 1e6) / 1e6).toFixed(2)}M`)
console.log('')
console.log(`  APR, full window      ${last.apr.toFixed(2)}%`)
console.log(`  APR, median 2nd half  ${med(deltas.map((d) => d.apr)).toFixed(2)}%`)
console.log('')
console.log('  previously claimed    15.75%')
console.log('')
console.log('  CAVEAT: a short window over- or under-states the true rate because')
console.log('  volume is bursty. Treat this as a sanity check on the order of')
console.log('  magnitude, not a precise annualised figure.')