#!/usr/bin/env node
/**
 * ГДЕ ДЕНЬГИ. Проверяем балансы пула и позиции в цепи.
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, http, parseAbi, formatUnits, formatEther } from 'viem'
import { bsc } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'

const RPC = 'https://bsc-rpc.publicnode.com'
const POOL = '0x5B9a6F8C3dEF6E30942d6F80511E5b95345dDCA6'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const env = {}
for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/)
  if (m) env[m[1]] = m[2]
}
const me = privateKeyToAccount(env.BOT_PRIVATE_KEY).address
const pub = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })

const ERC = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
])
const POOL_ABI = parseAbi([
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])

const log = (...a) => console.log(...a)

const [btwPool, usdtPool, liq, s0, t0, t1] = await Promise.all([
  pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [POOL] }),
  pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [POOL] }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'token0' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'token1' }),
])

const price = Number(s0[0]) ** 2 / 2 ** 192
const btwInPool = Number(formatUnits(btwPool, 18))
const usdtInPool = Number(formatUnits(usdtPool, 18))
const tvl = btwInPool * price + usdtInPool

log('=== ЧТО ЛЕЖИТ В ПУЛЕ (проверено в цепи) ===')
log('')
log('  пул ' + POOL)
log('')
log('  token0  ' + t0 + (t0.toLowerCase() === BTW.toLowerCase() ? '  (BTW)' : '  (USDT)'))
log('  token1  ' + t1 + (t1.toLowerCase() === BTW.toLowerCase() ? '  (BTW)' : '  (USDT)'))
log('')
log('  === БАЛАНСЫ САМОГО ПУЛА ===')
log('  BTW   ' + btwInPool.toFixed(6) + '   (~$' + (btwInPool * price).toFixed(2) + ')')
log('  USDT  ' + usdtInPool.toFixed(6) + '   (~$' + usdtInPool.toFixed(2) + ')')
log('  TVL   $' + tvl.toFixed(2) + '   (рыночная цена ' + price.toPrecision(8) + ')')
log('')
log('  === ЛИКВИДНОСТЬ ===')
log('  liquidity()  ' + liq.toString())
log('  цена         1 BTW = ' + price.toPrecision(10) + ' USDT')
log('  тик          ' + s0[1])
log('')

// сверим с тем, что должно быть
log('  === СВЕРКА С ТЕМ, ЧТО МЫ ЗАЛИВАЛИ ===')
log('  залили при mintInitial: 66.476095 BTW + 306.505198 USDT')
log('  после тестового обмена продали 2 BTW, получили 4.253144 USDT')
log('  ожидаем в пуле: BTW ' + (66.476095 + 2).toFixed(6) + ', USDT ' + (306.505198 - 4.253144).toFixed(6))
log('  фактически:     BTW ' + btwInPool.toFixed(6) + ', USDT ' + usdtInPool.toFixed(6))
log('')

// кошелёк
const btwWallet = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [me] })
const usdtWallet = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [me] })
const bnbWallet = await pub.getBalance({ address: me })
log('  === ОСТАТОК НА КОШЕЛЬКЕ ' + me + ' ===')
log('  BTW   ' + formatUnits(btwWallet, 18) + '   (~$' + (Number(formatUnits(btwWallet, 18)) * price).toFixed(2) + ')')
log('  USDT  ' + formatUnits(usdtWallet, 18))
log('  BNB   ' + formatEther(bnbWallet) + '   (~$' + (Number(formatEther(bnbWallet)) * 552.86).toFixed(2) + ')')
log('')

const totalBtw = Number(formatUnits(btwWallet, 18)) + btwInPool
log('  ВСЕГО BTW у нас  ' + totalBtw.toFixed(6) + '  (~$' + (totalBtw * price).toFixed(2) + ')')
log('  ВСЕГО USD        $' + (totalBtw * price + usdtInPool + Number(formatEther(bnbWallet)) * 552.86).toFixed(2))
log('')
log('  === СВЕРКА С ИСХОДНЫМИ $605.44 ===')
log('  было WBNB 1.088204 (~$601.62) + USDT 0.5004 + BNB 0.005997 (~$3.32)')
log('  сейчас цена BTW выше, поэтому долларовая оценка могла измениться')
log('  изменилось из-за: газа, спреда на двух обменах, движения цены BTW')