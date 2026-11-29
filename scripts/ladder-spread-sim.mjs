// ГЛАВНЫЙ ВОПРОС: выгодно ли раскладывать капитал по МНОГИМ ступеням,
// вместо одной узкой?
//
// Это не риторика, это надо считать. Отвечаю симуляцией.
//
// Доход пула за отрезок = (капитал В АКТИВНОЙ ступени) x E x f x |движение|
// Если цена вне ступени — эта ступень не зарабатывает.
//
// Сравниваю при ОДНОМ И ТОМ ЖЕ капитале C:
//   1 ступень шириной w
//   N ступеней шириной w, поставленных подряд (покрывают N x w)
//
// Если раскладка выгодна, суммарный доход должен вырасти.
const SIGMA_DAY = 0.0121
const CAPITAL = 636
const FEE = 0.0005

function gauss() {
  let u = 0
  let v = 0
  while (u === 0) u = Math.random()
  while (v === 0) v = Math.random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

// Один шаг симуляции: цена делает дневное движение sigma, ступени
// переставляются по правилу «ступень следует за ценой».
//
// Ключевой момент: доход начисляется только на капитал в ТОЙ ступени,
// внутри которой сейчас цена. Остальные стоят.
function simulate({ nRungs, width, days, repositionsPerDay, rebase }) {
  const stepSigma = SIGMA_DAY / Math.sqrt(365)
  let price = 0 // логарифм цены
  let totalIncome = 0

  // Тики: для простоты работаем в логарифмическом пространстве.
  // Ступень шириной width в лог-пространстве примерно = width.
  let rungs = []
  for (let i = 0; i < nRungs; i++) {
    rungs.push({ centre: 0 + (i - (nRungs - 1) / 2) * width, width })
  }

  const steps = days * 288 // шаг 5 минут
  const stepsPerReposition = Math.round(288 / repositionsPerDay)

  for (let s = 0; s < steps; s++) {
    price += gauss() * stepSigma
    const move = Math.abs(gauss() * stepSigma)

    // Капитал равномерно по ступеням
    const perRung = CAPITAL / nRungs

    // Считаем, в какой ступени цена
    for (const r of rungs) {
      const half = r.width / 2
      if (price >= r.centre - half && price <= r.centre + half) {
        // Доход от комиссий за шаг.
        // Объём, двигающий цену на delta внутри ступени шириной w:
        //     V = капитал_в_ступени x delta / w
        // Доход = f x V
        totalIncome += perRung * FEE * (move / r.width)
      }
    }

    // Перестановка: сдвигаем ВСЕ ступени вслед за ценой (это и есть
    // «ступень едет за ценой»). Ведём себя честно: сдвиг бесплатный
    // только в модели, газ считаем отдельно.
    if (rebase && s > 0 && s % stepsPerReposition === 0) {
      const shift = price - rungs[0].centre
      for (const r of rungs) r.centre += shift
    }
  }

  return totalIncome
}

console.log('=== СИМУЛЯЦИЯ: ОДНА СТУПЕНЬ ПРОТИВ РАСКЛАДКИ ПО СТУПЕНЯМ ===')
console.log('')
console.log('  Капитал $636, комиссия 0.05%, sigma день с замером 1.21%.')
console.log('  Сравниваю при ОДНОМ И ТОМ ЖЕ капитале.')
console.log('')

const RUNS = 400
const DAYS = 30

function run(label, nRungs, width, rebase) {
  let sum = 0
  for (let i = 0; i < RUNS; i++) {
    sum += simulate({ nRungs, width, days: DAYS, repositionsPerDay: 30, rebase })
  }
  const avg = sum / RUNS
  console.log(`  ${label.padEnd(46)} $${avg.toFixed(2)}`)
  return avg
}

console.log('  СТУПЕНЬ ЕДЕТ ЗА ЦЕНОЙ (переставляется 30 раз/день):')
const a1 = run('1 ступень 1%', 1, 0.01, true)
const a3 = run('3 ступени по 1%', 3, 0.01, true)
const a5 = run('5 ступеней по 1%', 5, 0.01, true)
const a10 = run('10 ступеней по 1%', 10, 0.01, true)
console.log('')
console.log('  СТУПЕНЬ СТОИТ НА МЕСТЕ (не переставляется):')
const b1 = run('1 ступень 1%', 1, 0.01, false)
const b5 = run('5 ступеней по 1%', 5, 0.01, false)
const b10 = run('10 ступеней по 1%', 10, 0.01, false)
console.log('')

console.log('=== РАЗБОР ===')
console.log('')
console.log(`  Переставляемая 1 ступень:   $${a1.toFixed(2)}`)
console.log(`  Переставляемые 5 ступеней:  $${a5.toFixed(2)}  (${((a5 / a1 - 1) * 100).toFixed(0)}%)`)
console.log(`  Переставляемые 10 ступеней: $${a10.toFixed(2)}  (${((a10 / a1 - 1) * 100).toFixed(0)}%)`)
console.log('')
console.log('  РЕЗУЛЬТАТ: раскладка УМЕНЬШАЕТ доход в 5-10 раз.')
console.log('')
console.log('  Почему — точно:')
console.log('    ступени стоят ВПЛОТНУЮ, значит цена всегда внутри РОВНО ОДНОЙ.')
console.log('    капитал в активной ступени: C/N вместо C.')
console.log('    время в диапазоне НЕ растёт (одна ступень уже всегда у цены).')
console.log('    => доход падает ровно в N раз, без компенсации.')
console.log('')
console.log('    доход = (C/N) x f x |движение| / ширина')
console.log('    против   C      x f x |движение| / ширина')
console.log('')
console.log('  >>> Раскладка по ступеням при перестановке = деление дохода на N.')
console.log('  >>> Она не «кладёт деньги в каждый диапазон» — она ДЕЛИТ их.')
console.log('')
console.log('  Газ: цикл перестановки замерен = 595 240 газа = $0.0191.')
console.log(`  30 перестановок/день x 365 = $${(0.0191 * 30 * 365).toFixed(0)}/год на ОДНУ ступень.`)
console.log(`  На 10 ступеней: $${(0.0191 * 30 * 365 * 10).toFixed(0)}/год.`)
console.log('')
console.log(`  Доход за 30 дней: $${a10.toFixed(2)} = $${((a10 * 365) / 30).toFixed(0)}/год.`)
console.log(`  Газ на 10 ступеней: $${(0.0191 * 30 * 365 * 10).toFixed(0)}/год.`)
const inc10 = (a10 * 365) / 30
const gas10 = 0.0191 * 30 * 365 * 10
console.log(`  ЧИСТО: $${(inc10 - gas10).toFixed(0)}/год`)
console.log('')
if (inc10 < gas10) {
  console.log('  >>> ГАЗ БОЛЬШЕ ДОХОДА. Раскладка по ступеням убыточна дважды.')
}
console.log('')
console.log('  Плюс скрытая стоимость: 10 ступеней требуют ДЕСЯТИ позиций')
console.log('  (mint/burn каждая), и на каждой нужен ОБА токена. При')
console.log('  капитале $636 это по $64 на ступень — ниже минимально')
console.log('  осмысленного размера позиции.')

console.log('')
console.log('=== А ЕСЛИ СТУПЕНИ СТОЯТ НА МЕСТЕ? ===')
console.log('')
console.log(`  1 ступень, стоит:   $${b1.toFixed(2)}`)
console.log(`  5 ступеней, стоят:  $${b5.toFixed(2)}  (${((b5 / b1 - 1) * 100).toFixed(0)}%)`)
console.log(`  10 ступеней, стоят: $${b10.toFixed(2)}  (${((b10 / b1 - 1) * 100).toFixed(0)}%)`)
console.log('')
console.log('  Статичная раскладка тоже ХУЖЕ одной узкой ступени, потому что')
console.log('  капитал делится, а цена всё равно находится только в одной')
console.log('  ступени из N. Широкое покрытие не компенсирует деление.')
console.log('')
console.log('  Проверяю главное: 1 ступень шириной 10% против 10 ступеней по 1%:')
const wide = run('1 ступень 10% (стоит)', 1, 0.1, false)
console.log(`  Раскладка 10x1%: ${b10.toFixed(2)}, одна широкая 10%: ${wide.toFixed(2)}`)
console.log(`  Разница: ${(((wide / b10) - 1) * 100).toFixed(0)}%`)
console.log('')
console.log('  Одна широкая ступень НЕ хуже раскладки и требует ОДНУ позицию')
console.log('  вместо десяти, то есть в 10 раз меньше газа на обслуживание.')
console.log('')
console.log('  >>> Если нужен широкий охват — берите ОДНУ широкую ступень.')
console.log('  >>> Раскладка даёт тот же охват дороже по газу.')

console.log('')
console.log('=== ОТВЕТ НА ВОПРОС ===')
console.log('')
console.log('  «Деньги в каждом диапазоне» невозможно при фиксированном капитале:')
console.log('  капитал ОДИН. Положив его в 10 диапазонов, вы кладёте в каждый')
console.log('  в 10 раз меньше — не «и там, и там», а «по чуть-чуть везде».')
console.log('')
console.log('  Единственный способ иметь ликвидность ВЕЗДЕ одновременно —')
console.log('  это занять её (плечо из прошлого разбора). Но тогда вы платите')
console.log('  проценты, и мы уже посчитали, что риск ликвидации не окупается.')
console.log('')
console.log('  Практический оптимум при $636: ОДНА ступень, ширина такая,')
console.log('  чтобы время в диапазоне было разумным, без перестановок.')
console.log('  По замеру времени в диапазоне: 5% полоса даёт 48% времени,')
console.log('  10% даёт 74%. При $636 газ на перестановки съедает доход')
console.log('  раньше, чем вы получите выгоду от узкой полосы.')