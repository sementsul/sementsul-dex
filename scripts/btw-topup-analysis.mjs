#!/usr/bin/env node
/**
 * АНАЛИЗ ПОПОЛНЕНИЯ ПУЛА BTW/USDT.
 *
 * Главный вопрос не «сколько добавить», а «в какую полосу».
 * Полоса 7500..7600 = ±0.5%, а цена уже на 7599 — то есть позиция
 * выходит из диапазона через считанные минуты. Добавлять в такую
 * полосу бессмысленно: деньги лягут в USDT и замрут.
 *
 * Считаем реальную волатильность BTW и подбираем ширину.
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, http, parseAbi, formatUnits, formatEther } from 'viem'
import { bsc } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'

const RPC = 'https://bsc-rpc.publicnode.com'
const POOL = '0x5B9a6F8C3dEF6E30942d6F80511E5b95345dDCA6'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const UNI_POOL = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'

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

const [s0, liq, fg0, fg1, uni0, btwPool, usdtPool, btwW, usdtW, bnbW] = await Promise.all([
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' }),
  pub.readContract({ address: UNI_POOL, abi: POOL_ABI, functionName: 'slot0' }),
  pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [POOL] }),
  pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [POOL] }),
  pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [me] }),
  pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [me] }),
  pub.getBalance({ address: me }),
])

const price = Number(s0[0]) ** 2 / 2 ** 192
const tick = Number(s0[1])
const uniPrice = Number(uni0[0]) ** 2 / 2 ** 192
const Q128 = 2n ** 128n
const fee0 = Number(formatUnits((fg0 * liq) / Q128, 18))
const fee1 = Number(formatUnits((fg1 * liq) / Q128, 18))

const pBtw = Number(formatUnits(btwPool, 18))
const pUsd = Number(formatUnits(usdtPool, 18))
const wBtw = Number(formatUnits(btwW, 18))
const wUsd = Number(formatUnits(usdtW, 18))

console.log('=== ТЕКУЩЕЕ СОСТОЯНИЕ ===')
console.log('')
console.log('  наш тик      ' + tick + '   цена ' + price.toFixed(6))
console.log('  тик Uniswap  ' + Number(uni0[1]) + '   цена ' + uniPrice.toFixed(6))
console.log('  расхождение  ' + ((price / uniPrice - 1) * 100).toFixed(4) + '%')
console.log('')
console.log('  в пуле   BTW ' + pBtw.toFixed(6) + '   USDT ' + pUsd.toFixed(2))
console.log('  кошелёк  BTW ' + wBtw.toFixed(6) + '   USDT ' + wUsd.toFixed(2) + '   BNB ' + formatEther(bnbW).slice(0, 10))
console.log('')
console.log('  несобрано комиссий: ' + fee0.toFixed(6) + ' BTW + ' + fee1.toFixed(4) + ' USDT = $' + (fee0 * price + fee1).toFixed(2))
console.log('')

const totalBtw = pBtw + wBtw + fee0
const totalUsd = pUsd + wUsd + fee1
const totalVal = totalBtw * price + totalUsd
console.log('  ВСЕ АКТИВЫ: ' + totalBtw.toFixed(4) + ' BTW + ' + totalUsd.toFixed(2) + ' USDT = $' + totalVal.toFixed(2))
console.log('')

// ─── волатильность BTW ───────────────────────────────────────────────────
console.log('=== ВОЛАТИЛЬНОСТЬ BTW (часовые свечи, 30 дней) ===')
let sigma = null
try {
  const r = await fetch('https://api.geckoterminal.com/api/v2/networks/bsc/pools/' + UNI_POOL + '/ohlcv/hour?aggregate=1&limit=720&currency=usd', {
    headers: { accept: 'application/json' },
  })
  const j = await r.json()
  const list = j?.data?.attributes?.ohlcv_list ?? []
  if (list.length > 50) {
    const closes = list.map((c) => Number(c[4])).filter((x) => x > 0).reverse()
    const rets = []
    for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]))
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length
    const varr = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1)
    const hourly = Math.sqrt(varr)
    sigma = hourly * Math.sqrt(24) * 100
    console.log('  свечей ' + closes.length)
    console.log('  сигма часовая  ' + (hourly * 100).toFixed(3) + '%')
    console.log('  сигма дневная  ' + sigma.toFixed(2) + '%')
    // средний истинный диапазон за сутки
    console.log('')
  } else {
    console.log('  свечей мало: ' + list.length)
  }
} catch (e) {
  console.log('  не удалось получить: ' + e.message.slice(0, 80))
}
if (!sigma) { sigma = 17; console.log('  берём оценку ' + sigma + '%/день') }
console.log('')

// ─── сколько позиция живёт в полосе ──────────────────────────────────────
console.log('=== СКОЛЬКО ЖИВЁТ ПОЗИЦИЯ В ПОЛОСЕ ===')
console.log('')
console.log('  E[время до выхода] = (полуширина / сигма)^2 суток')
console.log('')
console.log('  полуширина   тиков    E[время]      ре-центров/день   газ/день')
for (const w of [0.5, 1, 2, 5, 10, 20, 50]) {
  const days = (w / sigma) ** 2
  const hours = days * 24
  const perDay = 1 / days
  const gasUsd = perDay * 0.00885
  const human = days >= 1 ? days.toFixed(1) + ' дн' : hours.toFixed(1) + ' ч'
  const ticks = Math.round(Math.log(1 + w / 100) / Math.log(1.0001))
  console.log('   ±' + String(w).padStart(2) + '%      ' + String(ticks).padStart(6) + '   ' +
    human.padStart(10) + '      ' + perDay.toFixed(2).padStart(8) + '         $' + gasUsd.toFixed(2))
}
console.log('')
console.log('  Текущая полоса ±0.5% при сигме ' + sigma.toFixed(1) + '%/день живёт ' +
  ((0.5 / sigma) ** 2 * 24 * 60).toFixed(0) + ' минут.')
console.log('  Именно это и произошло: цена ушла к границе за считанные минуты.')
console.log('')

// ─── варианты ────────────────────────────────────────────────────────────
console.log('=== ВАРИАНТЫ ПОПОЛНЕНИЯ ===')
console.log('')
console.log('  A. Добавить в ТЕКУЩУЮ полосу 7500..7600')
console.log('     Цена на 7599, до границы 1 тик. Добавка ляжет почти целиком в USDT.')
console.log('     Свободного USDT на кошельке: $' + wUsd.toFixed(2) + ' — этого хватит на $' + wUsd.toFixed(2) + '.')
console.log('     Смысл: почти нулевой, полоса выходит из диапазона сразу.')
console.log('')
console.log('  B. Ре-центр в ШИРОКУЮ полосу, всем капиталом')
console.log('     Снять всё, докупить BTW на свободные USDT, залить в полосу вокруг цены.')
console.log('     Всего активов $' + totalVal.toFixed(2) + ' — это в ' + (totalVal / (pBtw * price + pUsd)).toFixed(2) + ' раза больше нынешнего пула.')
console.log('     Для симметричной полосы нужно ~50/50: ' + (totalVal / 2 / price).toFixed(2) + ' BTW и $' + (totalVal / 2).toFixed(2))
console.log('     Есть ' + totalBtw.toFixed(2) + ' BTW, надо докупить ' + (totalVal / 2 / price - totalBtw).toFixed(2) + ' BTW')
console.log('     на ~$' + ((totalVal / 2 / price - totalBtw) * price).toFixed(2) + ' USDT')
console.log('')
console.log('  C. Ничего не делать')
console.log('     Позиция выйдет в 100% USDT и замрёт. Комиссии уже собраны ($' + (fee0 * price + fee1).toFixed(2) + ').')
console.log('')