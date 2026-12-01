#!/usr/bin/env node
/**
 * ПЛАН ПОПОЛНЕНИЯ: что именно произойдёт при разных ширинах полосы.
 *
 * Ключевая проблема, которую я не учёл при запуске:
 *   полоса ±0.5% при сигме BTW 17%/день живёт ОДНУ МИНУТУ.
 *   Это была ошибка выбора: ширина подбиралась под конкурентность цены
 *   с Uniswap, а не под волатильность токена.
 *
 * Второе: автоматического ре-центра нет. Пул сам не переставится,
 * поэтому узкая полоса = позиция стоит у границы и не зарабатывает.
 *
 * Здесь считаем: сколько стоит каждая ширина по газу и как она выглядит
 * для трейдера по сравнению с Uniswap.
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
const SPACING = 50
const SIGMA = 16.98       // %/день, измерено по 720 часовым свечам
const P_BNB = 562.35
const GAS_RECENTER = 0.00885  // 3 tx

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

const [s0, liq, fg0, fg1, uni0, uniLiq, btwPool, usdtPool, btwW, usdtW, bnbW] = await Promise.all([
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' }),
  pub.readContract({ address: UNI_POOL, abi: POOL_ABI, functionName: 'slot0' }),
  pub.readContract({ address: UNI_POOL, abi: POOL_ABI, functionName: 'liquidity' }),
  pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [POOL] }),
  pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [POOL] }),
  pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [me] }),
  pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [me] }),
  pub.getBalance({ address: me }),
])

const Q128 = 2n ** 128n
const price = Number(s0[0]) ** 2 / 2 ** 192
const uniPrice = Number(uni0[0]) ** 2 / 2 ** 192
const fee0 = Number(formatUnits((fg0 * liq) / Q128, 18))
const fee1 = Number(formatUnits((fg1 * liq) / Q128, 18))

const pBtw = Number(formatUnits(btwPool, 18))
const pUsd = Number(formatUnits(usdtPool, 18))
const wBtw = Number(formatUnits(btwW, 18))
const wUsd = Number(formatUnits(usdtW, 18))
const bnbVal = Number(formatEther(bnbW)) * P_BNB

// всё, что есть, кроме газа
const allBtw = pBtw + wBtw + fee0
const allUsd = pUsd + wUsd + fee1
const capital = allBtw * price + allUsd

console.log('=== ЧТО ЕСТЬ ===')
console.log('')
console.log('  в пуле    ' + pBtw.toFixed(6) + ' BTW  +  ' + pUsd.toFixed(2) + ' USDT')
console.log('  кошелёк   ' + wBtw.toFixed(6) + ' BTW  +  ' + wUsd.toFixed(2) + ' USDT  +  BNB $' + bnbVal.toFixed(2))
console.log('  комиссии  ' + fee0.toFixed(6) + ' BTW  +  ' + fee1.toFixed(4) + ' USDT  (не собраны)')
console.log('')
console.log('  ВСЕГО КАПИТАЛА  ' + allBtw.toFixed(4) + ' BTW + ' + allUsd.toFixed(2) + ' USDT = $' + capital.toFixed(2))
console.log('')
console.log('  цена наш    ' + price.toFixed(6) + '  (тик ' + Number(s0[1]) + ')')
console.log('  цена Uni    ' + uniPrice.toFixed(6) + '  (тик ' + Number(uni0[1]) + ')')
console.log('  мы отстали на ' + ((price / uniPrice - 1) * 100).toFixed(2) + '% — цена в нашем пуле застыла')
console.log('')
console.log('  наша L      ' + liq.toString())
console.log('  Uni L       ' + uniLiq.toString())
console.log('  мы составляем ' + ((Number(liq) / Number(uniLiq)) * 100).toFixed(2) + '% от Uniswap по L')
console.log('')

// для симметричной позиции нужно 50/50
const half = capital / 2
const needBtw = half / price
const btwShort = needBtw - allBtw
console.log('=== СИММЕТРИЧНАЯ ПОЗИЦИЯ НА ВЕСЬ КАПИТАЛ ===')
console.log('')
console.log('  нужно ' + needBtw.toFixed(4) + ' BTW  и  $' + half.toFixed(2))
console.log('  есть  ' + allBtw.toFixed(4) + ' BTW  и  $' + allUsd.toFixed(2))
if (btwShort > 0) {
  console.log('  докупить ' + btwShort.toFixed(4) + ' BTW за ~$' + (btwShort * price).toFixed(2))
} else {
  console.log('  BTW хватает, продать ' + (-btwShort).toFixed(4) + ' BTW за ~$' + (-btwShort * price).toFixed(2))
}
console.log('')

// ─── таблица ширин ───────────────────────────────────────────────────────
console.log('=== ВЫБОР ШИРИНЫ ===')
console.log('')
console.log('  ширина  тиков  живёт     ре-ц.  газ/день  наша цена vs Uniswap')
console.log('                                                        $10    $100   $300')
for (const w of [0.5, 1, 2, 5, 10, 20, 50]) {
  const days = (w / SIGMA) ** 2
  const life = days >= 1 ? days.toFixed(1) + ' дн' : (days * 24).toFixed(1) + ' ч'
  const perDay = 1 / days
  const gas = perDay * GAS_RECENTER
  const ticks = Math.round(Math.log(1 + w / 100) / Math.log(1.0001))
  // наша стоимость для трейдера: 0.25% + w*S/C
  const ours = (S) => 0.25 + w * (S / capital)
  // Uniswap: 0.30% + 2*S/TVL ; TVL берём как 2*L_uni*sqrt(P)... достаточно грубо: $136k из замера
  const uniTvl = 136266
  const uni = (S) => 0.30 + 2 * (S / uniTvl) * 100
  const mark = (S) => {
    const d = ours(S) - uni(S)
    return (d <= 0 ? 'OK ' : '+' ) + d.toFixed(2)
  }
  console.log('   ±' + String(w).padStart(2) + '%  ' + String(ticks).padStart(5) + '  ' +
    life.padStart(8) + '  ' + perDay.toFixed(1).padStart(6) + '  $' + gas.toFixed(2).padStart(6) +
    '        ' + mark(10).padStart(6) + ' ' + mark(100).padStart(6) + ' ' + mark(300).padStart(6))
}
console.log('')
console.log('  В колонках справа: насколько наша цена ДОРОЖЕ Uniswap в процентных пунктах.')
console.log('  OK = мы дешевле, +N = мы дороже на N п.п. (трейдер к нам не пойдёт)')
console.log('')

// ─── что произойдёт с текущей позицией ───────────────────────────────────
console.log('=== ЧТО С ТЕКУЩЕЙ ПОЗИЦИЕЙ ===')
console.log('')
console.log('  Цена на тике ' + Number(s0[1]) + ', верхняя граница 7600 — осталось ' + (7600 - Number(s0[1])) + ' тик.')
console.log('  Сейчас в пуле ' + pBtw.toFixed(4) + ' BTW и ' + pUsd.toFixed(2) + ' USDT.')
console.log('  Позиция почти вся в USDT: арбитражники выкупили BTW по нашей застывшей цене.')
console.log('')
console.log('  Чтобы переставить полосу, нужно:')
console.log('    1. collect(...) — забрать комиссии ' + fee0.toFixed(6) + ' BTW + ' + fee1.toFixed(4) + ' USDT')
console.log('    2. burn(7500, 7600, L) — вывести ' + pBtw.toFixed(4) + ' BTW + ' + pUsd.toFixed(2) + ' USDT')
console.log('    3. докупить BTW на разницу, чтобы стало 50/50')
console.log('    4. mint в новую полосу')
console.log('')
console.log('  Газ на всё: ~$0.02')
console.log('')
console.log('  ВАЖНО: наш пул сейчас НА 1.17% ДЕШЕВЛЕ Uniswap.')
console.log('  Пока мы не в диапазоне, арбитражники не могут нас доить —')
console.log('  но и мы не зарабатываем. Это замороженная позиция в USDT.')