#!/usr/bin/env node
/**
 * FINAL STAGE: collect the fees, then burn, and verify the whole loop closes.
 *
 * The swap moved tick 378 -> 393 and raised feeGrowthGlobal1, so fees accrued.
 * If collect pays out and burn returns the tokens, then every part of the
 * contract has now executed successfully on mainnet at least once.
 */
import { createPublicClient, createWalletClient, http, parseAbi, encodeFunctionData, formatEther } from 'viem'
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
  'function collect(address,int24,int24,uint128,uint128) returns (uint128,uint128)',
  'function burn(int24,int24,uint128) returns (uint256,uint256)',
  'function liquidity() view returns (uint128)',
])

const TICK_LOWER = 300
const TICK_UPPER = 500

async function send(label, req) {
  const data = encodeFunctionData(req)
  try {
    const sim = await pub.call({ account: account.address, to: req.address, data })
    console.log(`  [sim OK] ${label}`)
    return { data, sim }
  } catch (e) {
    console.log(`  [SIM FAIL] ${label}: ${e.shortMessage || e.message}`)
    return null
  }
}

async function exec(label, data, to) {
  const gp = await pub.getGasPrice()
  const gas = await pub.estimateGas({ account: account.address, to, data })
  console.log(`     gas ${gas} = $${((Number(gas * gp) / 1e18) * 552.86).toFixed(5)}`)
  if (DRY) {
    console.log('     DRY')
    return null
  }
  const hash = await wallet.sendTransaction({ to, data, gas: (gas * 14n) / 10n, gasPrice: gp })
  console.log(`     tx ${hash}`)
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
  console.log(`     status ${rc.status} block ${rc.blockNumber}`)
  return rc
}

console.log('=== ДО ===')
console.log('')
const slis0 = await pub.readContract({ address: SLIS, abi: ERC, functionName: 'balanceOf', args: [account.address] })
const wbnb0 = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] })
const liq0 = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' })
console.log(`  slisBNB  ${formatEther(slis0)}`)
console.log(`  WBNB     ${formatEther(wbnb0)}`)
console.log(`  liquidity ${liq0}`)
console.log('')

const MAXU = 2n ** 128n - 1n

console.log('=== COLLECT (забрать комиссии) ===')
console.log('')
const cReq = await send('collect', {
  address: POOL,
  abi: POOL_ABI,
  functionName: 'collect',
  args: [account.address, TICK_LOWER, TICK_UPPER, MAXU, MAXU],
})
if (cReq) {
  const w = []
  for (let i = 0; i < 2; i++) w.push(BigInt('0x' + cReq.sim.data.slice(2 + i * 64, 2 + (i + 1) * 64)))
  console.log(`     получим amount0 (slisBNB) ${formatEther(w[0])}`)
  console.log(`     получим amount1 (WBNB)    ${formatEther(w[1])}`)
  const rc = await exec('collect', cReq.data, POOL)
  if (rc && rc.status === 'success') {
    const slisA = await pub.readContract({ address: SLIS, abi: ERC, functionName: 'balanceOf', args: [account.address] })
    const wbnbA = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] })
    console.log('')
    console.log(`  после collect: slisBNB ${formatEther(slisA)}  (было ${formatEther(slis0)})`)
    console.log(`  после collect: WBNB    ${formatEther(wbnbA)}  (было ${formatEther(wbnb0)})`)
  }
}
console.log('')

console.log('=== BURN (вернуть ликвидность) ===')
console.log('')
const liqNow = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' })
const burnAmt = liqNow
const bReq = await send('burn', {
  address: POOL,
  abi: POOL_ABI,
  functionName: 'burn',
  args: [TICK_LOWER, TICK_UPPER, burnAmt],
})
if (bReq) {
  const w = []
  for (let i = 0; i < 2; i++) w.push(BigInt('0x' + bReq.sim.data.slice(2 + i * 64, 2 + (i + 1) * 64)))
  console.log(`     вернёт amount0 (slisBNB) ${formatEther(w[0])}`)
  console.log(`     вернёт amount1 (WBNB)    ${formatEther(w[1])}`)
  const rc = await exec('burn', bReq.data, POOL)
  if (rc && rc.status === 'success') {
    const slisB = await pub.readContract({ address: SLIS, abi: ERC, functionName: 'balanceOf', args: [account.address] })
    const wbnbB = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] })
    const liqEnd = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' })
    console.log('')
    console.log('=== ИТОГ ===')
    console.log('')
    console.log(`  slisBNB   ${formatEther(slisB)}`)
    console.log(`  WBNB      ${formatEther(wbnbB)}`)
    console.log(`  liquidity ${liqEnd}`)
    console.log('')
    if (liqEnd === 0n) {
      console.log('  liquid = 0 — позиция закрыта полностью.')
    }
  }
}
console.log('')
const bnb = await pub.getBalance({ address: account.address })
console.log(`  BNB ${formatEther(bnb)} = $${(Number(formatEther(bnb)) * 552.86).toFixed(2)}`)