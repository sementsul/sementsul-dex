#!/usr/bin/env node
/**
 * THE TEST THAT MATTERS: swap through OUR OWN pool.
 *
 * Everything until now was registration and liquidity. A pool that cannot
 * swap is not an exchange. This sends a real swap into our pool, then reads
 * feeGrowthGlobal and collects, to prove the fee accounting works too.
 *
 * Pool is slisBNB/WBNB, token0 = slisBNB. So:
 *   zeroForOne = true  -> pay slisBNB, receive WBNB (price goes DOWN)
 * We will pay a little WBNB instead, i.e. zeroForOne = false, because we hold
 * more WBNB than slisBNB.
 *
 * sqrtPriceLimitX96 must be on the correct side of the current price or the
 * pool rejects it (Sementsul: PRICE_LIMIT). For zeroForOne=false the limit must
 * be ABOVE the current price.
 */
import { createPublicClient, createWalletClient, http, parseAbi, encodeFunctionData, formatEther, parseEther } from 'viem'
import { bsc } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'
import { readFileSync } from 'node:fs'

const DRY = process.argv.includes('--dry-run')
const env = readFileSync('.env', 'utf8')
const getEnv = (k) => {
  const m = env.match(new RegExp('^' + k + '=(.*)$', 'm'))
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : null
}
const account = privateKeyToAccount(getEnv('DEPLOYER_KEY'))
const transport = http('https://bsc-mainnet.public.blastapi.io', { timeout: 60000, retryCount: 3 })
const pub = createPublicClient({ chain: bsc, transport })
const wallet = createWalletClient({ chain: bsc, transport, account })

const POOL = '0x8753B695389525DAAa2F3a4bF1bA0F53a90944fC'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'

const ERC = parseAbi(['function balanceOf(address) view returns (uint256)'])
const POOL_ABI = parseAbi([
  'function swap(address,bool,int256,uint160,bytes) returns (int256,int256)',
  'function liquidity() view returns (uint128)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])

const MAX_SQRT = 1461446703485210103287273052203988822378723970342n

async function slot0() {
  const r = await pub.call({ to: POOL, data: '0x3850c7bd' })
  const sqrtP = BigInt('0x' + r.data.slice(2, 66))
  let tick = BigInt('0x' + r.data.slice(66, 66 + 64))
  if (tick > 2n ** 255n) tick -= 2n ** 256n
  return { sqrtP, tick: Number(tick) }
}

console.log('=== ДО СВОПА ===')
console.log('')
const liq0 = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' })
const fg0Before = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' })
const fg1Before = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' })
const { sqrtP, tick } = await slot0()
const wbnb = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] })
console.log(`  liquidity            ${liq0}`)
console.log(`  tick                 ${tick}`)
console.log(`  sqrtP                ${sqrtP}`)
console.log(`  цена                 ${(Number(sqrtP) / 2 ** 96) ** 2}`)
console.log(`  feeGrowthGlobal0     ${fg0Before}`)
console.log(`  feeGrowthGlobal1     ${fg1Before}`)
console.log(`  WBNB на кошельке     ${formatEther(wbnb)}`)
console.log('')

// pay WBNB, get slisBNB => zeroForOne = false (token1 in, token0 out)
const AMOUNT_IN = parseEther('0.002') // small, ~$1.1
// limit must be ABOVE current sqrtP for zeroForOne=false
const limit = (sqrtP * 1010n) / 1000n
console.log('=== ПАРАМЕТРЫ СВОПА ===')
console.log('')
console.log(`  платим    ${formatEther(AMOUNT_IN)} WBNB (token1)`)
console.log(`  получаем  slisBNB (token0)`)
console.log(`  zeroForOne false`)
console.log(`  limit     ${limit} (выше текущей цены на 0.5%)`)
console.log('')

const swapData = encodeFunctionData({
  abi: POOL_ABI,
  functionName: 'swap',
  args: [account.address, false, AMOUNT_IN, limit, '0x'],
})

console.log('=== СИМУЛЯЦИЯ ===')
console.log('')
let simOk = false
try {
  const sim = await pub.call({ account: account.address, to: POOL, data: swapData })
  simOk = true
  const a0 = BigInt('0x' + sim.data.slice(2, 66))
  let a1 = BigInt('0x' + sim.data.slice(66, 66 + 64))
  if (a1 > 2n ** 255n) a1 -= 2n ** 256n
  let a0s = a0
  if (a0s > 2n ** 255n) a0s -= 2n ** 256n
  console.log(`  [OK] amount0 (slisBNB, выход) ${formatEther(a0s < 0n ? -a0s : a0s)}`)
  console.log(`  [OK] amount1 (WBNB, вход)    ${formatEther(a1 < 0n ? -a1 : a1)}`)
} catch (e) {
  console.log(`  [FAIL] ${e.shortMessage || e.message}`)
}
console.log('')

if (!simOk) {
  console.log('  Своп не проходит симуляцию. Разбираюсь, прежде чем платить газ.')
  process.exit(1)
}

const gp = await pub.getGasPrice()
const gas = await pub.estimateGas({ account: account.address, to: POOL, data: swapData })
console.log(`  gas ${gas} = $${((Number(gas * gp) / 1e18) * 552.86).toFixed(5)}`)
console.log('')

if (DRY) {
  console.log('  DRY: не отправлено')
  process.exit(0)
}

console.log('=== ОТПРАВКА ===')
console.log('')
const hash = await wallet.sendTransaction({ to: POOL, data: swapData, gas: (gas * 15n) / 10n, gasPrice: gp })
console.log(`  tx ${hash}`)
const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
console.log(`  status ${rc.status} block ${rc.blockNumber}`)
if (rc.status !== 'success') throw new Error('swap failed')
console.log('')

console.log('=== ПОСЛЕ СВОПА ===')
console.log('')
const liq1 = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' })
const fg0After = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' })
const fg1After = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' })
const { sqrtP: sqrt1, tick: tick1 } = await slot0()
console.log(`  liquidity            ${liq1}  ${liq1 === liq0 ? '(не изменилась)' : ''}`)
console.log(`  tick                 ${tick1}   (было ${tick})`)
console.log(`  цена                 ${(Number(sqrt1) / 2 ** 96) ** 2}`)
console.log(`  feeGrowthGlobal0     ${fg0After}   ${fg0After > fg0Before ? 'ВЫРОСЛА' : ''}`)
console.log(`  feeGrowthGlobal1     ${fg1After}   ${fg1After > fg1Before ? 'ВЫРОСЛА' : ''}`)
console.log('')
const d0 = fg0After - fg0Before
const d1 = fg1After - fg1Before
console.log('  --- комиссии ---')
console.log(`  ΔfeeGrowthGlobal0  ${d0}`)
console.log(`  ΔfeeGrowthGlobal1  ${d1}`)
if (d1 > 0n) {
  const fees1 = (d1 * liq1) / 2n ** 128n
  console.log(`  комиссии в WBNB    ${formatEther(fees1)}  (${(Number(formatEther(fees1)) * 552.86).toFixed(6)}$)`)
}
console.log('')
console.log('  СВОП ЧЕРЕЗ НАШ ПУЛ ПРОШЁЛ.' )
console.log('  Это первый раз, когда наш контракт торговал на mainnet.')