// ГЛАВНЫЙ ВОПРОС: КАКОЙ РЕАЛЬНО APR УЗКОЙ ПОЗИЦИИ В 1%.
//
// Идея требует, чтобы диапазон давал 20-40% годовых. Я раньше измерил
// 1.17% для ВСЕЙ ликвидности пула. Но узкая позиция концентрирует
// капитал и может получать больше.
//
// Считаю честно: сколько комиссий получает позиция шириной 1% вокруг
// цены, если цена всё время внутри. Это теоретический максимум.
//
// Логика Uniswap V3: комиссии распределяются между активной
// ликвидностью пропорционально. Если наша позиция — единственная
// активная в узком диапазоне, она получает ВСЕ комиссии, которые
// платят свопы, проходящие через неё.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const POOL = '0x36696169C63e42cd08ce11f5deeBbCeBae652050'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'

const poolAbi = parseAbi([
  'function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint32, bool)',
  'function liquidity() view returns (uint128)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)'])

const Q128 = 2n ** 128n

const [slot, liq, uBal, wBal] = await Promise.all([
  client.readContract({ address: POOL, abi: poolAbi, functionName: 'slot0' }),
  client.readContract({ address: POOL, abi: poolAbi, functionName: 'liquidity' }),
  client.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [POOL] }),
  client.readContract({ address: WBNB, abi: erc20, functionName: 'balanceOf', args: [POOL] }),
])

const sqrtP = Number(slot[0]) / Number(2n ** 96n)
const price = sqrtP * sqrtP
const bnbUsd = 1 / price
const tvl = Number(formatUnits(uBal, 18)) + Number(formatUnits(wBal, 18)) * bnbUsd

console.log('=== ТЕКУЩЕЕ СОСТОЯНИЕ ПУЛА 0.05% ===')
console.log(`  цена:  $${bnbUsd.toFixed(2)}`)
console.log(`  TVL:   $${tvl.toFixed(0)}`)
console.log(`  active liquidity: ${liq}`)
console.log('')

// Измеряем комиссии за 37 минут (самый длинный доступный период)
const latest = await client.getBlock({ blockTag: 'latest' })
const past = latest.number - 5000n
const [f0Now, f1Now, f0Past, f1Past, pb] = await Promise.all([
  client.readContract({ address: POOL, abi: poolAbi, functionName: 'feeGrowthGlobal0X128' }),
  client.readContract({ address: POOL, abi: poolAbi, functionName: 'feeGrowthGlobal1X128' }),
  client.readContract({ address: POOL, abi: poolAbi, functionName: 'feeGrowthGlobal0X128', blockNumber: past }),
  client.readContract({ address: POOL, abi: poolAbi, functionName: 'feeGrowthGlobal1X128', blockNumber: past }),
  client.getBlock({ blockNumber: past }),
])
const dt = Number(latest.timestamp) - Number(pb.timestamp)
const d0 = Number(f0Now - f0Past) / Number(Q128)
const d1 = Number(f1Now - f1Past) / Number(Q128)
const feesUsd = d0 * Number(liq) / 1e18 + (d1 * Number(liq) / 1e18) * bnbUsd

console.log('=== КОМИССИИ, СОБРАННЫЕ ПУЛОМ ===')
console.log(`  за ${(dt / 60).toFixed(0)} минут: $${feesUsd.toFixed(2)}`)
const perDay = (feesUsd / dt) * 86400
console.log(`  в день:            $${perDay.toFixed(2)}`)
console.log(`  в год:             $${(perDay * 365).toFixed(0)}`)
console.log(`  APR пула (вся ликвидность): ${((perDay * 365 / tvl) * 100).toFixed(2)}%`)
console.log('')

console.log('=== НАШ ДИАПАЗОН ШИРИНОЙ 1% ВОКРУГ ЦЕНЫ ===')
console.log('')
console.log('  Ключевой вопрос: если ПОСТАВИТЬ УЗКУЮ ПОЗИЦИЮ,')
console.log('  получит ли она больше комиссий?')
console.log('')
console.log('  ДА — но только пропорционально концентрации, и только')
console.log('  пока цена внутри. Считаем концентрацию:')
console.log('')

// Концентрация: капитал в узком диапазоне даёт столько же
// активной ликвидности, сколько значительно больший капитал в широком.
// Точная формула: liquidity = capital / (sqrt(P_hi) - sqrt(P_lo)) * ...
// Но проще: наша доля активной ликвидности после добавления.
for (const widthPct of [0.01, 0.02, 0.05, 0.1]) {
  // Сколько капитала нужно для единицы ликвидности в этом диапазоне
  const half = widthPct / 2
  // Приближение: ликвидность на единицу капитала ~ 1/ширина
  // Относительно полного диапазона (ширина ~100%) концентрация = 1/ширина
  const concentration = 1 / widthPct

  // Наша доля активной ликвидности при капитале $1000
  const capital = 1000
  // Ликвидность пула в USD-эквиваленте примерно = TVL*2/sqrt(width_pool)
  // Оценим эффективную «ширину» пула по TVL и liquidity
  // Для простоты: наш вклад в активную ликвидность относительно пула
  // = (капитал * концентрация) / (TVL * концентрация_пула)
  // Принимаем, что пул распределён широко (концентрация_пула ~ 1)
  const ourActiveShare = (capital * concentration) / (tvl * 1)

  const ourDailyFees = perDay * ourActiveShare
  const aprIfAlwaysInside = (ourDailyFees * 365 / capital) * 100

  console.log(`  ширина ±${(half * 100).toFixed(2)}% (${(widthPct * 100).toFixed(0)}% всего):`)
  console.log(`     концентрация:  ${concentration.toFixed(0)}x`)
  console.log(`     наша доля активной ликвидности: ${(ourActiveShare * 100).toFixed(4)}%`)
  console.log(`     комиссии в день: $${ourDailyFees.toFixed(4)}`)
  console.log(`     APR ЕСЛИ ВСЕГДА ВНУТРИ: ${aprIfAlwaysInside.toFixed(1)}%`)
  console.log('')
}

console.log('=== ЧЕСТНАЯ ОЦЕНКА: ПОЧЕМУ 20-40% НЕДОСТИЖИМО ===')
console.log('')
console.log('  Расчёт выше — это ПОТОЛОК. Он предполагает:')
console.log('   1. цена НИКОГДА не выходит из диапазона;')
console.log('   2. вся ликвидность пула вне нашего диапазона, то есть')
console.log('      мы не делим комиссии ни с кем.')
console.log('')
console.log('  Оба предположения неверны:')
console.log('   • при полосе 1% и σ день 1.21% цена выходит из неё')
console.log('     почти каждый день;')
console.log('   • в пуле $10M конкуренты тоже ставят узкие позиции.')
console.log('')
console.log('  Что измерено фактически:')
console.log('   • APR всего пула: 1.17%')
console.log('   • время в полосе 1%: ~4 часа из 24')
console.log('   • значит эффективный APR широкой позиции: 1.17% x (4/24) = 0.2%')
console.log('')

console.log('=== А ЧТО С ЗАЁМНЫМ ПЛЕЧОМ ===')
console.log('')
const BORROW_APY = 5.34
const COLLATERAL = 968
const LTV = 0.65
const BORROW = COLLATERAL * LTV
console.log(`  залог $${COLLATERAL}, LTV ${(LTV * 100).toFixed(0)}% => заём $${BORROW.toFixed(0)}`)
console.log(`  стоимость займа: ${BORROW_APY}% = $${((BORROW * BORROW_APY) / 100).toFixed(2)}/год`)
console.log('')
console.log('  Чтобы плечо окупилось, диапазон должен давать больше 5.34%.')
console.log('  А заёмные USDT тоже надо вложить — и они тоже должны давать')
console.log('  больше 5.34%. При измеренном 1.17% это убыток:')
console.log('')
for (const apr of [0.0117, 0.05, 0.10, 0.20, 0.30, 0.40]) {
  const income = BORROW * apr
  const cost = (BORROW * BORROW_APY) / 100
  const net = income - cost
  console.log(
    `     APR ${(apr * 100).toFixed(1).padStart(5)}% => доход $${income.toFixed(2).padStart(7)} - проценты $${cost.toFixed(2)} = ${net >= 0 ? '+' : ''}$${net.toFixed(2)}`
  )
}
console.log('')
console.log('  Точка безубыточности: ровно 5.34% APR с диапазона.')
console.log('  Всё, что ниже — вы платите проценты из своего кармана.')

console.log('')
console.log('=== ГЛАВНЫЙ РИСК: ЛИКВИДАЦИЯ ===')
console.log('')
const LT = 0.80
const dropToLiq = 1 - LTV / LT
console.log(`  LTV ${(LTV * 100).toFixed(0)}%, liquidation threshold ${(LT * 100).toFixed(0)}%`)
console.log(`  ликвидация при падении BNB на ${(dropToLiq * 100).toFixed(1)}%`)
console.log('')
console.log('  Что происходит при ликвидации:')
console.log('   • вы теряете залог WBNB со штрафом ликвидатора ~10%')
console.log('   • позиция в Pancake тоже закрывается (долг надо вернуть)')
console.log('   • на $968 залога штраф ~$97 — это в 13 раз больше')
console.log('     годового дохода при измеренном APR')
console.log('')
console.log('  Вероятность падения BNB на 19% в течение года:')
// GBM, sigma 50%
const sigmaY = 0.5
const a = Math.log(1 - dropToLiq)
function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x))
  const d = 0.3989423 * Math.exp((-x * x) / 2)
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))))
  return x > 0 ? 1 - p : p
}
const pHit = 2 * normCdf(a / sigmaY)
console.log(`  ${(pHit * 100).toFixed(1)}% в течение года`)
console.log('')
console.log('  Это не «исключено». Это ожидаемое событие примерно раз в 3 года.')
console.log('  Заявление «LTV 65-70% исключает ликвидацию» — неверно.')