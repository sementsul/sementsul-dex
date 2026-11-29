// Two claims to test with real numbers:
//   A) "я за пару минут заработаю 3 цента на нашем пуле"
//   B) "на Pancake у меня был доход $15 в одну секунду"
//
// For (A) I use our own pool's actual history: 81 swaps, 16.6 h,
// $1,297.45 turnover, $0.6487 fees. That is the only real sample we have.
// For (B) I check whether $15 in one second is arithmetically possible
// at Pancake's depth, and what it implies about position size.
const HIST = {
  swaps: 81,
  hours: 16.6,
  turnover: 1297.45,
  fees: 0.6487,
  depthPer1pct: 2223,
}

console.log('=== A) "3 ЦЕНТА ЗА ПАРУ МИНУТ" — ПРОВЕРКА НА НАШЕЙ ИСТОРИИ ===')
console.log(`  реальный эпизод: ${HIST.swaps} свапов за ${HIST.hours} ч`)
console.log(`  оборот $${HIST.turnover}   комиссии $${HIST.fees}`)
const perHour = HIST.fees / HIST.hours
const perMin = perHour / 60
console.log('')
console.log(`  комиссии в час      $${perHour.toFixed(4)}`)
console.log(`  комиссии в минуту   $${perMin.toFixed(5)}`)
console.log(`  за 2 минуты         $${(perMin * 2).toFixed(5)}`)
console.log('')
const target = 0.03
const minutesNeeded = target / perMin
console.log(`  чтобы заработать $${target.toFixed(2)} по этой ставке нужно`)
console.log(`  ${minutesNeeded.toFixed(0)} минут = ${(minutesNeeded / 60).toFixed(1)} часов`)
console.log('')
console.log(`  то есть "3 цента за пару минут" — это в ${(minutesNeeded / 2).toFixed(0)} раз`)
console.log('  быстрее среднего темпа того эпизода.')

console.log('')
console.log('=== НО РАСПРЕДЕЛЕНИЕ НЕРОВНОЕ, ПРОВЕРИМ ПОТОЛОК ===')
// A single swap is capped by capital: fee <= capital * feeRate
const CAP = 610
const FEE = 0.0005
const maxSingle = CAP * FEE
console.log(`  максимум с ОДНОГО свапа при $${CAP}: $${maxSingle.toFixed(3)}`)
console.log(`  то есть 3 цента можно взять одним свапом объёмом $${(0.03 / FEE).toFixed(0)}`)
console.log('')
console.log(`  это ${(0.03 / maxSingle * 100).toFixed(0)}% от потолка — теоретически возможно,`)
console.log(`  если придёт свап на $${(0.03 / FEE).toFixed(0)}.`)
console.log('')
console.log('  НО: свап на $60 высосет из нашего диапазона ±2% почти всё.')
console.log(`  объём, который ВЫСАСЫВАЕТ диапазон ±2% при $${CAP}: ~$311`)
console.log('  значит $60 — это 19% диапазона. Цена сдвинется на ~0.4%.')
console.log('  После этого мы уже не в центре, а следующий свап даст меньше.')

console.log('')
console.log('=== B) "$15 В ОДНУ СЕКУНДУ" НА PANCAKE ===')
const PANCAKE_DEPTH = 2122824 // per 1%
const pancakeFee = 0.0005
console.log(`  глубина Pancake 0.05%: $${PANCAKE_DEPTH.toLocaleString()} на 1%`)
console.log('')
console.log('  $15 комиссий при 0.05% = объём $30,000')
const neededMove = 30000 / PANCAKE_DEPTH * 100
console.log(`  $30,000 объёма на глубине $2.12M = движение ${neededMove.toFixed(3)}%`)
console.log('')
console.log('  Это НОРМАЛЬНОЕ движение для той глубины. Оно происходит постоянно.')
console.log('  Вопрос не в том, возможно ли это — а чья это была доля.')
console.log('')
console.log('  Если вы были ЕДИНСТВЕННЫМ LP в узком диапазоне, покрывавшем')
console.log('  это движение, вы взяли все $15. Если ваша позиция была 0.1%')
console.log('  пула, вы взяли $0.015.')
console.log('')
console.log('  Ключевое: на Pancake $30,000 проходит ЧЕРЕЗ ТЕБЯ, если ты стоишь')
console.log('  в нужном диапазоне, потому что там глубина $2.12M и роутер')
console.log('  действительно туда отправляет. У нас роутер не отправляет ничего.')

console.log('')
console.log('=== ГЛАВНОЕ РАЗЛИЧИЕ ===')
console.log('  Pancake:  глубина $2.12M  ->  роутер шлёт $30k  ->  вы берёте долю')
console.log(`  Наш пул:  глубина $15.9   ->  роутер не шлёт   ->  вы берёте $0`)
console.log('')
console.log('  И даже если бы прислал:')
console.log(`  $30k в наш пул = диапазон высасывается за ${(30000 / (CAP * 1.0)).toFixed(0)}x капитала`)
console.log(`  максимум, что мы физически можем взять с одного свапа: $${maxSingle.toFixed(2)}`)
console.log(`  это в ${(15 / maxSingle).toFixed(0)} раз меньше ваших $15.`)

console.log('')
console.log('=== ОТВЕТ В ОДНУ СТРОКУ ===')
console.log(`  скачок может принести максимум $${maxSingle.toFixed(2)} с одного свапа,`)
console.log(`  и только если кто-то пришлёт его НАМ, а не на Pancake.`)
console.log(`  $15 требуют минимум $${(15 / FEE).toLocaleString()} капитала. У нас $${CAP}.`)
console.log('')
console.log('  Потолок задаёт капитал, а не волатильность.')
console.log('  Скачок меняет КОГДА придёт объём, но не СКОЛЬКО его пройдёт.')

// ---- breakeven check: does one max swap even pay for gas? ----
console.log('')
console.log('=== УНИЗИТЕЛЬНАЯ АРИФМЕТИКА ===')
const GAS_DEPLOY = 0.000658 * 546.68
const GAS_REBAL = 0.019
console.log(`  максимум с одного свапа          $${maxSingle.toFixed(2)}`)
console.log(`  газ на деплой                    $${GAS_DEPLOY.toFixed(2)}`)
console.log(`  газ на один перенос диапазона    $${GAS_REBAL.toFixed(3)}`)
console.log('')
console.log(`  один максимальный свап ($${maxSingle.toFixed(2)}) не покрывает деплой ($${GAS_DEPLOY.toFixed(2)}).`)
console.log(`  он покрывает ${(maxSingle / GAS_REBAL).toFixed(0)} переносов диапазона.`)
console.log('')
console.log(`  чтобы свап был больше газа деплоя, нужно сыграть ${(GAS_DEPLOY / maxSingle).toFixed(1)} таких свапа.`)
console.log(`  а по реальной статистике один свап даёт $${(HIST.fees / HIST.swaps).toFixed(4)}.`)
console.log(`  значит на отбивку деплоя нужно ${Math.ceil(GAS_DEPLOY / (HIST.fees / HIST.swaps))} свапов.`)
console.log(`  при ${HIST.swaps} свапах за ${HIST.hours} ч это ${(Math.ceil(GAS_DEPLOY / (HIST.fees / HIST.swaps)) / (HIST.swaps / HIST.hours)).toFixed(0)} часов торговли.`)
console.log(`  и это только деплой. потери от IL при этом никто не отменял.`)