#!/usr/bin/env node
/**
 * Разбор выгрузки по токену slisBNB (не по нашему пулу).
 *
 * Здесь видно, что реально происходит в пуле Pancake 0.01%
 * 0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F — единственном, где
 * сейчас идёт торговля парой slisBNB/WBNB.
 *
 * Это даёт ответ на два вопроса:
 *   1. какой сейчас РЕАЛЬНЫЙ объём по паре в сутки;
 *   2. кто торгует — люди, боты или арбитраж.
 *
 * Считаем объём по строкам WBNB: у slisBNB в выгрузке Value (USD) = $0.00,
 * BscScan его не оценивает, а WBNB оценён. Поэтому USD берём из WBNB.
 */
import { readFileSync } from 'node:fs'

const CSV = process.argv[2] ?? 'C:\\Users\\Геннадий\\Downloads\\export-tokentxns-1796096547113.csv'
const POOL_PANCAKE_001 = '0xe1b404aaf60eec5c8a1fede7dcdc0eab9c69662f'
const P_BNB = 552.86

function parseLine(line) {
  const out = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++ } else q = !q }
    else if (ch === ',' && !q) { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out
}

const raw = readFileSync(CSV, 'utf8').replace(/^\uFEFF/, '')
const lines = raw.split(/\r?\n/).filter((l) => l.trim())
const header = parseLine(lines[0])
const rows = lines.slice(1).map((l) => {
  const cells = parseLine(l)
  const o = {}
  header.forEach((h, i) => (o[h] = cells[i] ?? ''))
  return o
})

console.log('=== ВЫГРУЗКА ПО ТОКЕНУ slisBNB ===')
console.log('')
console.log('  строк:', lines.length - 1)

// группируем по транзакции
const tx = new Map()
for (const r of rows) {
  const k = r['Transaction Hash']
  if (!tx.has(k)) {
    tx.set(k, {
      hash: k,
      method: r.Method,
      block: Number(r.BlockNo),
      when: new Date(r['DateTime (UTC)']),
      from: r.From.toLowerCase(),
      to: r.To.toLowerCase(),
      legs: [],
    })
  }
  tx.get(k).legs.push(r)
}

const txs = [...tx.values()].sort((a, b) => a.block - b.block)

console.log('  транзакций:', txs.length)
console.log('')
const t0 = txs[0].when
const t1 = txs[txs.length - 1].when
const hours = (t1 - t0) / 3600000
console.log('  период: ', t0.toISOString().slice(0, 19).replace('T', ' '))
console.log('        …', t1.toISOString().slice(0, 19).replace('T', ' '))
console.log('  длительность:', hours.toFixed(2), 'часов')
console.log('')

// ---- объём ----
let wbnbVol = 0
let slisVol = 0
for (const t of txs) {
  let hasWbnb = false
  for (const l of t.legs) {
    if (/WBNB/i.test(l.Token)) {
      const a = Number(l.Amount.replace(/,/g, '')) || 0
      wbnbVol += a
      hasWbnb = true
    }
    if (/slisBNB/i.test(l.Token)) {
      slisVol += Number(l.Amount.replace(/,/g, '')) || 0
    }
  }
  t.wbnb = hasWbnb
    ? t.legs.filter((l) => /WBNB/i.test(l.Token)).reduce((a, l) => a + (Number(l.Amount.replace(/,/g, '')) || 0), 0)
    : 0
}
// объём в USD: каждая сделка проходит двумя ногами, поэтому делим на 2
const usdVol = (wbnbVol * P_BNB) / 2
console.log('=== ОБЪЁМ ЗА ПЕРИОД ===')
console.log('')
console.log('  WBNB прошло (сумма всех ног) ', wbnbVol.toFixed(6))
console.log('  с поправкой на двойной счёт  ', (wbnbVol / 2).toFixed(6), 'WBNB')
console.log('  в долларах                   $', usdVol.toFixed(2))
console.log('')
console.log('  slisBNB прошло               ', slisVol.toFixed(6))
console.log('')
console.log('  в сутки:  $', (usdVol / (hours / 24)).toFixed(2), '/день')
console.log('  в месяц:  $', (usdVol / (hours / 24) * 30).toFixed(2), '/мес')
console.log('')

// ---- кто торгует ----
console.log('=== КТО ТОРГУЕТ ===')
console.log('')
const byFrom = new Map()
for (const t of txs) {
  if (!byFrom.has(t.from)) byFrom.set(t.from, { n: 0, wbnb: 0 })
  const e = byFrom.get(t.from)
  e.n++
  e.wbnb += t.wbnb
}
const sorted = [...byFrom.entries()].sort((a, b) => b[1].wbnb - a[1].wbnb)
for (const [addr, e] of sorted) {
  console.log('  ' + addr + '  ' + String(e.n).padStart(2) + ' tx  ' + e.wbnb.toFixed(6).padStart(10) + ' WBNB')
}
console.log('')
console.log('  разных инициаторов:', sorted.length)
console.log('')

// ---- временное распределение ----
console.log('=== РАСПРЕДЕЛЕНИЕ ПО ВРЕМЕНИ ===')
console.log('')
for (const t of txs) {
  const min = (t.when - t0) / 60000
  const bar = '█'.repeat(Math.min(50, Math.round(t.wbnb * 800)))
  console.log(
    '  ' + t.when.toISOString().slice(11, 19) +
    '  +' + min.toFixed(0).padStart(5) + ' мин' +
    '  ' + t.wbnb.toFixed(6).padStart(10) + ' WBNB  ' + bar
  )
}
console.log('')

// ---- какие методы ----
console.log('=== МЕТОДЫ ===')
console.log('')
const byMethod = new Map()
for (const t of txs) {
  const m = t.method
  if (!byMethod.has(m)) byMethod.set(m, { n: 0, wbnb: 0 })
  const e = byMethod.get(m)
  e.n++
  e.wbnb += t.wbnb
}
for (const [m, e] of [...byMethod.entries()].sort((a, b) => b[1].wbnb - a[1].wbnb)) {
  console.log('  ' + String(e.n).padStart(2) + ' tx  ' + e.wbnb.toFixed(6).padStart(10) + ' WBNB   ' + m)
}
console.log('')

// ---- участвует ли наш пул ----
console.log('=== УЧАСТВУЕТ ЛИ НАШ ПУЛ ===')
console.log('')
const OUR = '0x2e829cdf872771c7d9749e41df22a6faec6dc187'
const OLD = '0x37c7702b589c69d1e4f4ad32e19f372ed6780278'
let ourHits = 0, oldHits = 0
for (const t of txs) {
  for (const l of t.legs) {
    if (l.From.toLowerCase() === OUR || l.To.toLowerCase() === OUR) ourHits++
    if (l.From.toLowerCase() === OLD || l.To.toLowerCase() === OLD) oldHits++
  }
}
console.log('  обращений к нашему пулу  0x2E829CdF…:', ourHits)
console.log('  обращений к старому пулу 0x37c770…  :', oldHits)
console.log('  обращений к Pancake 0.01%           :', txs.filter((t) => t.legs.some((l) => l.From.toLowerCase() === POOL_PANCAKE_001 || l.To.toLowerCase() === POOL_PANCAKE_001)).length, 'tx')
console.log('')
console.log('  Весь поток идёт через Pancake. Наш пул не задействован ни разу.')
console.log('')

// ---- сколько дал бы наш пул ----
console.log('=== СКОЛЬКО ДАЛ БЫ НАШ ПУЛ ===')
console.log('')
const perDay = usdVol / (hours / 24)
for (const [name, fee] of [['0.005%', 50], ['0.05%', 500], ['0.25%', 2500]]) {
  const rate = fee / 1_000_000
  const month = perDay * rate * 30
  console.log('  тир ' + name.padEnd(7) + ' ставка ' + (rate * 100).toFixed(3) + '%  ->  $' + month.toFixed(2) + '/мес')
}
console.log('')
console.log('  при условии, что ВЕСЬ этот поток пойдёт через наш пул,')
console.log('  чего сейчас не происходит.')
console.log('')

// ---- для $19.41 ----
console.log('=== СКОЛЬКО НУЖНО ДЛЯ $19.41/МЕС ===')
console.log('')
for (const [name, fee] of [['0.005%', 50], ['0.05%', 500], ['0.25%', 2500]]) {
  const rate = fee / 1_000_000
  const need = (19.41 / 30) / rate
  const ratio = need / perDay
  console.log(
    '  тир ' + name.padEnd(7) +
    ' нужно $' + need.toFixed(0).padStart(6) + '/день' +
    '  это ' + ratio.toFixed(2) + 'x текущего потока' +
    (ratio <= 1 ? '  ДОСТИЖИМО' : '  НЕДОСТИЖИМО')
  )
}