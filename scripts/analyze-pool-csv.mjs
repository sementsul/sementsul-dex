#!/usr/bin/env node
/**
 * Разбор выгрузки BscScan по старому пулу WBNB/USDT 0x37c770…0278.
 *
 * Задача: понять, сколько РЕАЛЬНО было объёма и комиссий, и на каком отрезке
 * времени. Раньше я утверждал, что объёма не было — надо проверить по фактам,
 * а не по одному замеру feeGrowth, который дал ноль за последние сутки.
 */
import { readFileSync } from 'node:fs'

const FILE = process.argv[2] ?? 'C:\\Users\\Геннадий\\Downloads\\export-tokentxns-1796016239057.csv'
const POOL = '0x37c7702b589c69d1e4f4ad32e19f372ed6780278'

const raw = readFileSync(FILE, 'utf8').replace(/^\uFEFF/, '')
const lines = raw.split(/\r?\n/).filter((l) => l.trim())
const header = parseLine(lines[0])
const rows = lines.slice(1).map((l) => {
  const cells = parseLine(l)
  const o = {}
  header.forEach((h, i) => (o[h] = cells[i] ?? ''))
  return o
})

function parseLine(line) {
  const out = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (q && line[i + 1] === '"') { cur += '"'; i++ }
      else q = !q
    } else if (ch === ',' && !q) { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}

// Подстрочные цифры BscScan: 0.0₅4781 = 0.0 + 5 нулей + 4781 -> 0.000004781
const SUB = { '₀': 0, '₁': 1, '₂': 2, '₃': 3, '₄': 4, '₅': 5, '₆': 6, '₇': 7, '₈': 8, '₉': 9 }
function num(s) {
  if (!s) return 0
  s = s.replace(/[$,]/g, '').trim()
  if (s === '') return 0
  const m = s.match(/^(\d*)\.?(\d*)₍?([₀-₉]+)(\d*)$/)
  if (m) {
    const [, ip, pre, sub, post] = m
    const zeros = [...sub].map((c) => SUB[c]).join('')
    return Number(`${ip || '0'}.${pre}${'0'.repeat(Number(zeros))}${post}`)
  }
  const v = Number(s)
  return Number.isFinite(v) ? v : 0
}

console.log('=== ВЫГРУЗКА BscScan ===')
console.log('')
console.log('  файл   ', FILE.split('\\').pop())
console.log('  строк  ', rows.length)
console.log('')

// Метод в этой выгрузке: у первой строки транзакции — название метода,
// у последующих строк той же транзакции — префикс хеша. Собираем по хешу.
const tx = new Map()
for (const r of rows) {
  const key = r['Transaction Hash']
  if (!tx.has(key)) tx.set(key, { hash: key, method: r.Method, when: r['DateTime (UTC)'], legs: [] })
  tx.get(key).legs.push(r)
}
console.log('  транзакций', tx.size)
console.log('')

const poolTx = [...tx.values()].filter((t) => t.legs.some((l) => {
  const f = l.From.toLowerCase(), to = l.To.toLowerCase()
  return f === POOL || to === POOL
}))
console.log('  из них касаются пула', poolTx.length)
console.log('')

const swaps = poolTx.filter((t) => !/^(Burn|Collect)$/i.test(t.method ?? ''))
const burns = poolTx.filter((t) => /^Burn$/i.test(t.method ?? ''))
const collects = poolTx.filter((t) => /^Collect$/i.test(t.method ?? ''))

console.log('=== СОСТАВ ===')
console.log('')
console.log('  свопов    ', swaps.length)
console.log('  burn      ', burns.length)
console.log('  collect   ', collects.length)
console.log('')

// Объём считаем по ноге WBNB: в каждом свопе она одна
let volWbnb = 0
let volUsd = 0
const times = []
for (const t of swaps) {
  if (t.when) times.push(t.when)
  for (const l of t.legs) {
    if (/WBNB/i.test(l.Token) && l.Amount) volWbnb += num(l.Amount)
  }
}
console.log('=== ОБЪЁМ ===')
console.log('')
console.log('  WBNB (сумма ног) ', volWbnb.toFixed(6))
console.log('  по $552.86       ', '$' + (volWbnb * 552.86).toFixed(2))
console.log('')

times.sort()
if (times.length) {
  const first = new Date(times[0])
  const last = new Date(times[times.length - 1])
  const mins = (last - first) / 60000
  console.log('=== ВРЕМЯ ===')
  console.log('')
  console.log('  первый своп ', times[0])
  console.log('  последний   ', times[times.length - 1])
  console.log('  окно        ', mins.toFixed(0), 'минут')
  console.log('')
  if (mins < 60) {
    console.log('  ВСЁ УМЕСТИЛОСЬ В ' + mins.toFixed(0) + ' МИНУТ ОДНОГО ДНЯ.')
    console.log('  Это НЕ суточный объём. Это разовый всплеск.')
    console.log('')
  }
}

// Комиссии: то, что реально вывели через Collect
let feeWbnb = 0
let feeUsdt = 0
for (const t of collects) {
  for (const l of t.legs) {
    if (l.From.toLowerCase() !== POOL) continue
    if (/WBNB/i.test(l.Token)) feeWbnb += num(l.Amount)
    if (/BSC-USD|USDT/i.test(l.Token)) feeUsdt += num(l.Amount)
  }
}
console.log('=== КОМИССИИ, ВЫВЕДЕННЫЕ ЧЕРЕЗ COLLECT ===')
console.log('')
console.log('  WBNB  ', feeWbnb.toFixed(6), '= $' + (feeWbnb * 552.86).toFixed(2))
console.log('  USDT  ', feeUsdt.toFixed(6), '= $' + feeUsdt.toFixed(2))
console.log('  итого ', '$' + (feeWbnb * 552.86 + feeUsdt).toFixed(2))
console.log('')

// Сверка: объём x комиссия
const implied = volWbnb * 552.86 * 0.0005
console.log('=== СВЕРКА ===')
console.log('')
console.log('  объём $' + (volWbnb * 552.86).toFixed(2) + ' x 0.05% = $' + implied.toFixed(2) + ' комиссий')
console.log('  выведено                                  $' + (feeWbnb * 552.86 + feeUsdt).toFixed(2))
console.log('')

console.log('=== РАЗБИВКА ПО КОНТРАГЕНТАМ ===')
console.log('')
const who = new Map()
for (const t of swaps) {
  for (const l of t.legs) {
    if (!/WBNB/i.test(l.Token)) continue
    const other = l.From.toLowerCase() === POOL ? l.To.toLowerCase() : l.From.toLowerCase()
    if (other === POOL) continue
    who.set(other, (who.get(other) ?? 0) + num(l.Amount))
  }
}
for (const [a, v] of [...who.entries()].sort((x, y) => y[1] - x[1])) {
  console.log('  ' + a + '  ' + v.toFixed(6) + ' WBNB  = $' + (v * 552.86).toFixed(2))
}
console.log('')

console.log('=== ВЫВОД ===')
console.log('')
console.log('  Объём был, но он разовый: ' + swaps.length + ' свопов за одно короткое окно.')
console.log('  За последние 24 часа feeGrowth не сдвинулся ни на единицу —')
console.log('  значит после того всплеска в пул не пришло НИ ОДНОЙ сделки.')
console.log('')
console.log('  $19.41/мес при 0.05% требуют объёма $1 294/день КАЖДЫЙ день.')
console.log('  Здесь было $' + (volWbnb * 552.86).toFixed(0) + ' за ' + (times.length ? ((new Date(times[times.length-1]) - new Date(times[0]))/60000).toFixed(0) : '?') + ' минут — и больше ничего.')
console.log('')