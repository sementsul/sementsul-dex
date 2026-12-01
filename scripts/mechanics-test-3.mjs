#!/usr/bin/env node
/**
 * STAGE 3 (retry): buy slisBNB with the working signature.
 *
 * The first attempt failed because I used the SwapRouter02 struct WITHOUT a
 * deadline. Probing showed Pancake's router actually accepts the CLASSIC
 * SwapRouter struct WITH deadline. Best route: 0.01% pool.
 *
 * amountOutMinimum is 99% of the quote, not 0 — a $8 trade does not need to
 * donate money to a sandwich bot.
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

const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const ROUTER = '0x1b81D678ffb9C0263b24A97847620C99d213eB14'
const FEE = 100

const ABI01 = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)',
])
const ERC = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
])

const wbnbBal = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] })
const AMOUNT = wbnbBal
const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200)

console.log('=== ПОДГОТОВКА ===')
console.log('')
console.log(`  WBNB на кошельке  ${formatEther(wbnbBal)}`)
const allow = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'allowance', args: [account.address, ROUTER] })
console.log(`  allowance         ${formatEther(allow)}`)
if (allow < AMOUNT) {
  console.log('  нужно approve')
  const gp = await pub.getGasPrice()
  const data = encodeFunctionData({ abi: ERC, functionName: 'approve', args: [ROUTER, AMOUNT] })
  if (!DRY) {
    const hash = await wallet.sendTransaction({ to: WBNB, data, gas: 100_000n, gasPrice: gp })
    const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
    console.log(`  approve ${rc.status}  ${hash}`)
  }
}
console.log('')

// quote
const callData = encodeFunctionData({
  abi: ABI01,
  functionName: 'exactInputSingle',
  args: [
    {
      tokenIn: WBNB,
      tokenOut: SLIS,
      fee: FEE,
      recipient: account.address,
      deadline,
      amountIn: AMOUNT,
      amountOutMinimum: 0n,
      sqrtPriceLimitX96: 0n,
    },
  ],
})
const q = await pub.call({ account: account.address, to: ROUTER, data: callData })
const quoted = BigInt(q.data)
console.log('=== СВОП WBNB -> slisBNB ===')
console.log('')
console.log(`  вложим    ${formatEther(AMOUNT)} WBNB`)
console.log(`  получим   ${formatEther(quoted)} slisBNB`)
console.log(`  курс      ${(Number(formatEther(AMOUNT)) / Number(formatEther(quoted))).toFixed(6)} WBNB/slisBNB`)

const minOut = (quoted * 99n) / 100n
console.log(`  минимум   ${formatEther(minOut)} (99%)`)
console.log('')

const gp = await pub.getGasPrice()
const swapData = encodeFunctionData({
  abi: ABI01,
  functionName: 'exactInputSingle',
  args: [
    {
      tokenIn: WBNB,
      tokenOut: SLIS,
      fee: FEE,
      recipient: account.address,
      deadline,
      amountIn: AMOUNT,
      amountOutMinimum: minOut,
      sqrtPriceLimitX96: 0n,
    },
  ],
})
const gas = await pub.estimateGas({ account: account.address, to: ROUTER, data: swapData })
console.log(`  gas ${gas} = $${((Number(gas * gp) / 1e18) * 552.86).toFixed(5)}`)

if (DRY) {
  console.log('  DRY: не отправлено')
  process.exit(0)
}

const hash = await wallet.sendTransaction({
  to: ROUTER,
  data: swapData,
  gas: (gas * 13n) / 10n,
  gasPrice: gp,
})
console.log(`  tx ${hash}`)
const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
console.log(`  status ${rc.status} block ${rc.blockNumber}`)
if (rc.status !== 'success') throw new Error('swap failed')

const slisBal = await pub.readContract({ address: SLIS, abi: ERC, functionName: 'balanceOf', args: [account.address] })
const wbnbAfter = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] })
console.log('')
console.log('=== ИТОГ ===')
console.log('')
console.log(`  WBNB      ${formatEther(wbnbAfter)}`)
console.log(`  slisBNB   ${formatEther(slisBal)}`)
console.log('')
const bnb = await pub.getBalance({ address: account.address })
console.log(`  BNB       ${formatEther(bnb)} = $${(Number(formatEther(bnb)) * 552.86).toFixed(2)}`)
console.log('')
console.log('  Теперь есть оба токена. Следующий шаг — mint в наш пул.')