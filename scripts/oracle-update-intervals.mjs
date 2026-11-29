// РЕШАЮЩИЙ ЗАМЕР ДЛЯ ВАРИАНТА 1 (PMM).
//
// Идея PMM: пул держит цену не по своей кривой, а по оракулу. Значит всё
// зависит от ОДНОГО числа — как часто оракул обновляется.
//
// Один замер «28 секунд назад» ничего не доказывает: это могло быть удачное
// мгновение. Берём последние 60 раундов и считаем РАСПРЕДЕЛЕНИЕ интервалов:
// медиану, максимум, и сколько раз интервал превышал 1 минуту.
//
// Именно максимальный интервал — это окно, в котором арбитражник видит
// расхождение и снимает деньги с пула.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const abi = parseAbi([
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
  'function getRoundData(uint80 _roundId) view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
  'function decimals() view returns (uint8)',
  'function description() view returns (string)',
])

const BNB_USD = '0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE'
const BLOCK_S = 0.45

const [latest, dec, desc] = await Promise.all([
  client.readContract({ address: BNB_USD, abi, functionName: 'latestRoundData' }),
  client.readContract({ address: BNB_USD, abi, functionName: 'decimals' }),
  client.readContract({ address: BNB_USD, abi, functionName: 'description' }),
])

console.log(`=== ${desc} (Chainlink на BSC) ===`)
console.log(`  decimals: ${dec}`)
const latestRound = BigInt(latest[0])
console.log(`  последний раунд: ${latestRound}`)
console.log('')

// Собираем последние 60 раундов
const N = 60
const rounds = []
for (let i = 0n; i < BigInt(N); i++) {
  const id = latestRound - i
  if (id <= 0n) break
  try {
    const r = await client.readContract({ address: BNB_USD, abi, functionName: 'getRoundData', args: [id] })
    rounds.push({
      roundId: Number(r[0]),
      price: Number(r[1]) / 10 ** Number(dec),
      updatedAt: Number(r[3]),
    })
  } catch {
    break
  }
}

rounds.reverse() // от старых к новым

if (rounds.length < 3) {
  console.log('  не удалось собрать историю раундов')
  process.exit(0)
}

const intervals = []
for (let i = 1; i < rounds.length; i++) {
  const dt = rounds[i].updatedAt - rounds[i - 1].updatedAt
  if (dt > 0) intervals.push(dt)
}

intervals.sort((a, b) => a - b)
const n = intervals.length
const median = intervals[Math.floor(n / 2)]
const mean = intervals.reduce((s, x) => s + x, 0) / n
const max = intervals[n - 1]
const min = intervals[0]

console.log(`=== ИНТЕРВАЛЫ ОБНОВЛЕНИЯ (${n} переходов) ===`)
console.log('')
console.log(`  минимальный: ${min} с  = ${(min / BLOCK_S).toFixed(0)} блоков BSC`)
console.log(`  медиана:     ${median} с  = ${(median / BLOCK_S).toFixed(0)} блоков`)
console.log(`  среднее:     ${mean.toFixed(1)} с = ${(mean / BLOCK_S).toFixed(0)} блоков`)
console.log(`  МАКСИМУМ:    ${max} с  = ${(max / BLOCK_S).toFixed(0)} блоков`)
console.log('')

// Распределение по корзинам
const buckets = { '<15с': 0, '15-30с': 0, '30-60с': 0, '60-120с': 0, '>120с': 0 }
for (const x of intervals) {
  if (x < 15) buckets['<15с']++
  else if (x < 30) buckets['15-30с']++
  else if (x < 60) buckets['30-60с']++
  else if (x < 120) buckets['60-120с']++
  else buckets['>120с']++
}
console.log('  распределение:')
for (const [k, v] of Object.entries(buckets)) {
  const pct = ((v / n) * 100).toFixed(0)
  const bar = '#'.repeat(Math.round((v / n) * 40))
  console.log(`    ${k.padEnd(9)} ${String(v).padStart(3)} (${pct.padStart(3)}%) ${bar}`)
}
console.log('')

const over60 = intervals.filter((x) => x > 60).length
const over120 = intervals.filter((x) => x > 120).length
console.log(`  интервалов дольше 60 с:  ${over60} из ${n} = ${((over60 / n) * 100).toFixed(1)}%`)
console.log(`  интервалов дольше 120 с: ${over120} из ${n} = ${((over120 / n) * 100).toFixed(1)}%`)
console.log('')

// Сколько раз цена двигалась между раундами
const moves = []
for (let i = 1; i < rounds.length; i++) {
  const a = rounds[i - 1].price
  const b = rounds[i].price
  if (a > 0) moves.push(Math.abs(b - a) / a)
}
moves.sort((x, y) => x - y)
const medMove = moves[Math.floor(moves.length / 2)]
const maxMove = moves[moves.length - 1]
const meanMove = moves.reduce((s, x) => s + x, 0) / moves.length
console.log('=== ДВИЖЕНИЕ ЦЕНЫ ЗА ОДИН ИНТЕРВАЛ ===')
console.log(`  медиана: ${(medMove * 100).toFixed(4)}%`)
console.log(`  среднее: ${(meanMove * 100).toFixed(4)}%`)
console.log(`  максимум: ${(maxMove * 100).toFixed(4)}%`)
console.log('')

console.log('=== ЧТО ЭТО ЗНАЧИТ ДЛЯ PMM ===')
console.log(`  Пул с ценой по оракулу держит устаревшую цену в среднем ${mean.toFixed(0)} с.`)
console.log(`  BSC за это время делает ${(mean / BLOCK_S).toFixed(0)} блоков.`)
console.log('  В каждом блоке арбитражник может торговать против пула по цене,')
console.log('  которую оракул ещё не обновил.')
console.log('')
console.log(`  Худший замеренный разрыв: ${max} с = ${(max / BLOCK_S).toFixed(0)} блоков.`)
console.log('  За это время цена успевает уйти на всю величину движения,')
console.log('  а пул всё ещё торгует по старой.')

// Проверка Pyth-кандидата
console.log('')
console.log('=== PYTH: ПРОВЕРКА КАНДИДАТА ===')
const PYTH = '0x4D7E825f80bDf85e913E0DD2A2D54927e9dE1594'
try {
  const code = await client.getCode({ address: PYTH })
  console.log(`  адрес ${PYTH}: ${code ? `${(code.length - 2) / 2} байт кода` : 'пусто'}`)
  // 680 байт — это НЕ полноценный контракт Pyth (у него тысячи байт).
  // Скорее всего прокси или заглушка. Проверяем сигнатуру.
  const pythAbi = parseAbi(['function getPriceUnsafe(bytes32 id) view returns (int64 price, uint64 conf, int32 expo, uint256 publishTime)'])
  try {
    const p = await client.readContract({ address: PYTH, abi: pythAbi, functionName: 'getPriceUnsafe', args: ['0x2f95862b045670cd22bee3114c39763a4a08beeb663b145d283c31d7d1101c4f'] })
    console.log(`  getPriceUnsafe ответил: price=${p[0]}, publishTime=${p[3]}`)
  } catch (e) {
    console.log(`  getPriceUnsafe НЕ отвечает — это не Pyth-контракт с ценами`)
    console.log(`     ${String(e.shortMessage || e.message).split('\n')[0].slice(0, 90)}`)
  }
} catch (e) {
  console.log(`  ошибка: ${String(e.shortMessage || e.message).slice(0, 70)}`)
}
console.log('')
console.log('  Важно: Pyth работает по pull-модели. Цену надо ОБНОВЛЯТЬ в самой')
console.log('  транзакции и платить за это. То есть каждый своп дороже, и без')
console.log('  обновления цена устаревает так же, как у Chainlink, только хуже —')
console.log('  потому что обновляет её сам пользователь, когда захочет.')