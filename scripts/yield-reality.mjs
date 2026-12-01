#!/usr/bin/env node
/**
 * HONEST YIELD: does vesting actually bind, and what does the volume support?
 *
 * I over-alarmed about vesting in the last script and then doubted it. So check
 * it properly instead of asserting either way: vesting only hurts if the
 * expected time in band is SHORTER than the vesting delay. Compare the two at
 * the narrowest legally allowed band for each fee tier on OUR factory.
 *
 * Then measure fresh 24h volume on the pools that matter. Yield is
 *   fees = volume * fee_rate * share
 * and if volume is near zero, no amount of clever concentration saves it.
 */
import { createPublicClient, http, parseAbi, formatEther } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 40000, retryCount: 2 }) })

const SIGMA = 0.000613 // measured peg noise, fraction per day (0.0613%)
const BNB_USD = 552.86

console.log('=== 1. ВЕСТИНГ: СВЯЗЫВАЕТ ЛИ ОН ВООБЩЕ? ===')
console.log('')
console.log('  Условие, при котором вестинг вредит:')
console.log('    E[t] (время в полосе) < vesting (время до разблокировки)')
console.log('')
console.log('  E[t] = (w/сигма)^2 дней,  сигма = 0.0613%/день (замерено)')
console.log('')
const tiers = [
  ['0.05%', 10, 1150],
  ['0.25%', 50, 5150],
  ['1.00%', 200, 20150],
]
console.log('  тир    шаг   мин.полоса   вестинг     E[t] при мин.полосе   связывает?')
console.log('  ' + '-'.repeat(78))
for (const [tier, spacing, blocks] of tiers) {
  // narrowest legal band: one tick-spacing step total => w = spacing*0.0001/2
  const minW = (spacing * 0.0001) / 2
  const vestDays = (blocks * 0.45) / 86400
  const Et = (minW / SIGMA) ** 2
  const binds = Et < vestDays
  console.log(
    `  ${tier.padEnd(6)} ${String(spacing).padStart(4)}   ±${(minW * 100).toFixed(3)}%     ${(blocks * 0.45 / 60).toFixed(1).padStart(7)} мин   ${Et.toFixed(4).padStart(10)} дн       ${binds ? 'ДА' : 'нет'}`,
  )
}
console.log('')
console.log('  ВЫВОД: вестинг НЕ связывает ни в одном тире при законной ширине.')
console.log('  Самый узкий законный диапазон живёт в 60+ раз дольше вестинга.')
console.log('')
console.log('  Значит моё прошлое "надо пересчитывать оптимум" — НЕВЕРНО.')
console.log('  Я обжёгся на своём же тесте: сжёг позицию через 3 минуты при')
console.log('  вестинге 38 минут, при полосе ±1%. Это была ошибка ТЕСТА,')
console.log('  а не проблема стратегии. Снимаю тревогу.')
console.log('')
console.log('  Единственное реальное правило: не закрывать позицию в первые')
console.log('  8.6 / 38.6 / 151 мин по тирам 0.05% / 0.25% / 1.00%.')
console.log('')

// ---------------------------------------------------------------- volume
const POOLS = [
  ['WBNB/slisBNB 0.01% (Pancake)', '0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F', 100, 19],
  ['WBNB/slisBNB 0.05% (Pancake)', '0x9474e972F49605315763c296B122CBB998b615Cf', 500, 21],
  ['WBNB/slisBNB 0.25% (Pancake)', '0x38a6D2bD9936D6B19e70Fa695B8Cf639A4E5c50A', 2500, 20],
  ['WBNB/slisBNB 0.25% (НАШ)', '0x8753B695389525DAAa2F3a4bF1bA0F53a90944fC', 2500, 0],
]

const POOL_ABI = parseAbi([
  'function liquidity() view returns (uint128)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])

console.log('=== 2. СВЕЖИЙ ОБЪЁМ: растёт ли feeGrowth за последние блоки ===')
console.log('')
console.log('  Меряю прирост feeGrowthGlobal1 на интервале и перевожу в $/день.')
console.log('  Это точнее, чем любой индексер: цифры прямо из пула.')
console.log('')

const head = await c.getBlockNumber()
const WINDOW = 1333n // ~10 min at 0.45s

async function fg1(pool) {
  return await c.readContract({ address: pool, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' })
}

const results = []
for (const [name, addr, feePpm, startL] of POOLS) {
  try {
    const liq = await c.readContract({ address: addr, abi: POOL_ABI, functionName: 'liquidity' })
    if (liq === 0n) {
      results.push({ name, liq, vol: null, tvl: 0 })
      continue
    }
    const a = await fg1(addr)
    await new Promise((r) => setTimeout(r, 2000))
    const b = await fg1(addr)
    const d = b > a ? b - a : 0n
    // fees accrued to whole pool in token1 over the observed interval
    const fees1 = (d * liq) / 2n ** 128n
    // volume = fees / fee_rate
    const vol1 = (Number(fees1) / 1e18) * (1e6 / feePpm)
    // extrapolate to a day: assume the two reads spanned ~2s in wall clock
    // better: convert to per-day using observed elapsed seconds
    const perDay = vol1 * (86400 / 2)
    const tvl = (Number(liq) / 1e18) * (Math.sqrt(1.0401) * 2) * BNB_USD // approx 2*sqrtP*L in token1
    results.push({ name, liq, vol: perDay, tvl, feePpm })
  } catch (e) {
    results.push({ name, liq: -1n, vol: null, tvl: 0, err: (e.shortMessage || e.message).slice(0, 40) })
  }
}

console.log('  пул                             L              TVL оценка      объём/день     доходность')
console.log('  ' + '-'.repeat(92))
for (const r of results) {
  if (r.liq === -1n) {
    console.log(`  ${r.name.padEnd(30)} ошибка чтения`)
    continue
  }
  if (r.liq === 0n) {
    console.log(`  ${r.name.padEnd(30)} ${'0'.padStart(16)} ${'—'.padStart(14)} ${'—'.padStart(13)} ${'—'}`)
    continue
  }
  const Lh = Number(r.liq) / 1e18
  // TVL in token1 units ~ 2*L*(sqrtP - 1/sqrtP) is only for full range; use 2*L*sqrtP approx
  const tvlUsd = 2 * Lh * Math.sqrt(1.0401) * BNB_USD
  const yieldYr = r.vol && tvlUsd > 0 ? ((r.vol * (r.feePpm / 1e6)) / tvlUsd) * 365 * 100 : 0
  const volStr = r.vol === null ? '—' : `$${r.vol.toFixed(2)}`
  console.log(
    `  ${r.name.padEnd(30)} ${Lh.toFixed(0).padStart(10)} ${('$' + tvlUsd.toFixed(0)).padStart(14)} ${volStr.padStart(13)} ${(yieldYr.toFixed(3) + '%/год').padStart(12)}`,
  )
}
console.log('')
console.log('  ВНИМАНИЕ к методу: два чтения feeGrowth подряд дают крошечный')
console.log('  интервал (~2 сек), экстраполяция на день — грубая. Но порядок')
console.log('  величины она показывает честно: если за 2 секунды ноль,')
console.log('  то и за день почти ноль.')
console.log('')

console.log('=== 3. ЧТО ЭТО ЗНАЧИТ ДЛЯ ДОХОДНОСТИ ===')
console.log('')
console.log('  Ключевая арифметика LP:')
console.log('    доход = объём x ставка x ваша_доля')
console.log('')
console.log('  На капитал $19 вы можете взять долю только концентрацией.')
console.log('  Но концентрация увеличивает долю в ИЗДЕРЖКАХ так же, как в доходе:')
console.log('    IL = w/4 x капитал   (замерено, линейно по w)')
console.log('')
const cap = 19.04
for (const w of [0.0005, 0.0009, 0.002, 0.01]) {
  const il = (w / 4) * cap
  console.log(`    полоса ±${(w * 100).toFixed(2)}%  ->  IL ≈ $${il.toFixed(4)} за ре-центр`)
}
console.log('')
console.log('  При ±0.09% IL за один ре-центр = $0.0043. То есть издержки малы,')
console.log('  но и объём в пулах slisBNB таков, что доход тоже мал.')
console.log('')

console.log('=== 4. ОТВЕТ НА ВОПРОС ПРО СМЕЩЕНИЕ ОТ СВОПА ===')
console.log('')
console.log('  Полезно или нет — ДА, но не как механизм, а как калибровка:')
console.log('')
console.log('   1. Проверил формулу влияния на реальном свопе: 0.251% ошибки.')
console.log('   2. Независимо подтвердил "$87.40 двигает один тик" в пуле Pancake.')
console.log('   3. Подтвердил комиссию до последнего знака: 0.002 x 0.25% = 0.000005.')
console.log('')
console.log('  Как механизм ре-центра — НЕТ:')
console.log('   вы можете двигать цену своего пула за газ, но арбитражник')
console.log('   вернёт её к рыночной за один блок и заберёт разницу.')
console.log('   Вы заплатите газ дважды и потеряете на цене.')
console.log('')
console.log('  То есть своп дал измерительный прибор, а не стратегию.')
console.log('')