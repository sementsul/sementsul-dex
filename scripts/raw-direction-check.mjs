#!/usr/bin/env node
/**
 * Проверка направления на СЫРЫХ строках.
 *
 * В прошлой версии адрес пула определялся эвристикой и попал в «трейдеры».
 * Здесь печатаем ровно то, что в файле, без выводов — чтобы глазами
 * убедиться, кто кому что передал.
 */
import { readFileSync } from 'node:fs'

const CSV = process.argv[2] ?? 'C:\\Users\\Геннадий\\Downloads\\export-tokentxns-1796096547113.csv'
const POOL = '0xe1b404aaf60eec5c8a1fede7dcdc0eab9c69662f'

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
  if (!tx.has(k)) tx.set(k, [])
  tx.get(k).push(r)
}

console.log('=== СЫРЫЕ СТРОКИ ПО ТРАНЗАКЦИЯМ ===')
console.log('')
console.log('  Пул:', POOL)
console.log('')
let sells = 0, buys = 0
for (const [hash, list] of [...tx.entries()].slice(0, 25)) {
  const w = list.find((r) => /WBNB/i.test(r.Token))
  if (!w) continue
  const wFromP = w.From.toLowerCase() === POOL
  const wToP = w.To.toLowerCase() === POOL
  let dir
  if (wFromP) { dir = 'ПРОДАЛ slisBNB (взял WBNB из пула)'; sells++ }
  else if (wToP) { dir = 'КУПИЛ slisBNB (отдал WBNB в пул)'; buys++ }
  else dir = '??? WBNB мимо пула'
  console.log('  ' + hash.slice(0, 12) + '…  ' + list[0]['DateTime (UTC)'].slice(11, 19))
  for (const r of list) {
    const mark = (a) => (a.toLowerCase() === POOL ? ' [ПУЛ]' : '')
    console.log('     ' + r.From.slice(0, 10) + mark(r.From) + ' -> ' + r.To.slice(0, 10) + mark(r.To) +
      '  ' + (Number(r.Amount) || 0).toFixed(6).padStart(10) + '  ' + r.Token)
  }
  console.log('     => ' + dir)
  console.log('')
}
console.log('=== ИТОГ ===')
console.log('  ПРОДАЛ slisBNB:', sells)
console.log('  КУПИЛ  slisBNB:', buys)
console.log('')
console.log('  Если продаж больше — из пула вычерпывают slisBNB,')
console.log('  значит цена slisBNB падает относительно WBNB,')
console.log('  и позиция LP смещается к WBNB.')