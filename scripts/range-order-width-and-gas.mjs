// ПОСЛЕДНИЕ ДВА ВОПРОСА.
//
// 1. Минимальная ширина диапазона на тире 0.05% (шаг 10 тиков) —
//    можно ли вообще сделать полосу «$581-590»?
// 2. Кто платит газ: утверждается «за счёт газа трейдера, пересекающего
//    границу». Проверяем, во что это превращается для трейдера.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const POOL_005 = '0x36696169C63e42cd08ce11f5deeBbCeBae652050'
const POOL_001 = '0x172fcD41E0913e95784454622d1c3724f546f849'

const abi = parseAbi([
  'function tickSpacing() view returns (int24)',
  'function fee() view returns (uint24)',
  'function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint32, bool)',
])

console.log('=== 1. МИНИМАЛЬНАЯ ШИРИНА ДИАПАЗОНА ===')
console.log('')
for (const [label, addr] of [
  ['0.05%', POOL_005],
  ['0.01%', POOL_001],
]) {
  const [spacing, fee, slot] = await Promise.all([
    client.readContract({ address: addr, abi, functionName: 'tickSpacing' }),
    client.readContract({ address: addr, abi, functionName: 'fee' }),
    client.readContract({ address: addr, abi, functionName: 'slot0' }),
  ])
  const sp = Number(spacing)
  // Минимальная ширина = один шаг. В процентах: 1.0001^sp - 1
  const minWidthPct = (Math.pow(1.0001, sp) - 1) * 100
  console.log(`  тир ${label}: шаг ${sp} тиков`)
  console.log(`     минимальная ширина: ${sp} тиков = ${minWidthPct.toFixed(4)}% по цене`)
  console.log(`     текущий tick: ${slot[1]}`)
  console.log('')
}

console.log('=== ПРОВЕРКА ПРИМЕРА АВТОРА: $581-$590 при цене $580 ===')
console.log('')
const tickNow = -63118
const priceNow = 550.84
console.log(`  на самом деле цена сейчас $${priceNow}, не $580`)
console.log('')
// Автор: $581-$590 при цене $580. Ширина = (590-581)/580 = 1.55%
const widthPct = ((590 - 581) / 580) * 100
const lowerPct = ((581 - 580) / 580) * 100
const upperPct = ((590 - 580) / 580) * 100
console.log(`  ширина диапазона в примере: ${widthPct.toFixed(2)}%`)
console.log(`  от цены до нижней границы: ${lowerPct.toFixed(3)}%`)
console.log(`  от цены до верхней границы: ${upperPct.toFixed(2)}%`)
console.log('')
console.log(`  на тире 0.05% (шаг 10 тиков = 0.1%) этот диапазон помещается:`)
console.log(`     ${widthPct.toFixed(2)}% / 0.1% = ${Math.floor(widthPct / 0.1)} шагов — да`)
console.log('')
console.log('  НО ОБРАТИТЕ ВНИМАНИЕ на асимметрию:')
console.log(`     нижняя граница всего в ${lowerPct.toFixed(3)}% от цены`)
console.log(`     верхняя — в ${upperPct.toFixed(2)}%`)
console.log(`     соотношение ${(upperPct / lowerPct).toFixed(1)}:1`)
console.log('')
console.log('  Это значит: цена дойдёт до нижней границы почти сразу')
console.log('  (нужно всего +0.17%), а до верхней — в 10 раз дольше.')

console.log('')
console.log('=== 2. КТО ПЛАТИТ ГАЗ ===')
console.log('')
const GWEI = 0.05
const BNB_USD = 550.39
const gasUsd = (u) => (u * GWEI * 1e-9 * BNB_USD)

// Замерено на форке
const GAS_MINT = 372_529
const GAS_FULL_CYCLE = 609_159
const GAS_NORMAL_SWAP = 120_310

console.log('  Обычный своп в нашем пуле:    ' + GAS_NORMAL_SWAP.toLocaleString().padStart(9) + ` газа = $${gasUsd(GAS_NORMAL_SWAP).toFixed(5)}`)
console.log('  Mint range order на Pancake:  ' + GAS_MINT.toLocaleString().padStart(9) + ` газа = $${gasUsd(GAS_MINT).toFixed(5)}`)
console.log('  Полный цикл (mint+close):     ' + GAS_FULL_CYCLE.toLocaleString().padStart(9) + ` газа = $${gasUsd(GAS_FULL_CYCLE).toFixed(5)}`)
console.log('')
const swapWithMint = GAS_NORMAL_SWAP + GAS_MINT
console.log(`  Своп, пересекающий границу (наш пул + mint):`)
console.log(`     ${swapWithMint.toLocaleString()} газа = $${gasUsd(swapWithMint).toFixed(5)}`)
console.log(`     это в ${(swapWithMint / GAS_NORMAL_SWAP).toFixed(1)}x дороже обычного свопа`)
console.log('')
console.log('  УТВЕРЖДЕНИЕ «за счёт газа трейдера» — ВЕРНО, но это и есть')
console.log('  главная проблема:')
console.log('')
console.log('  Трейдер, который просто хотел обменять токены, внезапно платит')
console.log('  за открытие чужой позиции на Pancake. Он этого не выбирал.')
console.log('')
console.log(`  В газе: ${GAS_MINT.toLocaleString()} лишних единиц. В долларах при`)
console.log(`  0.05 gwei это $${gasUsd(GAS_MINT).toFixed(5)} — терпимо на BSC.`)
console.log('')
console.log('  НО: газ в BSC дешёвый СЕЙЧАС. При 3 gwei (обычный уровень для BSC')
console.log(`  в активные периоды) mint стоит $${(GAS_MINT * 3 * 1e-9 * BNB_USD).toFixed(3)},`)
console.log(`  а полный цикл $${(GAS_FULL_CYCLE * 3 * 1e-9 * BNB_USD).toFixed(3)}.`)
console.log('  Это уже заметно для свопа на $100.')

console.log('')
console.log('=== 3. А ЕСЛИ У ТРЕЙДЕРА НЕ ХВАТИТ ГАЗА ===')
console.log('')
console.log('  Своп не пройдёт вообще. То есть пул, у которого кончилась')
console.log('  ликвидность в диапазоне, будет ОТКАЗЫВАТЬ в свопах не потому,')
console.log('  что не может, а потому что не хватает газа на побочную работу.')
console.log('')
console.log('  Это делает поведение пула непредсказуемым для агрегаторов:')
console.log('  они оценивают газ заранее и не знают, пересекут ли границу.')

console.log('')
console.log('=== 4. ГЛАВНОЕ: ЭТО НЕ ДОХОД, А ПРОДАЖА ===')
console.log('')
console.log('  Range order выше цены = лимитная ПРОДАЖА BNB за USDT.')
console.log('  Когда цена дойдёт до верхней границы, весь BNB будет продан.')
console.log('')
console.log('  LP вносил WBNB. После завершения у него USDT.')
console.log('  Это НЕ «доходность» — это принудительная продажа по цене $581-590.')
console.log('')
console.log('  «Прибыль относительно дна $580» — иллюзия:')
console.log('  BNB не был КУПЛЕН по $580, он был в пуле. Цена покупки LP')
console.log('  неизвестна. Если LP вошёл по $620, продажа по $590 — убыток $30.')
console.log('')
console.log('  Продажа по $585 вместо рыночных $580 — это +0.86%, то есть')
console.log(`  $5.5 на $636. Вот и вся «прибыль». Газ цикла: $${gasUsd(GAS_FULL_CYCLE).toFixed(3)}.`)
console.log(`  Чистый результат: $${(636 * 0.0086 - gasUsd(GAS_FULL_CYCLE)).toFixed(2)} — и это ЕСЛИ цена`)
console.log('  дойдёт до верхней границы, что случается не всегда.')