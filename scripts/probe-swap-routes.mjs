#!/usr/bin/env node
/**
 * FIND A WORKING ROUTE WBNB -> slisBNB.
 *
 * SwapRouter02's exactInputSingle reverted with no reason, and the view quote
 * returned null. Likely the struct signature or the router version. So: probe
 * several routers and fee tiers with eth_call until one works, and report which.
 * Gas is cheap; wasted time is not.
 */
import { createPublicClient, http, parseAbi, encodeFunctionData, formatEther } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 40000, retryCount: 2 }) })

const ADMIN = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const AMOUNT = 15_000_000_000_000_000n // 0.015 WBNB

const ROUTERS = {
  'Pancake SwapRouter02': '0x1b81D678ffb9C0263b24A97847620C99d213eB14',
  'Pancake SmartRouter': '0x13f4EA83D0bd40E75C8222255bc855a974568Dd4',
  'Pancake V2 Router': '0x10ED43C718714eb63d5aA57B78B54704E256024E',
  'Thena Router': '0xd4ae6eCA985340Dd434D38F470aCCce4DC78D109',
  'UniswapV3 BSC Router': '0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2',
}

// SwapRouter02 (no deadline, has sqrtPriceLimitX96)
const ABI02 = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)',
])
// classic SwapRouter (has deadline)
const ABI01 = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)',
])
// V2
const ABI2 = parseAbi([
  'function swapExactTokensForTokens(uint256,uint256,address[],address,uint256) returns (uint256[])',
])

const ERC = parseAbi(['function balanceOf(address) view returns (uint256)'])

console.log('=== БАЛАНС ===')
console.log('')
const bal = await c.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [ADMIN] })
console.log(`  WBNB ${formatEther(bal)}`)
console.log('')

const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200)

console.log('=== ПРОБУЮ exactInputSingle (02-формат) ===')
console.log('')
for (const [name, router] of Object.entries(ROUTERS)) {
  for (const fee of [100, 500, 2500, 10000]) {
    try {
      const data = encodeFunctionData({
        abi: ABI02,
        functionName: 'exactInputSingle',
        args: [
          {
            tokenIn: WBNB,
            tokenOut: SLIS,
            fee,
            recipient: ADMIN,
            amountIn: AMOUNT,
            amountOutMinimum: 0n,
            sqrtPriceLimitX96: 0n,
          },
        ],
      })
      const res = await c.call({ account: ADMIN, to: router, data })
      const out = BigInt(res.data)
      console.log(`  ${name.padEnd(24)} fee ${String(fee).padStart(5)}  OK  out=${formatEther(out)}`)
    } catch (e) {
      const msg = (e.shortMessage || e.message || '').replace(/\n/g, ' ').slice(0, 46)
      if (!msg.includes('returned no data') && !msg.includes('reverted')) continue
    }
  }
}
console.log('')

console.log('=== ПРОБУЮ exactInputSingle (01-формат, с deadline) ===')
console.log('')
for (const [name, router] of Object.entries(ROUTERS)) {
  for (const fee of [100, 500, 2500]) {
    try {
      const data = encodeFunctionData({
        abi: ABI01,
        functionName: 'exactInputSingle',
        args: [
          {
            tokenIn: WBNB,
            tokenOut: SLIS,
            fee,
            recipient: ADMIN,
            deadline,
            amountIn: AMOUNT,
            amountOutMinimum: 0n,
            sqrtPriceLimitX96: 0n,
          },
        ],
      })
      const res = await c.call({ account: ADMIN, to: router, data })
      const out = BigInt(res.data)
      console.log(`  ${name.padEnd(24)} fee ${String(fee).padStart(5)}  OK  out=${formatEther(out)}`)
    } catch {}
  }
}
console.log('')

console.log('=== ПРОБУЮ V2 (swapExactTokensForTokens) ===')
console.log('')
for (const [name, router] of Object.entries(ROUTERS)) {
  for (const path of [[WBNB, SLIS]]) {
    try {
      const data = encodeFunctionData({
        abi: ABI2,
        functionName: 'swapExactTokensForTokens',
        args: [AMOUNT, 0n, path, ADMIN, deadline],
      })
      const res = await c.call({ account: ADMIN, to: router, data })
      console.log(`  ${name.padEnd(24)} V2 path  OK  raw=${res.data.slice(0, 20)}`)
    } catch (e) {
      const msg = (e.shortMessage || e.message || '').replace(/\n/g, ' ').slice(0, 44)
      if (msg.includes('reverted')) console.log(`  ${name.padEnd(24)} V2 path  revert: ${msg}`)
    }
  }
}
console.log('')
console.log('=== сколько slisBNB даёт 0.015 WBNB по цене пула ===')
const ps = await c.call({ to: '0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F', data: '0x3850c7bd' })
const sqrtP = BigInt('0x' + ps.data.slice(2, 66))
const price = (Number(sqrtP) / 2 ** 96) ** 2
console.log(`  цена slisBNB/WBNB = ${price.toFixed(9)}`)
console.log(`  0.015 WBNB / ${price.toFixed(6)} = ${(0.015 / price).toFixed(8)} slisBNB`)
console.log('')