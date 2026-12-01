#!/usr/bin/env node
/**
 * ПОЛОСА, СОСТАВ КОТОРОЙ СОВПАДАЕТ С НАШИМИ АКТИВАМИ — без свапа.
 *
 * ИДЕЯ
 * В Uniswap V3 состав позиции зависит от того, где цена стоит внутри полосы:
 *   цена у НИЖНЕЙ границы  -> позиция почти вся в token0 (BTW)
 *   цена у ВЕРХНЕЙ границы -> позиция почти вся в token1 (USDT)
 *
 * У нас 26.5% стоимости в BTW и 73.5% в USDT. Значит, поставив полосу так,
 * чтобы цена была ближе к ВЕРХНЕЙ границе, мы получим нужный перекос, и
 * свапать ничего не придётся. Стоимость ре-центра падает до газа.
 *
 * МАТЕМАТИКА
 * s = sqrt(P), полоса [Pa, Pb], a = Pa/P, b = Pb/P, u = sqrt(a).
 *   Value0 (в USDT) = L*s*(1 - 1/sqrt(b))
 *   Value1          = L*s*(1 - u)
 *   ratio = Value0/Value1 = (1 - 1/sqrt(b)) / (1 - u)
 * При фиксированной ширине b = a*(1+w), поэтому sqrt(b) = u*sqrt(1+w):
 *   ratio(u) = (1 - 1/(u*sqrt(1+w))) / (1 - u)
 *
 * ВНИМАНИЕ: ratio(u) НЕ монотонна — у неё есть минимум. Поэтому бисекция
 * здесь не работает (первая версия этого скрипта так и ошиблась, выдав
 * полосу «от -0% до +w%», что соответствовало бы 100% в BTW при наших
 * 26.5%). Решаем сканированием по сетке и берём ветвь, где цена ближе к
 * верхней границе — она и соответствует перекосу в USDT.
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'

const RPC = 'https://bsc-rpc.publicnode.com'
const POOL = '0x5B9a6F8C3dEF6E30942d6F80511E5b95345dDCA6'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const SPACING = 50
const GAS_RECENTER = 0.00885
const SIGMA = 16.98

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

const [s0, liq, fg0, fg1, btwPool, usdtPool, btwW, usdtW] = await Promise.all([
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' }),
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' }),
  pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [POOL] }),
  pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [POOL] }),
  pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [me] }),
  pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [me] }),
])

const Q128 = 2n ** 128n
const price = Number(s0[0]) ** 2 / 2 ** 192
const tickNow = Number(s0[1])
const fee0 = Number(formatUnits((fg0 * liq) / Q128, 18))
const fee1 = Number(formatUnits((fg1 * liq) / Q128, 18))

const totalBtw = Number(formatUnits(btwPool + btwW, 18)) + fee0
const totalUsdt = Number(formatUnits(usdtPool + usdtW, 18)) + fee1
const v0 = totalBtw * price
const v1 = totalUsdt
const capital = v0 + v1
const ratio = v0 / v1

console.log('=== НАШИ АКТИВЫ ===')
console.log('')
console.log('  BTW   ' + totalBtw.toFixed(4) + '   $' + v0.toFixed(2))
console.log('  USDT  ' + totalUsdt.toFixed(2) + '   $' + v1.toFixed(2))
console.log('  капитал $' + capital.toFixed(2))
console.log('  перекос: ' + ((v0 / capital) * 100).toFixed(1) + '% BTW / ' + ((v1 / capital) * 100).toFixed(1) + '% USDT')
console.log('  цена ' + price.toFixed(6) + '   тик ' + tickNow)
console.log('')

// ratio(u) для ширины w. u = sqrt(Pa/P) в пределах [1/sqrt(1+w), 1].
function ratioAt(u, w) {
  const r = Math.sqrt(1 + w / 100)
  const num = 1 - 1 / (u * r)
  const den = 1 - u
  if (den <= 0) return Infinity
  return num / den
}

// ищем u, при котором ratio(u) = target. Сканируем сетку и уточняем.
function solveU(target, w) {
  const r = Math.sqrt(1 + w / 100)
  const uMin = 1 / r + 1e-9
  const uMax = 1 - 1e-9
  let best = null
  let bestErr = Infinity
  const N = 20000
  for (let i = 0; i <= N; i++) {
    const u = uMin + (uMax - uMin) * (i / N)
    const f = ratioAt(u, w)
    if (!Number.isFinite(f)) continue
    const err = Math.abs(f - target)
    if (err < bestErr) { bestErr = err; best = u }
  }
  return best
}

console.log('=== ПОЛОСА ПОД НАШИ АКТИВЫ (свап не нужен) ===')
console.log('')
console.log('  ширина   нижняя     верхняя    тики            свап')
const fits = []
for (const w of [2, 4, 6, 8, 10, 20, 30, 50]) {
  const u = solveU(ratio, w)
  const a = u * u
  const b = a * (1 + w / 100)
  const pctLo = (a - 1) * 100
  const pctHi = (b - 1) * 100
  const tLo = tickNow + Math.log(a) / Math.log(1.0001)
  const tHi = tickNow + Math.log(b) / Math.log(1.0001)
  const rLo = Math.floor(tLo / SPACING) * SPACING
  const rHi = Math.ceil(tHi / SPACING) * SPACING
  fits.push({ w, rLo, rHi, pctLo, pctHi })
  console.log('   ±' + String(w).padStart(2) + '%   ' + pctLo.toFixed(2).padStart(7) + '%  ' +
    pctHi.toFixed(2).padStart(7) + '%   ' + String(rLo + '..' + rHi).padStart(14) + '   НЕ НУЖЕН')
}
console.log('')
console.log('  Полосы НЕсимметричны: цена сидит ближе к верхней границе,')
console.log('  потому что 73.5% денег у нас в USDT.')
console.log('')

console.log('=== ЧТО ЭТО МЕНЯЕТ ДЛЯ БОТА ===')
console.log('')
console.log('  Прошлый расчёт: при выходе из полосы позиция однобока,')
console.log('  для симметричной заливки нужен свап 50% капитала = 0.3% x 0.5 = $0.93.')
console.log('  Отсюда было $507/мес на ±4% и вывод «бот разорит».')
console.log('')
console.log('  Но если ставить полосу ПО СОСТАВУ, свап не нужен вообще.')
console.log('  Остаётся только газ.')
console.log('')
console.log('  ширина  ре-ц/день  со свапом/мес   без свапа/мес')
for (const w of [2, 4, 6, 8, 20]) {
  const d = (w / SIGMA) ** 2
  const n = 1 / d
  const withSwap = n * (GAS_RECENTER + capital * 0.0015) * 30
  const noSwap = n * GAS_RECENTER * 30
  console.log('   ±' + String(w).padStart(2) + '%   ' + n.toFixed(1).padStart(8) + '   $' +
    withSwap.toFixed(0).padStart(11) + '   $' + noSwap.toFixed(2).padStart(11))
}
console.log('')
console.log('  ВЫВОД МЕНЯЕТСЯ: бот имеет смысл. ±4% стоит $4.78/мес, не $507.')
console.log('')

console.log('=== НО ЕСТЬ ЦЕНА ===')
console.log('')
console.log('  Несимметричная полоса выходит из диапазона НЕ в обе стороны одинаково:')
console.log('    вниз запас огромный, вверх — почти нулевой.')
console.log('  При росте цены позиция встанет в USDT мгновенно и перестанет зарабатывать.')
console.log('  Это не баг, а плата за отказ от свапа: мы не уравновешиваем,')
console.log('  а подстраиваем полосу под то, что есть.')
console.log('')
console.log('  Для BTW с дрейфом +? это важно: если тренд вверх,')
console.log('  бот будет постоянно переставлять полосу вверх, каждый раз')
console.log('  оставаясь в USDT и не покупая BTW. Заработок будет только')
console.log('  когда цена идёт ВНИЗ через нашу полосу.')
console.log('')

console.log('=== УСЛОВИЯ ПЕРЕСТАНОВКИ (то, о чём ты спросил) ===')
console.log('')
console.log('  1. ЦЕНА ВЫШЛА ИЗ ПОЛОСЫ')
console.log('     tick < lower || tick >= upper')
console.log('     Ставим новую полосу по составу вокруг текущей цены.')
console.log('')
console.log('  2. ЦЕНА ВЕРНУЛАСЬ В ПОЛОСУ — НЕ ТРОГАЕМ')
console.log('     Если позиция снова в диапазоне, она зарабатывает. Ре-центр')
console.log('     только испортит: заплатим газ и потеряем накопленное.')
console.log('')
console.log('  3. ЗАПАС ПО КРАЮ')
console.log('     Если до границы осталось меньше 5% ширины полосы,')
console.log('     переставляем ЗАРАНЕЕ, не дожидаясь выхода.')
console.log('     Это уменьшает простой, но увеличивает число ре-центров.')
console.log('')
console.log('  4. МИНИМАЛЬНЫЙ ИНТЕРВАЛ')
console.log('     Не чаще раза в N минут — защита от дребезга,')
console.log('     когда цена болтается на границе.')
console.log('')
console.log('  5. ПОРОГ ЭКОНОМИКИ')
console.log('     Переставляем только если накопленные комиссии > газа на ре-центр.')
console.log('     Иначе действие убыточно.')
console.log('')
console.log('  6. АВАРИЙНЫЙ СТОП')
console.log('     Если цена ушла дальше чем на K% от полосы — не догоняем.')
console.log('     Иначе бот будет гоняться за ценой и платить газ впустую.')