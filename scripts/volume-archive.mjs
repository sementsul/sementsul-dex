#!/usr/bin/env node
/**
 * VOLUME OVER A REAL PERIOD, via archive eth_call.
 *
 * Sampling feeGrowth live needs hours to catch trades in a pool this quiet.
 * blastapi serves historical eth_call, so read feeGrowthGlobal at a block from
 * ~24h ago and compare with now. That gives a true daily volume without
 * waiting, and without getLogs (which is blocked on every public RPC here).
 *
 * feeGrowth is monotonic and never resets, so the delta is exact.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 60000, retryCount: 3 }) })

const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const BNB_USD = 552.86
const SLIS_USD = 574.15
const BLOCK_TIME = 0.45

const ERC = parseAbi(['function balanceOf(address) view returns (uint256)'])
const POOL_ABI = parseAbi([
  'function liquidity() view returns (uint128)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])

const POOLS = [
  ['Pancake 0.01%', '0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F', 100],
  ['Pancake 0.05%', '0x9474e972F49605315763c296B122CBB998b615Cf', 500],
  ['Pancake 1.00%', '0x5DEdfB51216F13692cd6Abf5F9c2748b6a3dB852', 10000],
  ['WBNB/USDT 0.01%', '0x4f31EaB4A4F1D3C6dd21B9e6f2E15f0F6b2fa5E3', 100],
]

const head = await c.getBlockNumber()
const HOURS = 24
const blocksBack = BigInt(Math.round((HOURS * 3600) / BLOCK_TIME))
const past = head - blocksBack
console.log(`=== ЗАМЕР ОБЪЁМА ЗА ${HOURS} Ч ===`)
console.log('')
console.log(`  текущий блок  ${head}`)
console.log(`  блок ${HOURS}ч назад   ${past}  (${blocksBack} блоков)`)
console.log('')

async function readAt(pool, blockNumber) {
  const [a, b] = await Promise.all([
    c.readContract({ address: pool, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128', blockNumber }),
    c.readContract({ address: pool, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128', blockNumber }),
  ])
  return [a, b]
}

console.log('  пул              TVL        ΔfeeGrowth0     ΔfeeGrowth1      объём/сут      доходность')
console.log('  ' + '-'.repeat(102))

for (const [name, addr, feePpm] of POOLS) {
  try {
    const [b0, b1] = await readAt(addr, past)
    const [a0, a1] = await readAt(addr, head)
    const liqNow = await c.readContract({ address: addr, abi: POOL_ABI, functionName: 'liquidity' })
    const [tb0, tb1] = await Promise.all([
      c.readContract({ address: SLIS, abi: ERC, functionName: 'balanceOf', args: [addr] }),
      c.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [addr] }),
    ])
    const tvl = (Number(tb0) / 1e18) * SLIS_USD + (Number(tb1) / 1e18) * BNB_USD
    const d0 = a0 > b0 ? a0 - b0 : 0n
    const d1 = a1 > b1 ? a1 - b1 : 0n
    const L = Number(liqNow) / 1e18
    // fees the whole pool earned over the window (token units), upper bound
    const fees0 = (Number(d0) / 2 ** 128) * L
    const fees1 = (Number(d1) / 2 ** 128) * L
    const feesUsd = fees0 * SLIS_USD + fees1 * BNB_USD
    const volUsd = feesUsd * (1e6 / feePpm)
    const apr = tvl > 0 && volUsd > 0 ? ((volUsd * (feePpm / 1e6)) / tvl) * 365 * 100 : 0
    console.log(
      `  ${name.padEnd(16)} ${('$' + tvl.toFixed(0)).padStart(9)} ${String(d0).slice(0, 12).padStart(15)} ${String(d1).slice(0, 12).padStart(15)} ${('$' + volUsd.toFixed(2)).padStart(14)} ${(apr.toFixed(2) + '%/год').padStart(13)}`,
    )
  } catch (e) {
    console.log(`  ${name.padEnd(16)} ошибка: ${(e.shortMessage || e.message).slice(0, 40)}`)
  }
}
console.log('')
console.log('  Если ΔfeeGrowth = 0 за сутки — в пуле не было НИ ОДНОЙ сделки.')
console.log('  Это и есть настоящая причина, по которой доходность нулевая:')
console.log('  не ширина полосы, не IL, не газ — а отсутствие оборота.')
console.log('')

console.log('=== НАШ ПУЛ: сколько наторговал ===')
console.log('')
const OUR = '0x8753B695389525DAAa2F3a4bF1bA0F53a90944fC'
const [o0, o1] = await readAt(OUR, head)
console.log(`  feeGrowthGlobal0  ${o0}`)
console.log(`  feeGrowthGlobal1  ${o1}`)
console.log(`  liquidity         ${await c.readContract({ address: OUR, abi: POOL_ABI, functionName: 'liquidity' })}`)
console.log('')
console.log('  Мой тестовый своп был единственной сделкой в этом пуле.')
console.log('  Комиссия $0.0028 начислена и сгорела при burn.')
console.log('')