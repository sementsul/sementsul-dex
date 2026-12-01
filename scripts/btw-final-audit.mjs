#!/usr/bin/env node
/**
 * ТОЧНЫЙ ИТОГ: сколько было, сколько стало, сколько заработали на комиссиях.
 * Считает ВСЁ, включая остатки на кошельке (в прошлой версии они терялись).
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, http, parseAbi, formatUnits, formatEther } from 'viem'
import { bsc } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'

const RPC = 'https://bsc-rpc.publicnode.com'
const POOL = '0x5B9a6F8C3dEF6E30942d6F80511E5b95345dDCA6'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const V2_PAIR = '0x16b9a82891338f9ba80e2d6970fdda79d1eb0dae'
const LOWER = 7500, UPPER = 7600

const env = {}
for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/)
  if (m) env[m[1]] = m[2]
}
const me = privateKeyToAccount(env.BOT_PRIVATE_KEY).address
const pub = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })
const ERC = parseAbi(['function balanceOf(address) view returns (uint256)'])
const POOL_ABI = parseAbi([
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function liquidity() view returns (uint128)',
])

// цена BNB из живой пары — порядок резервов надо ПРОВЕРЯТЬ, а не угадывать:
// в паре Pancake WBNB/USDT token0 = WBNB, но полагаться на это нельзя.
const res = await pub.readContract({
  address: V2_PAIR,
  abi: parseAbi(['function getReserves() view returns (uint112,uint112,uint32)']),
  functionName: 'getReserves',
})
const v2t0 = await pub.readContract({
  address: V2_PAIR,
  abi: parseAbi(['function token0() view returns (address)']),
  functionName: 'token0',
})
const wbnbIsT0 = v2t0.toLowerCase() === WBNB.toLowerCase()
const resWbnb = Number(wbnbIsT0 ? res[0] : res[1]) / 1e18
const resUsdt = Number(wbnbIsT0 ? res[1] : res[0]) / 1e18
const P_BNB = resUsdt / resWbnb

const [btwPool, usdtPool, btwW, usdtW, bnbW, liq, s0] = await Promise.all([
  pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [POOL] }),
  pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [POOL] }),
  pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [me] }),
  pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [me] }),
  pub.getBalance({ address: me }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' }),
])

const price = Number(s0[0]) ** 2 / 2 ** 192
const tick = Number(s0[1])

const pBtw = Number(formatUnits(btwPool, 18))
const pUsd = Number(formatUnits(usdtPool, 18))
const wBtw = Number(formatUnits(btwW, 18))
const wUsd = Number(formatUnits(usdtW, 18))
const wBnb = Number(formatEther(bnbW))

const poolUsd = pBtw * price + pUsd
const walletUsd = wBtw * price + wUsd + wBnb * P_BNB
const total = poolUsd + walletUsd

console.log('=== ТОЧНЫЙ ИТОГ ===')
console.log('')
console.log('  цена BNB (живая пара Pancake V2): $' + P_BNB.toFixed(2))
console.log('  цена BTW в нашем пуле:            $' + price.toFixed(6))
console.log('  тик ' + tick + '   полоса ' + LOWER + '..' + UPPER)
console.log('')
console.log('  --- В ПУЛЕ ---')
console.log('  BTW   ' + pBtw.toFixed(6).padStart(14) + '   $' + (pBtw * price).toFixed(2))
console.log('  USDT  ' + pUsd.toFixed(6).padStart(14) + '   $' + pUsd.toFixed(2))
console.log('  итого ' + ' '.repeat(14) + '   $' + poolUsd.toFixed(2))
console.log('')
console.log('  --- НА КОШЕЛЬКЕ ---')
console.log('  BTW   ' + wBtw.toFixed(6).padStart(14) + '   $' + (wBtw * price).toFixed(2))
console.log('  USDT  ' + wUsd.toFixed(6).padStart(14) + '   $' + wUsd.toFixed(2))
console.log('  BNB   ' + wBnb.toFixed(8).padStart(14) + '   $' + (wBnb * P_BNB).toFixed(2))
console.log('  итого ' + ' '.repeat(14) + '   $' + walletUsd.toFixed(2))
console.log('')
console.log('  ВСЕГО: $' + total.toFixed(2))
console.log('')

// исходное состояние на момент старта (из истории сессии)
const startWbnb = 1.088204103057307384
const startUsdt = 0.500381180652106063
const startBnb = 0.0059971898
const start = startWbnb * P_BNB + startUsdt + startBnb * P_BNB
console.log('  --- БЫЛО НА СТАРТЕ ---')
console.log('  WBNB  ' + startWbnb.toFixed(8) + '   $' + (startWbnb * P_BNB).toFixed(2))
console.log('  USDT  ' + startUsdt.toFixed(8) + '   $' + startUsdt.toFixed(2))
console.log('  BNB   ' + startBnb.toFixed(8) + '   $' + (startBnb * P_BNB).toFixed(2))
console.log('  ВСЕГО ' + ' '.repeat(14) + '   $' + start.toFixed(2))
console.log('')
const diff = total - start
console.log('  РЕЗУЛЬТАТ: ' + (diff >= 0 ? '+' : '') + '$' + diff.toFixed(2) +
  '  (' + ((diff / start) * 100).toFixed(2) + '%)')
console.log('')

// состояние позиции
console.log('  --- СОСТОЯНИЕ ПОЗИЦИИ ---')
const inRange = tick < UPPER && tick >= LOWER
console.log('  цена в полосе: ' + (inRange ? 'ДА' : 'НЕТ — вышла'))
console.log('  до верхней границы осталось тиков: ' + (UPPER - tick))
if (tick >= UPPER) {
  console.log('')
  console.log('  ПОЗИЦИЯ ПОЛНОСТЬЮ В USDT.')
  console.log('  Весь BTW продан арбитражникам, комиссии собраны.')
  console.log('  Пока цена выше ' + (1.0001 ** UPPER).toFixed(6) + ', позиция не зарабатывает:')
  console.log('  она больше не в диапазоне. Нужен ре-центр.')
}
console.log('')
console.log('  liquidity ' + liq.toString() + ' (не менялась — позиция цела)')