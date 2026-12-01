#!/usr/bin/env node
/**
 * Проверка только что созданного пула WBNB/slisBNB тира 0.05%.
 * Читает всё через сырой eth_call, потому что viem падает на slot0(),
 * когда в ответе есть поля, которых нет в ABI-описании.
 */
import { createPublicClient, http, parseAbi, formatUnits, formatEther } from 'viem'
import { bsc } from 'viem/chains'

const RPC = 'https://bsc-mainnet.public.blastapi.io'
const POOL = '0x2E829CdF872771C7D9749E41DF22a6FaEc6Dc187'
const FACTORY = '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const ADMIN = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'
const P_BNB = 552.86
const P_SLIS = 574.15

const c = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })
const ERC = parseAbi(['function balanceOf(address) view returns (uint256)'])
const POOL_ABI = parseAbi([
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)',
  'function tickSpacing() view returns (int24)',
  'function lpGate() view returns (address)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])

async function raw(to, data) {
  return await c.request({ method: 'eth_call', params: [{ to, data }, 'latest'] })
}
function s24(hex) {
  let v = Number(BigInt('0x' + hex))
  if (v > 0x7fffff) v -= 0x1000000
  return v
}

const s = await raw(POOL, '0x3850c7bd')
const sp = BigInt('0x' + s.slice(2, 66))
const tick = s24(s.slice(66, 130))
const unlocked = BigInt('0x' + s.slice(2 + 64 * 6, 2 + 64 * 7)) === 1n
const price = Number(sp) ** 2 / 2 ** 192

console.log('=== ПУЛ WBNB/slisBNB, тир 0.05% ===')
console.log('')
console.log('  адрес        ', POOL)
console.log('  фабрика      ', FACTORY)
console.log('')
console.log('=== ЦЕНА ===')
console.log('')
console.log('  sqrtPriceX96 ', sp.toString())
console.log('  тик          ', tick)
console.log('  цена         ', price.toFixed(12), 'WBNB за 1 slisBNB')
console.log('  unlocked     ', unlocked)
console.log('')
console.log('=== ЛИКВИДНОСТЬ ===')
const liq = await c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' })
const fee = await c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'fee' })
const spacing = await c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'tickSpacing' })
const gate = await c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'lpGate' })
console.log('')
console.log('  liquidity    ', liq.toString())
console.log('  fee          ', fee, '(' + fee / 10000 + '%)')
console.log('  tickSpacing  ', spacing)
console.log('  lpGate       ', gate, gate === '0x0000000000000000000000000000000000000000' ? '(ОТКРЫТ — любой может войти)' : '(ЗАКРЫТ)')
console.log('')
console.log('=== ЧТО ЛЕЖИТ В ПУЛЕ ===')
const bSLIS = await c.readContract({ address: SLIS, abi: ERC, functionName: 'balanceOf', args: [POOL] })
const bWBNB = await c.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [POOL] })
console.log('')
console.log('  slisBNB      ', formatUnits(bSLIS, 18), '= $' + (Number(formatUnits(bSLIS, 18)) * P_SLIS).toFixed(2))
console.log('  WBNB         ', formatUnits(bWBNB, 18), '= $' + (Number(formatUnits(bWBNB, 18)) * P_BNB).toFixed(2))
const tvl = Number(formatUnits(bSLIS, 18)) * P_SLIS + Number(formatUnits(bWBNB, 18)) * P_BNB
console.log('  TVL          ', '$' + tvl.toFixed(2))
console.log('')
console.log('=== ОСТАТКИ НА КОШЕЛЬКЕ ===')
console.log('')
const bnb = await c.getBalance({ address: ADMIN })
const aSLIS = await c.readContract({ address: SLIS, abi: ERC, functionName: 'balanceOf', args: [ADMIN] })
const aWBNB = await c.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [ADMIN] })
console.log('  BNB          ', formatEther(bnb), '= $' + (Number(formatEther(bnb)) * P_BNB).toFixed(2))
console.log('  slisBNB      ', formatUnits(aSLIS, 18))
console.log('  WBNB         ', formatUnits(aWBNB, 18))
console.log('')
console.log('  хватит на газ?', Number(formatEther(bnb)) > 0.0003 ? 'ДА' : 'МАЛО — осталось ' + formatEther(bnb))
console.log('')
console.log('=== ГЕОМЕТРИЯ ПОЛОСЫ ===')
console.log('')
const pLo = Math.pow(1.0001, 370)
const pHi = Math.pow(1.0001, 390)
console.log('  тики         370 .. 390 (20 тиков)')
console.log('  низ          ', pLo.toFixed(12), (100 * (pLo / price - 1)).toFixed(4) + '%')
console.log('  верх         ', pHi.toFixed(12), '+' + (100 * (pHi / price - 1)).toFixed(4) + '%')
console.log('  ширина       ', ((pHi / pLo - 1) * 100).toFixed(4) + '% = ±' + (((pHi / pLo - 1) * 100) / 2).toFixed(4) + '%')
console.log('  цена в центре?', Math.abs(price - (pLo + pHi) / 2) / price < 1e-6 ? 'ДА' : 'НЕТ')
console.log('')
console.log('=== ССЫЛКИ ===')
console.log('')
console.log('  https://bscscan.com/address/' + POOL)
console.log('  https://dexscreener.com/bsc/' + POOL)