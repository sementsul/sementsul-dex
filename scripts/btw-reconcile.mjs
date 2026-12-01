#!/usr/bin/env node
/**
 * РАЗБОР ГДЕ ДЕНЬГИ — полная сверка.
 *
 * 1. Балансы пула в цепи прямо сейчас.
 * 2. Ожидаемые балансы из L и цены — сходится ли.
 * 3. История переводов BTW/USDT через пул (Etherscan v2) — были ли чужие свопы.
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, http, parseAbi, formatUnits, formatEther } from 'viem'
import { bsc } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'

const RPC = 'https://bsc-rpc.publicnode.com'
const POOL = '0x5B9a6F8C3dEF6E30942d6F80511E5b95345dDCA6'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const LOWER = 7500
const UPPER = 7600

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

const Q96 = 2n ** 96n
function sqrtBigInt(n) { if (n < 2n) return n; let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n } return x }
function sqrtX96AtTick(tick) {
  const n = BigInt(Math.abs(tick))
  const priceQ192 = tick < 0 ? (10000n ** n * Q96 * Q96) / (10001n ** n) : (10001n ** n * Q96 * Q96) / (10000n ** n)
  return sqrtBigInt(priceQ192)
}

const [btwPool, usdtPool, liq, s0, blockNum] = await Promise.all([
  pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [POOL] }),
  pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [POOL] }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' }),
  pub.getBlockNumber(),
])

const sp = s0[0]
const tick = Number(s0[1])
const price = Number(sp) ** 2 / 2 ** 192

console.log('=== СВЕРКА В ЦЕПИ (блок ' + blockNum + ') ===')
console.log('')
console.log('  tick         ' + tick)
console.log('  цена         1 BTW = ' + price.toPrecision(10) + ' USDT')
console.log('  liquidity    ' + liq.toString())
console.log('')
console.log('  баланс пула BTW   ' + formatUnits(btwPool, 18))
console.log('  баланс пула USDT  ' + formatUnits(usdtPool, 18))
console.log('')

// ожидаемые балансы из L и полосы 7500..7600
const spL = sqrtX96AtTick(LOWER)
const spU = sqrtX96AtTick(UPPER)
const L = liq
let exp0 = 0n, exp1 = 0n
if (sp <= spL) {
  exp0 = (L * (spU - spL) * Q96) / (spU * spL)
} else if (sp >= spU) {
  exp1 = (L * (spU - spL)) / Q96
} else {
  exp0 = (L * (spU - sp) * Q96) / (spU * sp)
  exp1 = (L * (sp - spL)) / Q96
}
console.log('  === ОЖИДАЕМ ИЗ L и полосы ' + LOWER + '..' + UPPER + ' ===')
console.log('  ожидаем BTW   ' + formatUnits(exp0, 18))
console.log('  ожидаем USDT  ' + formatUnits(exp1, 18))
console.log('')
const d0 = Number(formatUnits(btwPool - exp0, 18))
const d1 = Number(formatUnits(usdtPool - exp1, 18))
console.log('  расхождение BTW   ' + d0.toFixed(9))
console.log('  расхождение USDT  ' + d1.toFixed(9))
console.log('')

const btwN = Number(formatUnits(btwPool, 18))
const usdtN = Number(formatUnits(usdtPool, 18))
console.log('  === СТОИМОСТЬ ===')
console.log('  по цене пула:  ' + btwN.toFixed(4) + ' x ' + price.toFixed(6) + ' = $' + (btwN * price).toFixed(2) + '  + $' + usdtN.toFixed(2) + '  =  $' + (btwN * price + usdtN).toFixed(2))
console.log('')

console.log('  === КОШЕЛЁК ' + me + ' ===')
const bw = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [me] })
const uw = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [me] })
const bn = await pub.getBalance({ address: me })
console.log('  BTW   ' + formatUnits(bw, 18) + '  (~$' + (Number(formatUnits(bw, 18)) * price).toFixed(2) + ')')
console.log('  USDT  ' + formatUnits(uw, 18))
console.log('  BNB   ' + formatEther(bn) + '  (~$' + (Number(formatEther(bn)) * 552.86).toFixed(2) + ')')
console.log('')
console.log('  ИТОГО ВСЕГО: $' + (
  (Number(formatUnits(bw, 18)) + btwN) * price + usdtN + Number(formatUnits(uw, 18)) + Number(formatEther(bn)) * 552.86
).toFixed(2))
console.log('')

// ─── история переводов через пул ─────────────────────────────────────────
console.log('  === ИСТОРИЯ СВОПОВ (Etherscan v2, transfer в/из пула) ===')
const API = 'https://api.etherscan.io/v2/api'
async function txlist(contractaddress, address) {
  const body = new URLSearchParams({
    chainid: '56', module: 'account', action: 'tokentx',
    contractaddress, address, page: '1', offset: '40', sort: 'desc',
    apikey: env.ETHERSCAN_API_KEY ?? '',
  })
  const r = await fetch(API, { method: 'POST', body })
  const j = await r.json()
  if (j.status !== '1') return { err: j.message + ' / ' + (j.result ?? '') }
  return { list: j.result }
}

for (const [name, tok] of [['BTW', BTW], ['USDT', USDT]]) {
  const res = await txlist(tok, POOL)
  if (res.err) { console.log('  ' + name + ': ' + res.err.slice(0, 120)); continue }
  const ins = res.list.filter((t) => t.to.toLowerCase() === POOL.toLowerCase())
  const outs = res.list.filter((t) => t.from.toLowerCase() === POOL.toLowerCase())
  console.log('  ' + name + ': всего ' + res.list.length + ', в пул ' + ins.length + ', из пула ' + outs.length)
  for (const t of res.list.slice(0, 12)) {
    const dir = t.to.toLowerCase() === POOL.toLowerCase() ? 'IN ' : 'OUT'
    const who = (t.to.toLowerCase() === POOL.toLowerCase() ? t.from : t.to).slice(0, 10)
    console.log('    ' + dir + ' ' + (Number(t.value) / 1e18).toFixed(6).padStart(14) + '  ' + who + '  блок ' + t.blockNumber + '  ' + t.hash.slice(0, 12))
  }
}