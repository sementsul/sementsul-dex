#!/usr/bin/env node
/**
 * ШАГ 0: ПРОВЕРКА ИНФРАСТРУКТУРЫ (ничего не тратит).
 *
 * Проверяем:
 *   1. Какие роутеры реально существуют на BSC и умеют exactInputSingle.
 *   2. Есть ли уже наш пул BTW/USDT тира 0.25%.
 *   3. Нет ли у BTW налога на перевод.
 *   4. Считаем sqrtPriceX96 и тики — БЕЗ транзакций.
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, http, parseAbi, formatUnits, formatEther } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { bsc } from 'viem/chains'

const RPC = 'https://bsc-rpc.publicnode.com'
const FACTORY = '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const UNI_POOL = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'

// кандидаты роутеров
const ROUTERS = {
  'Pancake V3 SwapRouter': '0x1b81D678ffb9C0263b24A97847620C99d213eB14',
  'Pancake SmartRouter': '0x13f4EA83D0bd40E75C8222255bc855a974568Dd4',
  'Uniswap SwapRouter02': '0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2',
  'Uniswap SwapRouter (v1)': '0x83e0972f8d5F5f5F5bE7c6b6b6e6e6e6e6e6e6e6',
}

const env = {}
for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/)
  if (m) env[m[1]] = m[2]
}
const account = privateKeyToAccount(env.BOT_PRIVATE_KEY)

const pub = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 60000, retryCount: 3 }) })

const ERC = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
])
const FACTORY_ABI = parseAbi([
  'function getPool(address,address,uint24) view returns (address)',
  'function tickSpacingFor(uint24) view returns (int24)',
])

console.log('=== ШАГ 0: ПРОВЕРКА ИНФРАСТРУКТУРЫ ===')
console.log('')
console.log('  кошелёк ' + account.address)
console.log('')

// ─── 1. роутеры ──────────────────────────────────────────────────────────
console.log('=== РОУТЕРЫ ===')
console.log('')
for (const [name, addr] of Object.entries(ROUTERS)) {
  try {
    const code = await pub.getCode({ address: addr })
    const hasCode = code && code !== '0x'
    console.log('  ' + name.padEnd(26) + ' ' + addr + '  ' + (hasCode ? 'код есть (' + ((code.length - 2) / 2) + ' байт)' : 'НЕТ КОДА'))
  } catch (e) {
    console.log('  ' + name.padEnd(26) + ' ' + addr + '  ошибка')
  }
}
console.log('')

// ─── 2. наш пул уже есть? ────────────────────────────────────────────────
console.log('=== ПУЛ В НАШЕЙ ФАБРИКЕ ===')
console.log('')
const FEE = 2500
const spacing = await pub.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'tickSpacingFor', args: [FEE] })
const existing = await pub.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'getPool', args: [BTW, USDT, FEE] })
console.log('  тир 0.25%, tickSpacing = ' + spacing)
console.log('  существующий пул: ' + (existing === '0x0000000000000000000000000000000000000000' ? 'НЕТ (можно создавать)' : existing))
console.log('')

// ─── 3. цена и тики ──────────────────────────────────────────────────────
console.log('=== РАСЧЁТ ЦЕНЫ И ТИКОВ ===')
console.log('')

const slot0abi = parseAbi(['function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)'])
const slot0 = await pub.readContract({ address: UNI_POOL, abi: slot0abi, functionName: 'slot0' })
const sqrtPuni = slot0[0]
const tickUni = slot0[1]
const price = Number(sqrtPuni) ** 2 / 2 ** 192
console.log('  цена из Uniswap      ' + price.toPrecision(10) + ' USDT за 1 BTW')
console.log('  тик Uniswap          ' + tickUni)
console.log('  контроль: 1.0001^tick = ' + (1.0001 ** Number(tickUni)).toPrecision(10))
console.log('')

// token0/token1
const [t0, t1] = BTW.toLowerCase() < USDT.toLowerCase() ? [BTW, USDT] : [USDT, BTW]
console.log('  token0 ' + t0 + (t0 === BTW ? ' (BTW)' : ' (USDT)'))
console.log('  token1 ' + t1 + (t1 === BTW ? ' (BTW)' : ' (USDT)'))
console.log('')

// тик, соответствующий цене (оба токена 18 decimals, token0=BTW)
const tickExact = Math.floor(Math.log(price) / Math.log(1.0001))
console.log('  тик от цены          ' + tickExact)

// выравниваем по spacing
const tickLo = Math.floor(tickExact / Number(spacing)) * Number(spacing) - Number(spacing)
const tickHi = tickLo + 2 * Number(spacing)
console.log('  полоса               ' + tickLo + ' .. ' + tickHi)
console.log('  ширина               ' + (tickHi - tickLo) + ' тиков = ' + ((1.0001 ** (tickHi - tickLo) - 1) * 100).toFixed(4) + '%')
console.log('  полуширина           ' + (tickHi - tickLo) / 2 + ' тиков = ' + ((1.0001 ** ((tickHi - tickLo) / 2) - 1) * 100).toFixed(4) + '%')
console.log('')

// sqrtPriceX96 для точной цены (BigInt)
function sqrtBigInt(n) {
  if (n < 2n) return n
  let x = n, y = (x + 1n) / 2n
  while (y < x) { x = y; y = (x + n / x) / 2n }
  return x
}
const sqrtPriceX96 = (() => {
  // price * 2^192, sqrt
  const scaled = BigInt(Math.round(price * 1e18)) * (2n ** 192n) / (10n ** 18n)
  return sqrtBigInt(scaled)
})()
console.log('  sqrtPriceX96         ' + sqrtPriceX96.toString())
console.log('  проверка обратно     ' + (Number(sqrtPriceX96) ** 2 / 2 ** 192).toPrecision(10))
console.log('')

// ─── 4. балансы ──────────────────────────────────────────────────────────
console.log('=== БАЛАНСЫ ===')
console.log('')
const bnb = await pub.getBalance({ address: account.address })
const bwbnb = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] })
const busdt = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
const bbtw = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [account.address] })
console.log('  BNB   ' + formatEther(bnb))
console.log('  WBNB  ' + formatUnits(bwbnb, 18))
console.log('  USDT  ' + formatUnits(busdt, 18))
console.log('  BTW   ' + formatUnits(bbtw, 18))
console.log('')

// ─── 5. налог BTW ────────────────────────────────────────────────────────
console.log('=== ПРОВЕРКА НАЛОГА BTW ===')
console.log('')
console.log('  Ищем известные функции налога:')
const TAX_SIGS = [
  ['0x1d1e6c69', 'buyFee()'],
  ['0x1e6c69a9', 'sellFee()'],
  ['0x9d1a5b95', 'taxFee()'],
  ['0x8a8c523c', 'isExcludedFromFee(address)'],
  ['0x5342acb4', 'totalFee()'],
  ['0xdd62ed3e', 'allowance(address,address)'],
]
let taxFound = false
for (const [sel, name] of TAX_SIGS) {
  if (name.startsWith('allowance')) continue
  try {
    const r = await pub.request({ method: 'eth_call', params: [{ to: BTW, data: sel }, 'latest'] })
    const v = BigInt(r)
    if (v > 0n && v <= 10000n) { console.log('    ' + name + ' = ' + v + '  <<< НАЛОГ'); taxFound = true }
  } catch { /* нет функции */ }
}
if (!taxFound) console.log('    явных функций налога не найдено')
console.log('')

// ─── 6. сколько денег под пул ────────────────────────────────────────────
console.log('=== ПЛАН ===')
console.log('')
const P_BNB = 552.86
const totalUsd = Number(formatEther(bwbnb)) * P_BNB + Number(formatUnits(busdt, 18)) + Number(formatEther(bnb)) * P_BNB
console.log('  всего есть  ~$' + totalUsd.toFixed(2))
console.log('  на пул      ~$' + (totalUsd - 5).toFixed(2) + ' (оставляем ~$5 на газ и запас)')
const half = (totalUsd - 5) / 2
console.log('  на каждую половину $' + half.toFixed(2))
console.log('  нужно BTW    ' + (half / price).toFixed(6))
console.log('  нужно USDT   ' + half.toFixed(2))
console.log('')
console.log('  Транзакции:')
console.log('    1. swap WBNB -> USDT  (Pancake V3, 0.01%)')
console.log('    2. swap USDT -> BTW   (Uniswap V3, 0.3%)')
console.log('    3. createPool BTW/USDT 0.25%')
console.log('    4. approve BTW')
console.log('    5. approve USDT')
console.log('    6. mintInitial (цена + ликвидность одной транзакцией)')
console.log('')
console.log('  Оценка газа: 6 x ~200k = 1.2M газа x 0.05 gwei = 0.00006 BNB = $0.03')
console.log('')