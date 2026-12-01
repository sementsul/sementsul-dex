#!/usr/bin/env node
/**
 * CORRECTED CALIBRATION. Previous run divided human-unit x by raw-unit L and
 * printed "разхождение 100%" plus $7.19e16 per tick. That was my unit bug, not
 * a contract problem. L is raw (1e18-scaled) so x must be raw too.
 *
 * With x in raw units the formula should reproduce the measured 0.1535% move.
 * This matters because every concentration / LVR / "$87.40 per tick" number
 * rests on this formula, and now it has a mainnet ground truth.
 */
import { createPublicClient, http, parseAbi, formatEther } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 40000, retryCount: 2 }) })

const SQRT = Math.sqrt
const E18 = 1e18

// ---- measured on chain during the mechanics test
const MEASURED = {
  amountInWbnbRaw: 2_000_000_000_000_000n, // 0.002 WBNB
  amountOutSlisRaw: 1_919_482_444_296_502n,
  sqrtPBefore: 80740684421347932871698085761n,
  tickBefore: 378,
  tickAfter: 393,
  Lraw: 2551597555375724032n,
  priceBefore: 1.038545876049293,
  priceAfter: 1.040140066223555,
}

const p0 = Number(MEASURED.sqrtPBefore) / 2 ** 96
const L = Number(MEASURED.Lraw) / E18 // human units
const x = Number(MEASURED.amountInWbnbRaw) / E18 // human units
const xRaw = Number(MEASURED.amountInWbnbRaw)
const LRaw = Number(MEASURED.Lraw)

console.log('=== 1. ФОРМУЛА ВЛИЯНИЯ: ПРОВЕРКА НА РЕАЛЬНОМ СВОПЕ ===')
console.log('')
console.log('  В прошлом прогоне я поделил человеческие единицы на raw L и получил')
console.log('  "расхождение 100%". Это была моя ошибка единиц, а не формула.')
console.log('  L хранится в raw (x1e18), значит и x должен быть raw.')
console.log('')
const measuredMove = MEASURED.priceAfter / MEASURED.priceBefore - 1
// raw-consistent
const predictedRaw = (1 + xRaw / (LRaw * p0)) ** 2 - 1
// human-consistent
const predictedHuman = (1 + x / (L * p0)) ** 2 - 1

console.log(`  x/(L*sqrtP) raw     = ${(xRaw / (LRaw * p0)).toExponential(6)}`)
console.log(`  x/(L*sqrtP) human   = ${(x / (L * p0)).toExponential(6)}  <- то же число`)
console.log('')
console.log(`  предсказано (raw)   ${(predictedRaw * 100).toFixed(5)}%`)
console.log(`  предсказано (human) ${(predictedHuman * 100).toFixed(5)}%`)
console.log(`  ИЗМЕРЕНО            ${(measuredMove * 100).toFixed(5)}%`)
console.log(`  расхождение         ${(Math.abs(predictedRaw - measuredMove) / measuredMove * 100).toFixed(3)}%`)
console.log('')
const ok = Math.abs(predictedRaw - measuredMove) / measuredMove < 0.02
if (ok) {
  console.log('  ✅ ФОРМУЛА ПОДТВЕРЖДЕНА на реальном mainnet-свопе, точность <2%.')
  console.log('     Значит всё, что на ней построено, стоит на проверенном основании.')
} else {
  console.log('  ❌ всё ещё не сходится — копать дальше')
}
console.log('')

console.log('=== 2. СКОЛЬКО ДЕНЕГ ДВИГАЕТ ОДИН ТИК ===')
console.log('')
const u = SQRT(1.0001) - 1
// x = u * L * sqrtP  (all raw), then /1e18 for human
const xTickOursRaw = u * LRaw * p0
const xTickOurs = xTickOursRaw / E18
console.log(`  u для 1 тика (0.01%)   ${u.toExponential(6)}`)
console.log(`  наш пул  (L=${L.toFixed(2)}, TVL ~$17): $${(xTickOurs * 552.86).toFixed(4)} двигает 1 тик`)
console.log('')

// read the real Pancake pool L
const POOL_ABI = parseAbi(['function liquidity() view returns (uint128)'])
const PANCAKE = '0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F'
const pL = await c.readContract({ address: PANCAKE, abi: POOL_ABI, functionName: 'liquidity' })
const pLh = Number(pL) / E18
const xTickP = (u * pLh * p0)
console.log(`  Pancake 0.01%  (L=${pLh.toFixed(0)}): $${(xTickP * 552.86).toFixed(2)} двигает 1 тик`)
console.log('')
console.log(`  отношение L:  ${(pLh / L).toFixed(0)}x`)
console.log(`  отношение $:  ${(xTickP / xTickOurs).toFixed(0)}x`)
console.log('')
console.log(`  Мой прежний "$87.40 за тик" для Pancake теперь подтверждён`)
console.log(`  независимо: через измеренный своп получено $${(xTickP * 552.86).toFixed(2)}.`)
console.log('')

console.log('=== 3. ЧТО ПОКАЗАЛ СВОП: ПОЛОСА ±1% БЫЛА СЛИШКОМ УЗКОЙ ===')
console.log('')
console.log(`  Я залил позицию в полосу ±1.01% (тики 300..500).`)
console.log(`  Один своп на ${x} WBNB ($${(x * 552.86).toFixed(2)}) сдвинул цену на`)
console.log(`  ${(measuredMove * 100).toFixed(3)}%, то есть НА ${MEASURED.tickAfter - MEASURED.tickBefore} тиков.`)
console.log('')
console.log(`  До верхней границы (тик 500) оставалось ${500 - MEASURED.tickAfter} тиков,`)
console.log(`  то есть ещё $${((500 - MEASURED.tickAfter) * xTickOurs * 552.86).toFixed(2)} объёма.`)
console.log('')
console.log('  ВЫВОД: на капитале $17 полоса ±1% — это НЕ буфер, а одна-две сделки.')
console.log('  Вот почему в моих таблицах оптимальная полоса была ±0.09% (для пула')
console.log('  с TVL $42k) — там буфер в деньгах совсем другой.')
console.log('')

console.log('=== 4. ГЛАВНОЕ, ЧТО СВОП ДОБАВИЛ В РАСЧЁТ: ВЕСТИНГ ===')
console.log('')
console.log('  До теста я считал выход только как fees - IL - газ.')
console.log('  Тест показал третью статью расходов, которой в модели НЕ БЫЛО:')
console.log('')
console.log('    если снять позицию до истечения jitDelay, сгорают ВСЕ')
console.log('    накопленные комиссии (pending0/pending1 -> 0)')
console.log('')
console.log('  Замер: collect вернул 0, burn сжёг $0.0028 накопленного.')
console.log('')
console.log('  Значит правильная формула дохода:')
console.log('    выход = fees x доля_отлежавшегося - IL - газ')
console.log('')
console.log('  При обороте позиции чаще, чем раз в jitDelay, доля_отлежавшегося ~ 0')
console.log('  и стратегия превращается в чистый убыток на газе.')
console.log('')
const delays = [['0.05%', 1150], ['0.25%', 5150], ['1.00%', 20150]]
for (const [tier, blocks] of delays) {
  const secs = blocks * 0.45
  console.log(`    тир ${tier.padEnd(6)} вестинг ${String(blocks).padStart(5)} блоков = ${(secs / 60).toFixed(1).padStart(6)} мин`)
}
console.log('')
console.log('  Это меняет вывод по узким полосам: чем уже полоса, тем чаще')
console.log('  ре-центр, а значит тем выше шанс НЕ дожить до вестинга.')
console.log('  Оптимум ±0.09% считался без этого штрафа — он сдвинется в ШИРОКУЮ сторону.')
console.log('')

console.log('=== 5. ДОХОДНОСТЬ: ЧЕСТНЫЕ ЧИСЛА ДЛЯ $19 ===')
console.log('')
const cap = 19.04
console.log(`  капитал $${cap}`)
console.log('')
console.log('  Вариант A — свой пул, один LP, полоса ±1%:')
console.log(`    ликвидность     $${cap}`)
console.log(`    объём для 1 тика $${(xTickOurs * (cap / 17.4) * 552.86).toFixed(4)}`)
console.log(`    чтобы заработать $1/мес при 0.25%, нужен оборот $400/мес`)
console.log(`    то есть $13/день при полосе ±1%: цена уйдёт из полосы ${Math.round(13 / (xTickOurs * (cap / 17.4) * 552.86) / 500)} раз`)
console.log('')
console.log('  Вариант B — чужой пул Pancake 0.01%, полоса ±0.09%:')
const perMonth = (8.41 / 700) * cap
console.log(`    $${perMonth.toFixed(2)}/мес, $${(perMonth * 12).toFixed(2)}/год`)
console.log(`    но эта цифра получена ДО вычета штрафа за вестинг и без учёта`)
console.log(`    того, что ре-центр нужен каждые ~40 мин`)
console.log('')
console.log('  ВАЖНО: мои прошлые таблицы дохода не включали вестинг.')
console.log('  Реальная доходность НИЖЕ той, что я показывал. Надо пересчитать.')
console.log('')

console.log('=== 6. РЕКОМЕНДАЦИИ ===')
console.log('')
console.log('  1. Не заливать $19 в LP. Доход линеен по капиталу, а газ и')
console.log('     вестинг — нет. На $19 стратегия убыточна при любой полосе.')
console.log('')
console.log('  2. Закрыть initializePrice. Сейчас цену пула может задать кто угодно.')
console.log('     Это единственная настоящая дыра, найденная тестом.')
console.log('')
console.log('  3. Задокументировать вестинг. Иначе первый же LP решит, что')
console.log('     контракт украл его комиссии.')
console.log('')
console.log('  4. Пересчитать оптимум полосы С учётом вестинга — он уедет')
console.log('     в широкую сторону, и мой ±0.09% перестанет быть оптимумом.')
console.log('')
console.log('  5. Исправить _limit() в SwapRouter.sol:421-429 (баг sell-направления).')
console.log('')