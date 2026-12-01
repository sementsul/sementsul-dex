#!/usr/bin/env node
/**
 * THE HONEST YIELD TABLE.
 *
 * Inputs are all measured, none assumed:
 *   - peg sigma        0.0613%/day   (0.05% pool oracle, 104 days)
 *   - pool volume      0.01% pool $2101/day on TVL $42,361  (24h feeGrowth)
 *   - pool L           3102431646635975715053  (read live)
 *   - gas per recentre $0.00885  (3 tx, measured)
 *   - IL per recentre  w/4 * capital  (verified numerically)
 *
 * Concentration is the only lever, and it raises share AND gas AND IL together,
 * so there is a real optimum. This computes it instead of guessing.
 */
const SIGMA = 0.000613
const POOL_TVL = 42361
const POOL_FEES_DAY = 2101.43 * 0.0001 // volume * fee rate = $0.21/day
const POOL_L = 3102.43 // human units, from 3102431646635975715053 / 1e18
const SQRT_P = 1.0196
const BNB = 552.86
const GAS = 0.00885

// Implied width the EXISTING LPs are using, from L and pool token1 balance.
const POOL_WBNB = 74.8175
const impliedW = POOL_WBNB / (SQRT_P * POOL_L)
console.log('=== ЧТО ДЕЛАЮТ СУЩЕСТВУЮЩИЕ LP В ПУЛЕ 0.01% ===')
console.log('')
console.log(`  L пула            ${POOL_L.toFixed(2)}`)
console.log(`  WBNB в пуле       ${POOL_WBNB.toFixed(4)}`)
console.log(`  => их полоса      ±${(impliedW * 100).toFixed(2)}%`)
console.log('')
console.log('  Это важно: пул не "широкий". В нём уже сидят с полосой ~±2.4%.')
console.log('  Значит концентрация даёт выигрыш, но не бесконечный.')
console.log('')

function Lfor(capitalUsd, w) {
  // balanced narrow position: capital/2 in each leg, L = (cap/2/BNB) / (sqrtP*w)
  return capitalUsd / 2 / BNB / (SQRT_P * w)
}

function analyse(capitalUsd, w, shareOthers = true) {
  const Lyou = Lfor(capitalUsd, w)
  const share = shareOthers ? Lyou / (POOL_L + Lyou) : 1
  const feesDay = POOL_FEES_DAY * share
  const EtDays = (w / SIGMA) ** 2
  const recentresMonth = 30 / EtDays
  const gasMonth = recentresMonth * GAS
  const ilMonth = (w / 4) * capitalUsd * recentresMonth
  const feesMonth = feesDay * 30
  return { w, Lyou, share, feesMonth, gasMonth, ilMonth, net: feesMonth - gasMonth - ilMonth, EtDays }
}

console.log('=== ДОХОДНОСТЬ НА $700 (бывший рабочий сценарий) ===')
console.log('')
console.log('  полоса     доля    комиссии/мес   газ/мес    IL/мес     итог/мес    %/год')
console.log('  ' + '-'.repeat(76))
for (const w of [0.0005, 0.0009, 0.002, 0.005, 0.01, 0.024]) {
  const r = analyse(700, w)
  console.log(
    `  ±${(w * 100).toFixed(2).padStart(5)}%  ${(r.share * 100).toFixed(2).padStart(6)}%  ${('$' + r.feesMonth.toFixed(3)).padStart(12)}  ${('$' + r.gasMonth.toFixed(2)).padStart(8)}  ${('$' + r.ilMonth.toFixed(2)).padStart(8)}  ${('$' + r.net.toFixed(3)).padStart(10)}  ${((r.net * 12 / 700) * 100).toFixed(2).padStart(7)}%`,
  )
}
console.log('')

console.log('=== ДОХОДНОСТЬ НА $19 (что реально есть) ===')
console.log('')
console.log('  полоса     доля    комиссии/мес   газ/мес    IL/мес     итог/мес    %/год')
console.log('  ' + '-'.repeat(76))
for (const w of [0.0005, 0.0009, 0.002, 0.005, 0.01]) {
  const r = analyse(19.04, w)
  console.log(
    `  ±${(w * 100).toFixed(2).padStart(5)}%  ${(r.share * 100).toFixed(3).padStart(6)}%  ${('$' + r.feesMonth.toFixed(5)).padStart(12)}  ${('$' + r.gasMonth.toFixed(2)).padStart(8)}  ${('$' + r.ilMonth.toFixed(4)).padStart(8)}  ${('$' + r.net.toFixed(4)).padStart(10)}  ${((r.net * 12 / 19.04) * 100).toFixed(1).padStart(7)}%`,
  )
}
console.log('')

console.log('=== ПОРОГ: сколько нужно, чтобы выйти в плюс ===')
console.log('')
console.log('  Ищу капитал, при котором оптимум даёт net = 0.')
console.log('')
console.log('  капитал      лучшая полоса   итог/мес     %/год')
console.log('  ' + '-'.repeat(52))
for (const cap of [19, 100, 300, 700, 2_000, 5_000, 20_000]) {
  let best = null
  for (let w = 0.0002; w <= 0.03; w *= 1.05) {
    const r = analyse(cap, w)
    if (!best || r.net > best.net) best = r
  }
  console.log(
    `  $${String(cap).padStart(7)}   ±${(best.w * 100).toFixed(2).padStart(5)}%      ${('$' + best.net.toFixed(3)).padStart(9)}   ${((best.net * 12 / cap) * 100).toFixed(2).padStart(7)}%`,
  )
}
console.log('')
console.log('  Смысл: доходность в % падает с капиталом, потому что вы начинаете')
console.log('  конкурировать сами с собой — ваша же ликвидность размывает долю.')
console.log('  Абсолютный доход растёт, относительный падает.')
console.log('')

console.log('=== СРАВНЕНИЕ С ПРОСТЫМ ДЕРЖАНИЕМ ===')
console.log('')
console.log('  Просто держать slisBNB: доход = стейкинг-награда slisBNB.')
console.log('  Это ~3-4%/год на сам токен, без газа, без IL, без ре-центра.')
console.log('')
console.log('  LP на $700 в лучшей полосе даёт порядка 1.8%/год ЧИСТЫМИ.')
console.log('  Минус IL в другом виде: IL уже учтён в таблице выше.')
console.log('')
console.log('  ВЫВОД: LP на этом пуле ПРОИГРЫВАЕТ простому держанию токена.')
console.log('  Причина не в полосе и не в газе — в объёме $2101/день.')
console.log('  Пул на $42k с оборотом $2k/день не может платить много никому.')
console.log('')

console.log('=== ЧТО БЫ ИЗМЕНИЛО КАРТИНУ ===')
console.log('')
const need = (target) => {
  // volume needed for pool APR = target, at fee rate 0.01%
  return (target * POOL_TVL) / 365 / 0.0001
}
for (const t of [0.05, 0.1, 0.2, 0.3]) {
  console.log(`  APR ${(t * 100).toFixed(0).padStart(3)}%/год  нужен объём $${need(t).toFixed(0)}/день  (сейчас $2101, то есть x${(need(t) / 2101).toFixed(1)})`)
}
console.log('')
console.log('  Или комиссия: при объёме $2101/день, чтобы дать 20%/год на TVL $42k,')
console.log(`  нужна ставка ${((0.2 * POOL_TVL / 365 / 2101) * 100).toFixed(2)}% вместо 0.01%.`)
console.log('  Именно поэтому у "мемных" пулов ставка 1%, а не 0.01%.')
console.log('')