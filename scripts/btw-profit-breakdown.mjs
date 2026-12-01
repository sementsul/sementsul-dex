#!/usr/bin/env node
/**
 * РАЗЛОЖЕНИЕ ПРИБЫЛИ: сколько дали комиссии пула, а сколько — рост цены BTW.
 *
 * Это разные вещи, и путать их нельзя:
 *   комиссии — заработок LP, они наши навсегда;
 *   рост цены — это просто переоценка 75 BTW, которые лежат на кошельке,
 *   и они так же легко упадут обратно.
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, http, parseAbi, formatUnits, formatEther } from 'viem'
import { bsc } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'

const RPC = 'https://bsc-rpc.publicnode.com'
const POOL = '0x5B9a6F8C3dEF6E30942d6F80511E5b95345dDCA6'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const Q96 = 2n ** 96n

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
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])

const [s0, liq, fg0, fg1, btwW] = await Promise.all([
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' }),
  pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [me] }),
])

const price = Number(s0[0]) ** 2 / 2 ** 192

// Комиссии: feeGrowthGlobal накопил сумму (fees/L)*2^128 за всё время.
// Умножаем на L и делим на 2^128 — получаем собранное в wei.
const Q128 = 2n ** 128n
const fee0 = (fg0 * liq) / Q128
const fee1 = (fg1 * liq) / Q128

console.log('=== ОТКУДА ПРИБЫЛЬ ===')
console.log('')
console.log('  --- КОМИССИИ ПУЛА (наш реальный заработок LP) ---')
console.log('  feeGrowthGlobal0  ' + fg0.toString())
console.log('  feeGrowthGlobal1  ' + fg1.toString())
console.log('')
console.log('  собрано BTW   ' + formatUnits(fee0, 18))
console.log('  собрано USDT  ' + formatUnits(fee1, 18))
const feeUsd = Number(formatUnits(fee0, 18)) * price + Number(formatUnits(fee1, 18))
console.log('  в долларах    $' + feeUsd.toFixed(4))
console.log('')

// --- рост цены BTW ---
// Я покупал BTW по средней цене, которую можно восстановить:
// получил 143.606113652050247086 BTW за 306.505198076609044473 USDT (половина)
const btwBought = 143.606113652050247086
const usdtSpent = 306.505198076609044473
const buyPrice = usdtSpent / btwBought
const wBtw = Number(formatUnits(btwW, 18))

console.log('  --- ПЕРЕОЦЕНКА BTW НА КОШЕЛЬКЕ ---')
console.log('  куплено по     $' + buyPrice.toFixed(6) + ' за BTW')
console.log('  сейчас         $' + price.toFixed(6) + ' за BTW')
console.log('  изменение      ' + ((price / buyPrice - 1) * 100).toFixed(2) + '%')
console.log('  на кошельке    ' + wBtw.toFixed(6) + ' BTW')
console.log('  переоценка     $' + (wBtw * (price - buyPrice)).toFixed(4))
console.log('')

const totalGain = feeUsd + wBtw * (price - buyPrice)
console.log('  --- ИТОГО ---')
console.log('  комиссии       $' + feeUsd.toFixed(4))
console.log('  переоценка     $' + (wBtw * (price - buyPrice)).toFixed(4))
console.log('  сумма          $' + totalGain.toFixed(4))
console.log('')
console.log('  ВАЖНО: переоценка — это НЕ заработок. Это 75 BTW, которые лежат')
console.log('  на кошельке. Упадут в цене — упадёт и она. Комиссии не упадут.')