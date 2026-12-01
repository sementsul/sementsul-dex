#!/usr/bin/env node
/**
 * Проверка: сколько строк на транзакцию и есть ли двойной счёт.
 *
 * В выгрузке по токену каждая транзакция даёт по строке на каждую ногу.
 * Для свопа через один пул это ДВЕ строки: одна по slisBNB, одна по WBNB.
 * Значит WBNB-строка ровно одна на своп, и суммировать её дважды не надо.
 *
 * В прошлой версии я разделил объём на 2 без проверки — это занижало
 * результат вдвое. Здесь проверяем фактически.
 */
import { readFileSync } from 'node:fs'

const CSV = process.argv[2] ?? 'C:\\Users\\Геннадий\\Downloads\\export-tokentxns-1796096547113.csv'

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
  const c = parseLine(l)
  const o = {}
  header.forEach((h, i) => (o[h] = c[i] ?? ''))
  return o
})

const tx = new Map()
for (const r of rows) {
  const k = r['Transaction Hash']
  if (!tx.has(k)) tx.set(k, { hash: k, method: r.Method, block: Number(r.BlockNo), rows: [] })
  tx.get(k).rows.push(r)
}

console.log('=== СТРУКТУРА: СКОЛЬКО СТРОК НА ТРАНЗАКЦИЮ ===')
console.log('')
const dist = new Map()
for (const t of tx.values()) {
  const n = t.rows.length
  dist.set(n, (dist.get(n) ?? 0) + 1)
}
for (const [n, count] of [...dist.entries()].sort()) {
  console.log(`  ${count} транзакций имеют по ${n} строк`)
}
console.log('')

console.log('=== ЧИСЛО WBNB-СТРОК НА ТРАНЗАКЦИЮ ===')
console.log('')
const wdist = new Map()
for (const t of tx.values()) {
  const n = t.rows.filter((r) => /WBNB/i.test(r.Token)).length
  wdist.set(n, (wdist.get(n) ?? 0) + 1)
}
for (const [n, count] of [...wdist.entries()].sort()) {
  console.log(`  ${count} транзакций имеют ${n} WBNB-строк`)
}
console.log('')
const maxW = Math.max(...wdist.keys())
if (maxW <= 1) {
  console.log('  ВЫВОД: WBNB-строка максимум одна на транзакцию.')
  console.log('  Значит двойного счёта НЕТ, делить объём на 2 не надо.')
  console.log('  Прошлый расчёт занижал объём ВДВОЕ.')
} else {
  console.log('  Есть транзакции с несколькими WBNB-строками — надо разбирать отдельно.')
}
console.log('')

console.log('=== ПОТРАНЗАКЦИОННО ===')
console.log('')
const sorted = [...tx.values()].sort((a, b) => a.block - b.block)
let total = 0
for (const t of sorted) {
  const w = t.rows.filter((r) => /WBNB/i.test(r.Token)).reduce((a, r) => a + (Number(r.Amount.replace(/,/g, '')) || 0), 0)
  const s = t.rows.filter((r) => /slisBNB/i.test(r.Token)).reduce((a, r) => a + (Number(r.Amount.replace(/,/g, '')) || 0), 0)
  total += w
  const when = t.rows[0]['DateTime (UTC)']
  console.log(
    '  ' + when.slice(11, 19) +
    '  строк ' + t.rows.length +
    '  WBNB ' + w.toFixed(6).padStart(10) +
    '  slis ' + s.toFixed(6).padStart(10) +
    '   ' + t.method.slice(0, 28)
  )
}
console.log('')
console.log('  ИТОГО WBNB:', total.toFixed(6))
console.log('  в долларах $', (total * 552.86).toFixed(2))