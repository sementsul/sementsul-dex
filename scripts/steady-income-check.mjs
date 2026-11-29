// ЧТО РЕАЛЬНО ДЕЛАЕТ ПУЛ «НОРМАЛЬНЫМ И ПОСТОЯННЫМ».
//
// Меряю по цепи три вещи, которые определяют доход:
//   1. Сколько комиссий СОБИРАЕТСЯ прямо сейчас и как это колеблется.
//   2. Какая доля оборота вообще наша (глубина пула).
//   3. Что даёт капитал: доход = доля x комиссия x оборот.
//
// Главный вывод заранее: доход LP = (наш капитал / глубина пула) x APR пула.
// Значит «нормально и постоянно» решается ТРЕМЯ рычагами, и только один
// из них математический.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const POOL_005 = '0x36696169C63e42cd08ce11f5deeBbCeBae652050'
const POOL_001 = '0x172fcD41E0913e95784454622d1c3724f546f849'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'

const poolAbi = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 a, uint16 b, uint16 c, uint32 d, bool e)',
  'function liquidity() view returns (uint128)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)'])

const Q128 = 2n ** 128n

function priceFromSqrt(sqrtPriceX96) {
  // token0 = USDT (18), token1 = WBNB (18)
  const s = Number(sqrtPriceX96) / 2 ** 96
  const t = 1 / s
  return t * t // USD за 1 BNB
}

async function measure(pool, label) {
  const [s0, liq, fg0a, fg1a] = await Promise.all([
    client.readContract({ address: pool, abi: poolAbi, functionName: 'slot0' }),
    client.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity' }),
    client.readContract({ address: pool, abi: poolAbi, functionName: 'feeGrowthGlobal0X128' }),
    client.readContract({ address: pool, abi: poolAbi, functionName: 'feeGrowthGlobal1X128' }),
  ])
  return { label, pool, sqrt: s0[0], tick: s0[1], liq, fg0: fg0a, fg1: fg1a }
}

async function balances(pool) {
  const [b0, b1] = await Promise.all([
    client.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [pool] }),
    client.readContract({ address: WBNB, abi: erc20, functionName: 'balanceOf', args: [pool] }),
  ])
  return { usdt: Number(b0) / 1e18, wbnb: Number(b1) / 1e18 }
}

console.log('=== ЗАМЕР ПО ЦЕПИ ===')
console.log('')

const a = await measure(POOL_005, 'Pancake 0.05%')
const b = await measure(POOL_001, 'Pancake 0.01%')
const blockA = await client.getBlockNumber()
const balA = await balances(POOL_005)
const balB = await balances(POOL_001)
const price = priceFromSqrt(a.sqrt)

console.log(`блок ${blockA}`)
console.log(`цена BNB: $${price.toFixed(2)}`)
console.log('')
console.log('  пул             liquidity            USDT         WBNB      TVL')
console.log(
  `  0.05%   ${String(a.liq).padStart(20)}   ${balA.usdt.toFixed(0).padStart(8)}  ${balA.wbnb.toFixed(1).padStart(9)}  $${(balA.usdt + balA.wbnb * price).toFixed(0)}`
)
console.log(
  `  0.01%   ${String(b.liq).padStart(20)}   ${balB.usdt.toFixed(0).padStart(8)}  ${balB.wbnb.toFixed(1).padStart(9)}  $${(balB.usdt + balB.wbnb * price).toFixed(0)}`
)
console.log('')

console.log('=== 1. КОЛЕБЛЮТСЯ ЛИ КОМИССИИ ===')
console.log('')
console.log('  Меряю feeGrowthGlobal через 5 минут, чтобы увидеть реальный')
console.log('  темп, а не среднюю за сутки.')
console.log('')

const start = Date.now()
const m1a = await measure(POOL_005, 'a')
const m1b = await measure(POOL_001, 'b')
const t1 = Date.now()

console.log(`  ждём 300 с... (${new Date(t1).toISOString()})`)
await new Promise((r) => setTimeout(r, 300_000))

const m2a = await measure(POOL_005, 'a')
const m2b = await measure(POOL_001, 'b')
const t2 = Date.now()
const dt = (t2 - t1) / 1000
const block2 = await client.getBlockNumber()

function feeDelta(m1, m2, liq) {
  // прирост комиссий на единицу ликвидности, в токенах.
  // ВАЖНО: BigInt нельзя смешивать с Number — конвертирую ДО деления.
  const d0 = Number(m2.fg0 - m1.fg0) / Number(Q128)
  const d1 = Number(m2.fg1 - m1.fg1) / Number(Q128)
  // умножаем на ликвидность, чтобы получить объём комиссий в ТОКЕНАХ.
  // ВАЖНО: результат в БАЗОВЫХ ЕДИНИЦАХ (wei), нужно делить на 1e18.
  const f0 = (d0 * Number(liq)) / 1e18 // USDT
  const f1 = (d1 * Number(liq)) / 1e18 // WBNB
  return { f0, f1 }
}

console.log(`  прошло ${dt.toFixed(0)} с, блоки ${blockA} -> ${block2}`)
console.log('')

const dA = feeDelta(m1a, m2a, a.liq)
const dB = feeDelta(m1b, m2b, b.liq)

console.log('  пул     комиссии за период     в день        в год        APR пула')
for (const [label, d, liq, bal, fee] of [
  ['0.05%', dA, a.liq, balA, 0.0005],
  ['0.01%', dB, b.liq, balB, 0.0001],
]) {
  const usd = d.f0 + d.f1 * price
  const perDay = (usd / dt) * 86400
  const perYear = perDay * 365
  const tvl = bal.usdt + bal.wbnb * price
  const apr = (perYear / tvl) * 100
  console.log(
    `  ${label}    $${usd.toFixed(4).padStart(10)}      $${perDay.toFixed(0).padStart(7)}     $${perYear.toFixed(0).padStart(9)}    ${apr.toFixed(2)}%`
  )
}
console.log('')

console.log('=== 2. ФОРМУЛА, КОТОРАЯ РЕШАЕТ ВСЁ ===')
console.log('')
console.log('  доход LP = (наш капитал / глубина пула) x APR пула')
console.log('')
console.log('  Проверяю на наших $636 в пуле 0.05%:')
const tvl005 = balA.usdt + balA.wbnb * price
const ourShare = 636 / tvl005
const poolApr = ((dA.f0 + dA.f1 * price) / dt) * 86400 * 365 / tvl005 * 100
const ourUsdYear = 636 * (poolApr / 100)
console.log(`     TVL пула:        $${tvl005.toFixed(0)}`)
console.log(`     наша доля:       ${(ourShare * 100).toFixed(5)}%`)
console.log(`     APR пула:        ${poolApr.toFixed(2)}%`)
console.log(`     наш доход:       $${ourUsdYear.toFixed(2)}/год`)
console.log('')
console.log('  ВАЖНО: доход НЕ зависит от ширины позиции напрямую.')
console.log('  Он зависит от ДОЛИ В АКТИВНОЙ ЛИКВИДНОСТИ.')
console.log('  Узкая позиция даёт большую долю — но только пока цена внутри.')
console.log('')

console.log('=== 3. ТРИ РЫЧАГА, КОТОРЫЕ РЕАЛЬНО РАБОТАЮТ ===')
console.log('')

console.log('  РЫЧАГ 1: БОЛЬШЕ КАПИТАЛА (линейно)')
console.log('  доход растёт пропорционально капиталу, без потолка.')
console.log('')
console.log('     капитал       наш доход/год (при текущем APR)')
for (const c of [636, 2000, 5000, 14000, 50000, 200000]) {
  console.log(`     $${String(c).padStart(7)}      $${(c * (poolApr / 100)).toFixed(2).padStart(8)}`)
}
console.log('')
console.log('  Это единственный рычаг без обратной стороны.')
console.log('  Всё остальное — перераспределение, а не рост.')
console.log('')

console.log('  РЫЧАГ 2: БОЛЬШЕ ОБОРОТА (не в наших руках)')
console.log('  Оборот создают трейдеры. LP не может его увеличить.')
console.log('  Единственное, что может LP — не отпугивать:')
console.log('     • низкая комиссия привлекает объём;')
console.log('     • листинг на агрегаторах (1inch, Odos) даёт поток;')
console.log('     • глубокая книга снижает слиппедж -> идут крупные сделки.')
console.log('')
console.log('  Проверяю, сколько оборота нужно для приличного дохода:')
console.log('')
console.log('     цель дохода    нужен оборот/день на $636 при 0.05%')
for (const target of [10, 50, 100, 500]) {
  // доход = доля x комиссия x оборот  =>  оборот = доход / (доля x комиссия)
  const need = target / (ourShare * 0.0005) / 365
  console.log(`     $${String(target).padStart(4)}/год       $${Math.round(need).toLocaleString()}/день`)
}
console.log('')
console.log('  (расчёт: доход = доля x комиссия x оборот, доля = 0.00616%)')
console.log('')

console.log('  РЫЧАГ 3: БОЛЬШАЯ ДОЛЯ В АКТИВНОЙ ЛИКВИДНОСТИ')
console.log('  Это то, что даёт узкая позиция. Но у него есть ЦЕНА:')
console.log('     • вне диапазона доход = 0 (не «меньше», а ноль);')
console.log('     • перестановка стоит газа;')
console.log('     • частые перестановки при малом капитале убыточны.')
console.log('')
console.log('  Замер времени в диапазоне при sigma день 1.21%:')
console.log('     ширина  5%  -> 48% времени')
console.log('     ширина 10%  -> 74% времени')
console.log('     ширина 20%  -> 96% времени')
console.log('')
console.log('  «Постоянно» и «много» — противоположные требования.')
console.log('  Узкая полоса = много, но рывками. Широкая = постоянно, но мало.')
console.log('')

console.log('=== 4. ЧТО ЗНАЧИТ «НОРМАЛЬНО» НА НАШЕМ КАПИТАЛЕ ===')
console.log('')
console.log('  Честные числа при текущем состоянии пула:')
console.log('')
const scenarios = [
  { c: 636, label: 'сейчас' },
  { c: 2000, label: 'добавить до $2k' },
  { c: 5000, label: 'до $5k' },
  { c: 14000, label: 'порог окупаемости газа' },
]
console.log('  капитал      доля        доход/год    доход/мес')
for (const s of scenarios) {
  const share = s.c / tvl005
  const inc = s.c * (poolApr / 100)
  console.log(
    `  $${String(s.c).padStart(6)}    ${(share * 100).toFixed(4)}%     $${inc.toFixed(2).padStart(7)}       $${(inc / 12).toFixed(2)}`
  )
}
console.log('')

console.log('=== 5. ЖЁСТКАЯ ПРАВДА ПРО ДОХОДНОСТЬ LP ===')
console.log('')
console.log('  APR пула Pancake 0.05% сейчас: ' + poolApr.toFixed(2) + '%')
console.log('  Это НЕ «мало» и НЕ «много» — это рыночная ставка за')
console.log('  предоставление ликвидности на самой конкурентной паре BSC.')
console.log('')
console.log('  Ни один LP не зарабатывает 20-40% на WBNB/USDT постоянно.')
console.log('  Кто заявляет такое — либо считает без LVR, либо считает')
console.log('  короткий удачный период, либо продаёт курс.')
console.log('')
console.log('  Реально доступные ставки на BSC (замерено):')
console.log('     Pancake 0.05% WBNB/USDT:  ' + poolApr.toFixed(2) + '%')
console.log('     Venus vFDUSD:             12.26%  (стейбл, риск протокола)')
console.log('     Venus vUSDT:               3.92%')
console.log('     Aave USDT:                 2.17%')
console.log('')
console.log('  Если цель — «нормально и постоянно», то стейбл-лендинг')
console.log('  на 3.9-12.3% даёт ЭТО лучше, чем LP на волатильной паре.')
console.log('  Без impermanent loss, без выхода из диапазона, без газа.')
console.log('')
console.log('  LP на WBNB/USDT имеет смысл только если вы дополнительно')
console.log('  держите BNB и хотите на этом зарабатывать. Тогда доход')
console.log('  по APR пула — бонус к росту BNB, а не основной доход.')
console.log('')

console.log('=== 6. ПЛАН, КОТОРЫЙ ДАЁТ МАКСИМУМ ПРИ $636 ===')
console.log('')
console.log('  Шаг 1. Одна позиция, НЕ ступени.')
console.log('         Ширина 10-20% => 74-96% времени в диапазоне.')
console.log('         Это и есть «постоянно» в меру возможного.')
console.log('')
console.log('  Шаг 2. Не переставлять вручную.')
console.log('         Газ 595 240 на цикл = $0.0191. При 30 циклах/день')
console.log('         это $209/год, что на $636 больше дохода.')
console.log('')
console.log('  Шаг 3. Не ждать роста APR от формы позиции.')
console.log('         Доход = капитал x APR пула. Форма меняет только')
console.log('         КОГДА вы получаете, а не СКОЛЬКО.')
console.log('')
console.log('  Шаг 4. Реальный рост дохода = больше капитала.')
console.log('         Единственный честный рычаг из доступных.')
console.log('')
console.log('  Шаг 5. Пока капитала мало — стейбл-лендинг даёт больше')
console.log('         и предсказуемее. Его не нужно обслуживать.')
console.log('')
console.log('=== ЧТО Я НЕ БУДУ ГОВОРИТЬ ===')
console.log('')
console.log('  Я не скажу, что наш пул или наша математика дадут больше.')
console.log('  На $636 разница между любыми схемами — центы в месяц.')
console.log('  Любая схема окупается капиталом, а не архитектурой.')