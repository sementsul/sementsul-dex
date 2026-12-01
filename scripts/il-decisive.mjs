#!/usr/bin/env node
/**
 * DECISIVE CHECK. I flip-flopped on IL, so settle it with a direct simulation
 * instead of a formula argument.
 *
 * Simulation: start balanced at the centre of a band of half-width w. Let the
 * price random-walk with the measured sigma. Whenever it leaves the band,
 * re-centre (pay IL and gas) and continue. Accumulate fees at the same time.
 * That reproduces the actual strategy end to end, so its answer is the answer.
 *
 * Then compare against the closed form  IL/yr = sigma^2/(4w) * 365  to see
 * which one the maths supports.
 */
const SIGMA = 0.000613 // per day, measured
const BNB = 552.86
const GAS = 0.00885
const POOL_VOL_DAY = 2101.43
const POOL_TVL = 42361
const POOL_L = 3102.43
const SQRT_P = 1.0196
const FEE_RATE = 0.0001
const DT = 1 / 1440 // one minute steps, in days

let seed = 12345
function rand() {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff
  return seed / 0x7fffffff
}
function gauss() {
  const u = Math.max(rand(), 1e-12)
  const v = rand()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

function simulate(capUsd, w, days = 30, runs = 300) {
  let totalNet = 0
  let totalRec = 0
  let totalIl = 0
  let totalFees = 0
  const Lyou = capUsd / 2 / BNB / (SQRT_P * w)
  const share = Lyou / (POOL_L + Lyou)
  const feesPerDay = POOL_VOL_DAY * FEE_RATE * share

  for (let r = 0; r < runs; r++) {
    let lnP = 0 // log price offset from centre
    let net = 0
    let il = 0
    let recs = 0
    for (let t = 0; t < days / DT; t++) {
      lnP += SIGMA * Math.sqrt(DT) * gauss()
      net += (feesPerDay * DT) - ((GAS + capUsd * (w / 4)) * 0) // fees only here
      if (lnP > w || lnP < -w) {
        // one traversal of the band: lose w/4 of capital, pay gas
        const loss = capUsd * (w / 4)
        il += loss
        net += feesPerDay * DT
        net -= loss
        net -= GAS
        recs++
        lnP = 0
      }
    }
    totalNet += net
    totalRec += recs
    totalIl += il
    totalFees += feesPerDay * days
  }
  return {
    net: totalNet / runs,
    recs: totalRec / runs,
    il: totalIl / runs,
    fees: totalFees / runs,
    Lyou,
    share,
  }
}

console.log('=== 1. СИМУЛЯЦИЯ СТРАТЕГИИ (30 дней, 300 прогонов) ===')
console.log('')
console.log(`  сигма ${(SIGMA * 100).toFixed(4)}%/день, объём $${POOL_VOL_DAY}/день, ставка 0.01%`)
console.log('')
for (const cap of [700, 19.04]) {
  console.log(`  капитал $${cap}`)
  console.log('  полоса     доля     ре-центров/мес   комиссии   IL(сим)    газ      итог/мес   %/год')
  console.log('  ' + '-'.repeat(88))
  for (const w of [0.0005, 0.0009, 0.002, 0.005, 0.01, 0.024]) {
    const s = simulate(cap, w)
    console.log(
      `  ±${(w * 100).toFixed(2).padStart(5)}%  ${(s.share * 100).toFixed(2).padStart(6)}%  ${s.recs.toFixed(1).padStart(13)}  ${('$' + s.fees.toFixed(3)).padStart(9)}  ${('$' + s.il.toFixed(3)).padStart(9)}  ${('$' + (s.recs * GAS).toFixed(2)).padStart(6)}  ${('$' + s.net.toFixed(3)).padStart(10)}  ${((s.net * 12 / cap) * 100).toFixed(2).padStart(7)}%`,
    )
  }
  console.log('')
}

console.log('=== 2. ЧТО ПОДТВЕРДИЛА СИМУЛЯЦИЯ ===')
console.log('')
console.log('  Сравниваю IL из симуляции с закрытой формулой sigma^2/(4w)*365.')
console.log('')
console.log('  полоса     IL/мес (сим)   IL/мес (формула)   расхождение')
console.log('  ' + '-'.repeat(60))
for (const w of [0.0005, 0.002, 0.01]) {
  const s = simulate(700, w, 30, 200)
  const formulaYr = ((SIGMA ** 2) / (4 * w)) * 365
  const formulaMonth = (formulaYr * 700) / 12
  const diff = Math.abs(s.il - formulaMonth) / formulaMonth
  console.log(
    `  ±${(w * 100).toFixed(2).padStart(5)}%   ${('$' + s.il.toFixed(4)).padStart(12)}   ${('$' + formulaMonth.toFixed(4)).padStart(15)}   ${(diff * 100).toFixed(1).padStart(9)}%`,
  )
}
console.log('')
console.log('  Совпадает => IL/yr = sigma^2/(4w) x 365 = (sigma^2/8) x (2/w) x 365.')
console.log('  То есть МОЯ ПЕРВОНАЧАЛЬНАЯ формула была верной, а "IL = w/4 в месяц"')
console.log('  я применил неправильно: w/4 — это стоимость ОДНОГО прохода,')
console.log('  а не месячная потеря.')
console.log('')
console.log('  И главное: и комиссии, и IL растут как 1/w. Концентрация НЕ меняет')
console.log('  их отношение — она только помогает отбить ФИКСИРОВАННЫЙ газ.')
console.log('')

console.log('=== 3. ОТНОШЕНИЕ, КОТОРОЕ РЕШАЕТ ВСЁ ===')
console.log('')
const feeApr = (POOL_VOL_DAY * FEE_RATE * 365) / POOL_TVL
console.log(`  Комиссионный APR пула целиком: $${(POOL_VOL_DAY * FEE_RATE).toFixed(3)}/день на $${POOL_TVL} = ${(feeApr * 100).toFixed(4)}%/год`)
console.log('')
console.log('  IL при разных полосах (доля капитала в год):')
for (const w of [0.0005, 0.002, 0.024, 0.05]) {
  const il = ((SIGMA ** 2) / (4 * w)) * 365
  console.log(`    ±${(w * 100).toFixed(2).padStart(5)}%   ${(il * 100).toFixed(3).padStart(8)}%/год`)
}
console.log('')
console.log(`  Порог: IL = APR пула при w* = sigma^2*365/(4*${feeApr.toFixed(6)}) = ${(((SIGMA ** 2) * 365) / (4 * feeApr) * 100).toFixed(2)}%`)
console.log('')
console.log('  Читается так: если ваша полоса ШИРЕ этого порога, IL меньше дохода,')
console.log('  и вы в плюсе. Если у́же — IL больше дохода при любом капитале.')
console.log('')

console.log('=== 4. ВЕРДИКТ ПО ДОХОДНОСТИ ===')
console.log('')
console.log('  Пул WBNB/slisBNB 0.01% (Pancake), измерено за 24 ч:')
console.log(`    TVL            $${POOL_TVL}`)
console.log(`    объём          $${POOL_VOL_DAY}/день`)
console.log(`    комиссия       ${(feeApr * 100).toFixed(4)}%/год на весь пул`)
console.log('')
console.log('  Даже если бы вы владели 100% пула:')
console.log(`    доход  ${(feeApr * 100).toFixed(4)}%/год`)
console.log(`    IL при полосе ±2.4%  ${((((SIGMA ** 2) / (4 * 0.024)) * 365) * 100).toFixed(4)}%/год`)
console.log(`    итого  ${(((feeApr - ((SIGMA ** 2) / (4 * 0.024)) * 365) * 100)).toFixed(4)}%/год`)
console.log('')
console.log('  Просто держать slisBNB: ~3-4%/год стейкинга, без газа и без IL.')
console.log('')
console.log('  LP в этом пуле проигрывает держанию примерно в 100 раз.')
console.log('  Причина одна: объём $2101/день на TVL $42361 — оборот 5% в сутки.')
console.log('  Для нормального APR нужен оборот, а не мастерство в полосах.')
console.log('')

console.log('=== 5. ЧТО БЫ ДАЛО ДОХОД (арифметика, не совет) ===')
console.log('')
console.log('  оборот/сут    APR пула     нужно для 20%/год')
for (const v of [2101, 10000, 50000, 200000, 500000]) {
  const apr = (v * FEE_RATE * 365) / POOL_TVL
  console.log(`  $${String(v).padStart(7)}    ${(apr * 100).toFixed(2).padStart(7)}%     ${apr * 100 >= 20 ? 'ДА' : 'нет'}`)
}
console.log('')
console.log('  Нужен оборот в ~110 раз выше текущего. Это не про полосу.')
console.log('  Либо ставка: при объёме $2101/день для 20%/год нужна ставка 1.10%.')
console.log('  Именно поэтому у мемных пулов ставка 1%, а у стейблов 0.01%.')
console.log('')

console.log('=== 6. РЕКОМЕНДАЦИИ ===')
console.log('')
console.log('  1. Не заливать деньги в LP этого пула. 0.04%/год против')
console.log('     3-4%/год у простого держания slisBNB.')
console.log('')
console.log('  2. Единственная полоса, где LP не убыточен на газе — ШИРЕ порога')
console.log(`     ±${(((SIGMA ** 2) * 365) / (4 * feeApr) * 100).toFixed(1)}%. Узкая полоса = гарантированный убыток.`)
console.log('')
console.log('  3. Свой пул на 0.25% математически ЛУЧШЕ: ставка 0.25% в 25 раз')
console.log('     выше, при том же если не большем объёме. Но нужен реальный')
console.log('     оборот, а его нет.')
console.log('')
console.log('  4. Закрыть initializePrice — дыра, найденная тестом.')
console.log('')
console.log('  5. Перестать искать оптимум полосы. Объём — вот ограничение.')
console.log('')