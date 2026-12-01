#!/usr/bin/env node
/**
 * СОЗДАНИЕ ПУЛА BTW/USDT тира 0.25% С ЗАЛИВКОЙ ЛИКВИДНОСТИ.
 *
 * Шаги:
 *   1. WBNB -> USDT   через Pancake V3, тир 0.01%
 *   2. USDT -> BTW    через Uniswap V3, тир 0.30%
 *   3. createPool BTW/USDT 0.25% в нашей фабрике
 *   4. approve BTW и USDT на пул
 *   5. mintInitial — цена и ликвидность ОДНОЙ транзакцией
 *
 * Почему mintInitial, а не createPool + initializePrice + mint:
 * createPool создаёт пул БЕЗ цены, и между вызовами цену мог бы
 * выставить любой. mintInitial пишет цену и ликвидность атомарно.
 *
 * Полоса 7450..7550 = ±0.5012%. Цена 7498 почти ровно в середине —
 * проверено: 2.11667 против границ 2.10636 и 2.12753.
 */
import { readFileSync } from 'node:fs'
import { createWalletClient, createPublicClient, http, parseAbi, formatUnits, formatEther, parseUnits } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { bsc } from 'viem/chains'

const RPC = 'https://bsc-rpc.publicnode.com'
const FACTORY = '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const PANCAKE_V3_ROUTER = '0x1b81D678ffb9C0263b24A97847620C99d213eB14'
const UNI_SWAPROUTER02 = '0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2'

const FEE_OURS = 2500          // 0.25%
const FEE_PANCAKE = 100        // 0.01% для WBNB/USDT
const FEE_UNI = 3000           // 0.30% для BTW/USDT
const TICK_LOWER = 7450
const TICK_UPPER = 7550

const GAS_MAX = 500_000n
const GAS_PRICE = 50_000_000n  // 0.05 gwei в wei

// ---- ключ ----
const env = {}
for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/)
  if (m) env[m[1]] = m[2]
}
const account = privateKeyToAccount(env.BOT_PRIVATE_KEY)

const pub = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })
const wallet = createWalletClient({ chain: bsc, account, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })

const ERC = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function decimals() view returns (uint8)',
])
const FACTORY_ABI = parseAbi([
  'function createPool(address,address,uint24) returns (address)',
  'function getPool(address,address,uint24) view returns (address)',
])
const POOL_ABI = parseAbi([
  'function mintInitial(uint160,int24,int24,uint128) returns (uint256,uint256)',
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function liquidity() view returns (uint128)',
])
// SwapRouter02 — без deadline
const SWAP02_ABI = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
])
// SwapRouter v1 — с deadline
const SWAPV1_ABI = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
])

const log = (...a) => console.log(...a)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function txSend(name, fn) {
  const hash = await fn()
  log('      tx ' + hash)
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
  log('      статус ' + rc.status + '  блок ' + rc.blockNumber + '  газ ' + rc.gasUsed)
  if (rc.status !== 'success') throw new Error(name + ' REVERTED')
  return rc
}

// какие роутеры понимают какую форму exactInputSingle
async function detectSwapStyle(addr) {
  const code = (await pub.getCode({ address: addr })).toLowerCase()
  // селекторы считаем сами, чтобы не гадать
  const { keccak256, toBytes } = await import('viem')
  const selV1 = keccak256(toBytes('exactInputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160))')).slice(2, 10)
  const selV2 = keccak256(toBytes('exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))')).slice(2, 10)
  return {
    v1: code.includes(selV1),
    v2: code.includes(selV2),
    selV1: '0x' + selV1,
    selV2: '0x' + selV2,
  }
}

function sqrtBigInt(n) {
  if (n < 2n) return n
  let x = n, y = (x + 1n) / 2n
  while (y < x) { x = y; y = (x + n / x) / 2n }
  return x
}
const Q96 = 2n ** 96n
function sqrtX96AtTick(tick) {
  // sqrt(1.0001^tick) * 2^96, с достаточной точностью через BigInt
  // 1.0001 = 10001/10000
  const num = 10001n, den = 10000n
  const n = BigInt(Math.abs(tick))
  let q = (num ** n) * Q96 * Q96 / (den ** n)   // price * 2^192
  return sqrtBigInt(q)
}

async function main() {
  log('=== СОЗДАНИЕ ПУЛА BTW/USDT 0.25% ===')
  log('')
  log('  кошелёк ' + account.address)
  log('  фабрика ' + FACTORY)
  log('')

  // ─── стили роутеров ────────────────────────────────────────────────────
  const pkStyle = await detectSwapStyle(PANCAKE_V3_ROUTER)
  const uniStyle = await detectSwapStyle(UNI_SWAPROUTER02)
  log('  Pancake V3 router: v1(deadline)=' + pkStyle.v1 + ' v2=' + pkStyle.v2)
  log('  Uniswap SwapRouter02: v1=' + uniStyle.v1 + ' v2(no deadline)=' + uniStyle.v2)
  log('')

  const startBnb = await pub.getBalance({ address: account.address })
  log('  BNB на газ: ' + formatEther(startBnb) + '  (~$' + (Number(formatEther(startBnb)) * 552.86).toFixed(2) + ')')
  log('')

  // ─── ШАГ 1: WBNB -> USDT ──────────────────────────────────────────────
  log('  1/5 swap WBNB -> USDT (Pancake V3, 0.01%)')
  const wbnbBal = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  log('      WBNB есть ' + formatUnits(wbnbBal, 18))

  if (wbnbBal > 0n) {
    const al = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'allowance', args: [account.address, PANCAKE_V3_ROUTER] })
    if (al < wbnbBal) {
      log('      approve WBNB -> Pancake router')
      await txSend('approve WBNB', () => wallet.writeContract({
        address: WBNB, abi: ERC, functionName: 'approve', args: [PANCAKE_V3_ROUTER, wbnbBal],
      }))
    }
    const minOut = (wbnbBal * 540n) / 1000n  // грубая защита: не меньше 0.54 * 1e18 USDT за WBNB
    const P = { tokenIn: WBNB, tokenOut: USDT, fee: FEE_PANCAKE, recipient: account.address, amountIn: wbnbBal, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n }
    const P1 = { ...P, deadline: BigInt(Math.floor(Date.now() / 1000) + 1200) }
    await txSend('swap WBNB->USDT', () =>
      pkStyle.v1
        ? wallet.writeContract({ address: PANCAKE_V3_ROUTER, abi: SWAPV1_ABI, functionName: 'exactInputSingle', args: [P1] })
        : wallet.writeContract({ address: PANCAKE_V3_ROUTER, abi: SWAP02_ABI, functionName: 'exactInputSingle', args: [P] })
    )
  }
  const usdtAfter1 = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  log('      USDT теперь ' + formatUnits(usdtAfter1, 18))
  log('')

  // ─── ШАГ 2: USDT -> BTW (половина) ────────────────────────────────────
  log('  2/5 swap USDT -> BTW (Uniswap V3, 0.30%), половина USDT')
  const halfUsdt = (usdtAfter1 * 50n) / 100n
  const alU = await pub.readContract({ address: USDT, abi: ERC, functionName: 'allowance', args: [account.address, UNI_SWAPROUTER02] })
  if (alU < halfUsdt) {
    log('      approve USDT -> Uniswap router')
    await txSend('approve USDT', () => wallet.writeContract({
      address: USDT, abi: ERC, functionName: 'approve', args: [UNI_SWAPROUTER02, halfUsdt],
    }))
  }
  // минимум BTW: цена ~2.1167, ждём не хуже 2.35 USDT за BTW (запас 10%)
  const minBtw = (halfUsdt * 10000n) / 23500n
  const U = { tokenIn: USDT, tokenOut: BTW, fee: FEE_UNI, recipient: account.address, amountIn: halfUsdt, amountOutMinimum: minBtw, sqrtPriceLimitX96: 0n }
  const U1 = { ...U, deadline: BigInt(Math.floor(Date.now() / 1000) + 1200) }
  await txSend('swap USDT->BTW', () =>
    uniStyle.v2
      ? wallet.writeContract({ address: UNI_SWAPROUTER02, abi: SWAP02_ABI, functionName: 'exactInputSingle', args: [U] })
      : wallet.writeContract({ address: UNI_SWAPROUTER02, abi: SWAPV1_ABI, functionName: 'exactInputSingle', args: [U1] })
  )
  const btwBal = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const usdtBal = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  log('      BTW  ' + formatUnits(btwBal, 18))
  log('      USDT ' + formatUnits(usdtBal, 18))
  log('')

  // ─── ШАГ 3: createPool ────────────────────────────────────────────────
  log('  3/5 createPool BTW/USDT 0.25%')
  let pool = await pub.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'getPool', args: [BTW, USDT, FEE_OURS] })
  if (pool === '0x0000000000000000000000000000000000000000') {
    await txSend('createPool', () => wallet.writeContract({
      address: FACTORY, abi: FACTORY_ABI, functionName: 'createPool', args: [BTW, USDT, FEE_OURS],
    }))
    pool = await pub.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'getPool', args: [BTW, USDT, FEE_OURS] })
  } else {
    log('      пул уже был: ' + pool)
  }
  log('      пул ' + pool)
  log('')

  // ─── ШАГ 4: approve оба токена ────────────────────────────────────────
  log('  4/5 approve BTW и USDT на пул')
  for (const [nm, tok, amt] of [['BTW', BTW, btwBal], ['USDT', USDT, usdtBal]]) {
    const a = await pub.readContract({ address: tok, abi: ERC, functionName: 'allowance', args: [account.address, pool] })
    if (a >= amt) { log('      ' + nm + ' allowance уже есть'); continue }
    log('      approve ' + nm)
    await txSend('approve ' + nm, () => wallet.writeContract({
      address: tok, abi: ERC, functionName: 'approve', args: [pool, amt],
    }))
  }
  log('')

  // ─── ШАГ 5: mintInitial ───────────────────────────────────────────────
  log('  5/5 mintInitial')
  // цена = как в Uniswap сейчас
  const UNI_POOL = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'
  const s0 = await pub.readContract({ address: UNI_POOL, abi: parseAbi(['function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)']), functionName: 'slot0' })
  const SQRT_P = s0[0]
  const price = Number(SQRT_P) ** 2 / 2 ** 192
  log('      цена Uniswap ' + price.toPrecision(10) + ' USDT за BTW')
  log('      sqrtPriceX96 ' + SQRT_P.toString())

  // проверяем, что цена внутри полосы
  const spLower = sqrtX96AtTick(TICK_LOWER)
  const spUpper = sqrtX96AtTick(TICK_UPPER)
  log('      sqrtLower    ' + spLower.toString())
  log('      sqrtUpper    ' + spUpper.toString())
  if (SQRT_P <= spLower || SQRT_P >= spUpper) {
    throw new Error('ЦЕНА ВНЕ ПОЛОСЫ — mintInitial дал бы позицию в одном токене')
  }

  // L из балансов: token0 = BTW (меньший адрес), token1 = USDT
  const [t0] = BTW.toLowerCase() < USDT.toLowerCase() ? [BTW, USDT] : [USDT, BTW]
  const isBtwToken0 = t0.toLowerCase() === BTW.toLowerCase()
  log('      token0 = ' + (isBtwToken0 ? 'BTW' : 'USDT'))

  const L_from_t1 = (usdtBal * Q96) / (SQRT_P - spLower)                 // ограничение по USDT
  const L_from_t0 = (btwBal * SQRT_P * spUpper) / ((spUpper - SQRT_P) * Q96) // ограничение по BTW
  const L = L_from_t1 < L_from_t0 ? L_from_t1 : L_from_t0
  log('      L по USDT ' + L_from_t1.toString())
  log('      L по BTW  ' + L_from_t0.toString())
  log('      берём min ' + L.toString())
  if (L <= 0n) throw new Error('L = 0, нечего заливать')

  await txSend('mintInitial', () => wallet.writeContract({
    address: pool, abi: POOL_ABI, functionName: 'mintInitial',
    args: [SQRT_P, TICK_LOWER, TICK_UPPER, L],
  }))

  // ─── ИТОГ ─────────────────────────────────────────────────────────────
  log('')
  log('=== ГОТОВО ===')
  const liq = await pub.readContract({ address: pool, abi: POOL_ABI, functionName: 'liquidity' })
  const s0after = await pub.readContract({ address: pool, abi: POOL_ABI, functionName: 'slot0' })
  const priceAfter = Number(s0after[0]) ** 2 / 2 ** 192
  const btwAfter = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const usdtAfter = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const bnbAfter = await pub.getBalance({ address: account.address })

  log('  пул        ' + pool)
  log('  цена       ' + priceAfter.toPrecision(10) + ' USDT за BTW')
  log('  тик        ' + s0after[1])
  log('  liquidity  ' + liq.toString())
  log('')
  log('  остаток BTW  ' + formatUnits(btwAfter, 18))
  log('  остаток USDT ' + formatUnits(usdtAfter, 18))
  log('  остаток BNB  ' + formatEther(bnbAfter))
  log('')
  log('  потрачено газа: ' + (Number(formatEther(startBnb)) - Number(formatEther(bnbAfter))).toFixed(8) + ' BNB')
  log('  ссылка: https://bscscan.com/address/' + pool)
}

main().catch((e) => {
  console.error('ОШИБКА: ' + (e.shortMessage ?? e.message))
  if (e.details) console.error('детали: ' + e.details)
  process.exit(1)
})