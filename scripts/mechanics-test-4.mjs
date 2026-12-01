#!/usr/bin/env node
/**
 * STAGE 4: wrap more BNB, then MINT into our own pool.
 *
 * Mistake to avoid from stage 3: I swapped the ENTIRE WBNB balance, leaving
 * nothing for the other side of the LP position. So wrap a bit more BNB, then
 * size L from whichever token is scarcer.
 *
 * The pool is slisBNB/WBNB with token0 = slisBNB (lower address), so:
 *   amount0 (slisBNB) = L * (1/sqrtP - 1/sqrtUpper)
 *   amount1 (WBNB)    = L * (sqrtP - sqrtLower)
 * L must satisfy BOTH, so take the minimum.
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

const ERC = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function allowance(address,address) view returns (uint256)',
])
const WBNB_ABI = parseAbi(['function deposit() payable'])
const POOL_ABI = parseAbi([
  'function mint(address,int24,int24,uint128) returns (uint256,uint256)',
  'function tickSpacing() view returns (int24)',
  'function liquidity() view returns (uint128)',
])

const SQRT = Math.sqrt

async function slot0() {
  const r = await pub.call({ to: POOL, data: '0x3850c7bd' })
  const sqrtP = BigInt('0x' + r.data.slice(2, 66))
  let tick = BigInt('0x' + r.data.slice(66, 66 + 64))
  if (tick > 2n ** 255n) tick -= 2n ** 256n
  return { sqrtP, tick: Number(tick) }
}

console.log('=== СОСТОЯНИЕ ===')
console.log('')
const bnb = await pub.getBalance({ address: account.address })
const slis = await pub.readContract({ address: SLIS, abi: ERC, functionName: 'balanceOf', args: [account.address] })
let wbnb = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] })
const { sqrtP, tick } = await slot0()
console.log(`  BNB      ${formatEther(bnb)} = $${(Number(formatEther(bnb)) * 552.86).toFixed(2)}`)
console.log(`  WBNB     ${formatEther(wbnb)}`)
console.log(`  slisBNB  ${formatEther(slis)} = $${(Number(formatEther(slis)) * 574.15).toFixed(2)}`)
console.log(`  tick     ${tick}`)
console.log(`  sqrtP    ${sqrtP}`)
console.log('')

// wrap more if we need WBNB for the pair
const RESERVE = parseEther('0.003')
const slisF = Number(formatEther(slis))
const wbnbF = Number(formatEther(wbnb))
const priceF = Math.pow(1.0001, tick)
// target: values roughly equal; we need WBNB ~ slisF * priceF
const needWbnb = slisF * priceF
console.log('=== СКОЛЬКО WBNB НУЖНО ===')
console.log('')
console.log(`  slisBNB ${slisF.toFixed(6)} x ${priceF.toFixed(6)} = ${needWbnb.toFixed(6)} WBNB нужно`)
console.log(`  есть WBNB ${wbnbF.toFixed(6)}`)
const shortfall = needWbnb - wbnbF
if (shortfall > 0.0000001) {
  const canWrap = Number(formatEther(bnb)) - Number(formatEther(RESERVE))
  const wrap = Math.min(shortfall, canWrap)
  console.log(`  не хватает ${shortfall.toFixed(6)}, оберну ${wrap.toFixed(6)} BNB`)
  if (wrap > 0.000001) {
    const gp = await pub.getGasPrice()
    const data = encodeFunctionData({ abi: WBNB_ABI, functionName: 'deposit' })
    const v = parseEther(wrap.toFixed(18))
    if (!DRY) {
      const hash = await wallet.sendTransaction({ to: WBNB, data, value: v, gas: 80_000n, gasPrice: gp })
      const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
      console.log(`  wrap ${rc.status}  ${hash}`)
    } else {
      console.log('  DRY: wrap не отправлен')
    }
    wbnb = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] })
    console.log(`  WBNB теперь ${formatEther(wbnb)}`)
  }
}
console.log('')

// ---- compute L
const sqrtPraw = Number(sqrtP) / 2 ** 96
const spacing = Number(await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'tickSpacing' }))
// spacing 50 means one grid step is 50 ticks = 0.50%, so the narrowest legal
// band is one step either side. Take two steps for room to swap.
const base = Math.round(tick / spacing)
const tickLower = (base - 2) * spacing
const tickUpper = (base + 2) * spacing

const sqrtLower = Math.pow(1.0001, tickLower / 2)
const sqrtUpper = Math.pow(1.0001, tickUpper / 2)

console.log('=== ДИАПАЗОН ===')
console.log('')
console.log(`  tickLower ${tickLower}  (spacing ${spacing})`)
console.log(`  tickUpper ${tickUpper}`)
console.log(`  цена lower ${Math.pow(1.0001, tickLower).toFixed(6)}`)
console.log(`  цена upper ${Math.pow(1.0001, tickUpper).toFixed(6)}`)
console.log(`  ширина     ±${((Math.pow(1.0001, tickUpper) / Math.pow(1.0001, tickLower) - 1) / 2 * 100).toFixed(2)}%`)
console.log('')

// per unit L (in human units), amounts needed
const a0per = 1 / sqrtPraw - 1 / sqrtUpper
const a1per = sqrtPraw - sqrtLower
const slisAvail = Number(formatEther(slis)) * 0.999
const wbnbAvail = Number(formatEther(wbnb)) * 0.999
const L0 = slisAvail / a0per
const L1 = wbnbAvail / a1per
const L = Math.min(L0, L1)

console.log('=== РАЗМЕР ПОЗИЦИИ ===')
console.log('')
console.log(`  по slisBNB: L = ${L0.toFixed(8)}`)
console.log(`  по WBNB:    L = ${L1.toFixed(8)}`)
console.log(`  берём min:  L = ${L.toFixed(8)}   (${L0 < L1 ? 'ограничивает slisBNB' : 'ограничивает WBNB'})`)
console.log('')
const need0 = L * a0per
const need1 = L * a1per
console.log(`  потребуется slisBNB ${need0.toFixed(8)}  (есть ${slisF.toFixed(8)})`)
console.log(`  потребуется WBNB    ${need1.toFixed(8)}  (есть ${wbnbF.toFixed(8)})`)
console.log('')

const Lraw = BigInt(Math.floor(L * 1e18))
console.log(`  L (raw) = ${Lraw}`)
if (Lraw <= 0n) throw new Error('L too small')
console.log('')

// ---- approve
console.log('=== APPROVALS ===')
console.log('')
for (const [name, token, amt] of [['slisBNB', SLIS, slis], ['WBNB', WBNB, wbnb]]) {
  const a = await pub.readContract({ address: token, abi: ERC, functionName: 'allowance', args: [account.address, POOL] })
  if (a >= amt) {
    console.log(`  ${name} уже одобрен (${formatEther(a)})`)
    continue
  }
  const gp = await pub.getGasPrice()
  const data = encodeFunctionData({ abi: ERC, functionName: 'approve', args: [POOL, amt] })
  if (DRY) {
    console.log(`  ${name} approve DRY`)
    continue
  }
  const hash = await wallet.sendTransaction({ to: token, data, gas: 100_000n, gasPrice: gp })
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
  console.log(`  ${name} approve ${rc.status}`)
}
console.log('')

// ---- mint
console.log('=== MINT ===')
console.log('')
const mintData = encodeFunctionData({
  abi: POOL_ABI,
  functionName: 'mint',
  args: [account.address, tickLower, tickUpper, Lraw],
})
try {
  const sim = await pub.call({ account: account.address, to: POOL, data: mintData })
  console.log(`  [sim OK] вернул ${sim.data.slice(0, 200)}`)
  // decode amount0, amount1
  const w = []
  for (let i = 0; i < 2; i++) w.push(BigInt('0x' + sim.data.slice(2 + i * 64, 2 + (i + 1) * 64)))
  console.log(`  amount0 (slisBNB) ${formatEther(w[0])}`)
  console.log(`  amount1 (WBNB)    ${formatEther(w[1])}`)
} catch (e) {
  console.log(`  [SIM FAIL] ${e.shortMessage || e.message}`)
  throw new Error('mint simulation failed')
}

const gp = await pub.getGasPrice()
const gas = await pub.estimateGas({ account: account.address, to: POOL, data: mintData })
console.log(`  gas ${gas} = $${((Number(gas * gp) / 1e18) * 552.86).toFixed(5)}`)

if (DRY) {
  console.log('  DRY: mint не отправлен')
  process.exit(0)
}

const hash = await wallet.sendTransaction({ to: POOL, data: mintData, gas: (gas * 13n) / 10n, gasPrice: gp })
console.log(`  tx ${hash}`)
const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
console.log(`  status ${rc.status} block ${rc.blockNumber}`)
if (rc.status !== 'success') throw new Error('mint failed')

console.log('')
console.log('=== ПОСЛЕ MINT ===')
console.log('')
const liq = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' })
console.log(`  liquidity пула   ${liq}`)
console.log(`  slisBNB остаток  ${formatEther(await pub.readContract({ address: SLIS, abi: ERC, functionName: 'balanceOf', args: [account.address] }))}`)
console.log(`  WBNB остаток     ${formatEther(await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] }))}`)
const bnbEnd = await pub.getBalance({ address: account.address })
console.log(`  BNB              ${formatEther(bnbEnd)} = $${(Number(formatEther(bnbEnd)) * 552.86).toFixed(2)}`)
console.log('')
if (liq === 0n) {
  console.log('  ВНИМАНИЕ: liquidity всё ещё 0. Значит mint не зачислся, хотя tx')
  console.log('  прошёл. Это был бы баг контракта.')
} else {
  console.log('  LIQUIDITY > 0. Пул ЖИВОЙ. Дальше — своп через него.')
}