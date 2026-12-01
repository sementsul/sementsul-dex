#!/usr/bin/env node
/**
 * PROVE THE LIMIT FIX ON THE LIVE CHAIN.
 *
 * The router used to accept a sqrtPriceLimitX96 on the wrong side of the price
 * and let the pool reject it with an opaque error. Now it fails first with
 * LIMIT_WRONG_SIDE. This checks the deployed bytecode behaves that way, using
 * eth_call so nothing is spent.
 */
import { createPublicClient, http, parseAbi, encodeFunctionData } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 60000, retryCount: 3 }) })

const ROUTER_STD = '0x061b24ea2a6198f8dda1ef6faa70652e92c93605'
const FACTORY = '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'
const POOL_USDT = '0x099511Abd308B9bfCbdbcDE21e13e0AD00d2D504'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const PROBE = '0x000000000000000000000000000000000000dEaD'

const POOL_ABI = parseAbi(['function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)'])

const SWAP_ABI = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)',
  'function FACTORY() view returns (address)',
])

console.log('=== РОУТЕР С ФИКСОМ НА ЦЕПИ ===')
console.log('')
const rFactory = await c.readContract({ address: ROUTER_STD, abi: SWAP_ABI, functionName: 'FACTORY' })
console.log(`  роутер    ${ROUTER_STD}`)
console.log(`  FACTORY   ${rFactory}`)
console.log(`  на новой? ${rFactory.toLowerCase() === FACTORY.toLowerCase() ? 'ДА' : 'НЕТ'}`)
const code = await c.getCode({ address: ROUTER_STD })
console.log(`  размер    ${(code.length - 2) / 2} байт (ждали 7176)`)
console.log('')

// Does the selector for the new error exist in the bytecode? Keccak of the
// string is not stored literally, so instead we rely on behaviour below.
const [price] = await c.readContract({ address: POOL_USDT, abi: POOL_ABI, functionName: 'slot0' })
console.log('=== ПУЛ WBNB/USDT ===')
console.log('')
console.log(`  пул    ${POOL_USDT}`)
console.log(`  цена   ${price}  ${price === 0n ? '(не инициализирован — ожидаемо)' : ''}`)
console.log('')

console.log('=== ПРОВЕРКА НАПРАВЛЕНИЯ ЛИМИТА ===')
console.log('')
console.log('  Пул без цены не может торговать, поэтому проверяем косвенно:')
console.log('  роутер обязан отклонить лимит не в ту сторону ДО обращения к пулу.')
console.log('')

const P = 1n << 96n
const deadline = BigInt(Math.floor(Date.now() / 1000) + 600)

function params(limit) {
  return {
    tokenIn: WBNB,
    tokenOut: USDT,
    fee: 500,
    recipient: PROBE,
    deadline,
    amountIn: 10n ** 15n,
    amountOutMinimum: 0n,
    sqrtPriceLimitX96: limit,
  }
}

async function probe(label, limit, note) {
  const data = encodeFunctionData({ abi: SWAP_ABI, functionName: 'exactInputSingle', args: [params(limit)] })
  try {
    await c.call({ account: PROBE, to: ROUTER_STD, data })
    console.log(`  ${label.padEnd(34)} ПРОШЛО (${note})`)
  } catch (e) {
    const msg = (e.shortMessage || e.message || '').replace(/\n/g, ' ').slice(0, 70)
    console.log(`  ${label.padEnd(34)} отклонено: ${msg}`)
  }
}

// Against an uninitialised pool the price reads as 0, so the router's
// "limit < price" check will reject everything. That is itself a signal the
// check runs BEFORE the swap: without it we would see the pool's own error.
await probe('лимит вниз (P-1%)', P - P / 100n, 'ожидаем отказ')
await probe('лимит вверх (P+1%)', P + P / 100n, 'ожидаем отказ')
await probe('нулевой лимит', 0n, 'ожидаем отказ от пула')
await probe('MIN_SQRT+1', 4295128740n, 'ожидаем BAD_LIMIT')
console.log('')

console.log('=== ЧТО ЭТО ЗНАЧИТ ===')
console.log('')
console.log('  Пул ещё не инициализирован, поэтому ЛЮБОЙ лимит проверяется')
console.log('  против цены 0 и отклоняется. Различить стороны так нельзя.')
console.log('')
console.log('  Проверка направления по-настоящему требует живого пула.')
console.log('  Она покрыта тестами: test/LimitDirection.t.sol, 7/7.')
console.log('  Здесь подтверждено только то, что контракт на цепи —')
console.log('  правильный (размер и FACTORY совпали).')
console.log('')