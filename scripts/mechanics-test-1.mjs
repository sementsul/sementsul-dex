#!/usr/bin/env node
/**
 * FULL MECHANICS TEST ON MAINNET — the thing that has never been proven.
 *
 * Everything so far tested registration, not trading. This does the whole loop
 * on the pool we created:
 *
 *   1. initializePrice   (pool has no price; mint() requires one)
 *   2. wrap BNB -> WBNB
 *   3. swap BNB -> slisBNB on Pancake V3 (get the second token)
 *   4. approve both
 *   5. mint a narrow position around the current price
 *   6. SWAP THROUGH OUR OWN POOL   <-- the real test
 *   7. collect fees
 *   8. burn
 *
 * Every step simulates with eth_call before sending, and any revert stops the
 * run. Sizes are tiny: about $8.50 per side.
 *
 * Price note: our pool is slisBNB/WBNB with token0 = slisBNB (lower address),
 * so the price is encoded as WBNB-per-slisBNB in raw units, same convention as
 * the Pancake pool we are copying the price from.
 */
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  encodeFunctionData,
  formatEther,
  parseEther,
} from 'viem'
import { bsc } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const DRY = process.argv.includes('--dry-run')
const STAGE = Number(process.argv.find((a) => a.startsWith('--stage='))?.split('=')[1] ?? 99)

const env = readFileSync('.env', 'utf8')
const getEnv = (k) => {
  const m = env.match(new RegExp('^' + k + '=(.*)$', 'm'))
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : null
}
const account = privateKeyToAccount(getEnv('DEPLOYER_KEY').replace(/^0x/, '0x'))

const RPC = 'https://bsc-mainnet.public.blastapi.io'
const transport = http(RPC, { timeout: 60000, retryCount: 3 })
const pub = createPublicClient({ chain: bsc, transport })
const wallet = createWalletClient({ chain: bsc, transport, account })

// ---- addresses
const POOL = '0x8753B695389525DAAa2F3a4bF1bA0F53a90944fC' // our slisBNB/WBNB 0.25%
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const PANCAKE_POOL_001 = '0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F' // price reference
const PANCAKE_ROUTER = '0x1b81D678ffb9C0263b24A97847620C99d213eB14' // SwapRouter02
const PM = POOL // alias

const ERC20 = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function approve(address,uint256) returns (bool)',
  'function allowance(address,address) view returns (uint256)',
])
const WBNB_ABI = parseAbi(['function deposit() payable', 'function withdraw(uint256)'])
const POOL_ABI = parseAbi([
  'function initializePrice(uint160)',
  'function mint(address,int24,int24,uint128) returns (uint256,uint256)',
  'function swap(address,bool,int256,uint160,bytes) returns (int256,int256)',
  'function collect(address,int24,int24,uint128,uint128) returns (uint128,uint128)',
  'function burn(int24,int24,uint128) returns (uint256,uint256)',
  'function liquidity() view returns (uint128)',
  'function tickSpacing() view returns (int24)',
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
])
const PANCAKE_POOL_ABI = parseAbi(['function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)'])
const ROUTER_ABI = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)',
])

const MIN_SQRT = 4295128739n
const MAX_SQRT = 1461446703485210103287273052203988822378723970342n

function log(...a) {
  console.log(...a)
}
function section(t) {
  log('')
  log(`=== ${t} ===`)
  log('')
}

async function gasPrice() {
  return await pub.getGasPrice()
}

async function send(label, req, opts = {}) {
  const gp = await gasPrice()
  const data = encodeFunctionData(req)
  // simulate first
  try {
    await pub.call({ account: account.address, to: req.address, data, value: req.value ?? 0n })
    log(`  [sim OK] ${label}`)
  } catch (e) {
    log(`  [SIM FAIL] ${label}: ${e.shortMessage || e.message}`)
    throw new Error(`simulation failed for ${label}`)
  }
  const gas = await pub.estimateGas({ account: account.address, to: req.address, data, value: req.value ?? 0n })
  const cost = gas * gp
  log(`     gas ${gas} = $${((Number(cost) / 1e18) * 552.86).toFixed(5)}`)
  if (DRY) {
    log('     DRY: не отправлено')
    return null
  }
  const hash = await wallet.sendTransaction({
    to: req.address,
    data,
    value: req.value ?? 0n,
    gas: (gas * 13n) / 10n,
    gasPrice: gp,
  })
  log(`     tx ${hash}`)
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
  log(`     status ${rc.status}, block ${rc.blockNumber}`)
  if (rc.status !== 'success') throw new Error(`${label} reverted on chain`)
  return rc
}

const state = {
  initialized: false,
  wbnb: 0n,
  slis: 0n,
  tickLower: 0,
  tickUpper: 0,
  liquidity: 0n,
}

section('0. СОСТОЯНИЕ ДО ТЕСТА')
const balBnb0 = await pub.getBalance({ address: account.address })
const raw0 = await pub.call({ to: POOL, data: '0x3850c7bd' })
const sqrt0 = BigInt('0x' + raw0.data.slice(2, 66))
log(`  адрес        ${account.address}`)
log(`  BNB          ${formatEther(balBnb0)} = $${(Number(formatEther(balBnb0)) * 552.86).toFixed(2)}`)
log(`  sqrtPriceX96 ${sqrt0}`)
const liq0 = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' })
log(`  liquidity    ${liq0}`)
const spacing = Number(await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'tickSpacing' }))
log(`  tickSpacing  ${spacing}`)
log(`  mode         ${DRY ? 'DRY RUN' : 'LIVE'}`)

// ---------------------------------------------------------------- 1 price
if (STAGE >= 1) {
  section('1. initializePrice — задать цену по рынку Pancake')
  const ps = await pub.readContract({ address: PANCAKE_POOL_001, abi: PANCAKE_POOL_ABI, functionName: 'slot0' })
  const refSqrt = ps[0]
  const refTick = ps[1]
  log(`  Pancake 0.01% pool: sqrtPriceX96 = ${refSqrt}`)
  log(`  Pancake tick = ${refTick}`)
  log(`  цена (slisBNB в WBNB) = ${(Math.pow(1.0001, Number(refTick))).toFixed(9)}`)

  if (sqrt0 !== 0n) {
    log(`  цена УЖЕ задана (${sqrt0}), пропускаю`)
    state.initialized = true
  } else {
    // our pool: token0 = slisBNB, token1 = WBNB (both 18 dec) so the encoding
    // matches Pancake's slisBNB/WBNB pool exactly
    await send('initializePrice', {
      address: POOL,
      abi: POOL_ABI,
      functionName: 'initializePrice',
      args: [refSqrt],
    })
    const raw1 = await pub.call({ to: POOL, data: '0x3850c7bd' })
    const sqrt1 = BigInt('0x' + raw1.data.slice(2, 66))
    log(`  sqrtPriceX96 теперь ${sqrt1}`)
    if (!DRY && sqrt1 === 0n) throw new Error('price not set')
    state.initialized = true
  }
}

// ---------------------------------------------------------------- 2 wrap
section('2. wrap BNB -> WBNB')
const wrapAmount = parseEther('0.0158') // ~$8.7
if (STAGE >= 2 && !DRY) {
  await send('WBNB.deposit', {
    address: WBNB,
    abi: WBNB_ABI,
    functionName: 'deposit',
    value: wrapAmount,
  })
}
const wbnbBal = await pub.readContract({ address: WBNB, abi: ERC20, functionName: 'balanceOf', args: [account.address] })
log(`  WBNB на кошельке: ${formatEther(wbnbBal)}`)
state.wbnb = wbnbBal

// ---------------------------------------------------------------- 3 buy slisBNB
section('3. swap BNB -> slisBNB через Pancake')
const buyAmount = parseEther('0.0150') // ~$8.3
if (STAGE >= 3 && !DRY && wbnbBal > 0n) {
  // swap WBNB -> slisBNB on Pancake 0.01% pool (best price)
  const out = await pub.readContract({
    address: PANCAKE_ROUTER,
    abi: ROUTER_ABI,
    functionName: 'exactInputSingle',
    args: [
      {
        tokenIn: WBNB,
        tokenOut: SLIS,
        fee: 100,
        recipient: account.address,
        amountIn: buyAmount,
        amountOutMinimum: 0n,
        sqrtPriceLimitX96: 0n,
      },
    ],
  }).catch(() => null)
  log(`  котировка (view) ${out}`)
  await send('approve WBNB -> router', {
    address: WBNB,
    abi: ERC20,
    functionName: 'approve',
    args: [PANCAKE_ROUTER, buyAmount],
  })
  await send('swap WBNB->slisBNB', {
    address: PANCAKE_ROUTER,
    abi: ROUTER_ABI,
    functionName: 'exactInputSingle',
    args: [
      {
        tokenIn: WBNB,
        tokenOut: SLIS,
        fee: 100,
        recipient: account.address,
        amountIn: buyAmount,
        amountOutMinimum: 0n,
        sqrtPriceLimitX96: 0n,
      },
    ],
  })
}
const slisBal = await pub.readContract({ address: SLIS, abi: ERC20, functionName: 'balanceOf', args: [account.address] })
state.slis = slisBal
log(`  slisBNB на кошельке: ${formatEther(slisBal)}`)

log('')
log('  Останавливаюсь здесь в этом файле — этапы 4-8 в следующем скрипте,')
log('  чтобы не гнать всё одним куском и видеть состояние между шагами.')