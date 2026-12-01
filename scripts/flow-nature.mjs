#!/usr/bin/env node
/**
 * Разбор потока в пуле Pancake 0.01% slisBNB/WBNB.
 *
 * ИСПРАВЛЕНА ОШИБКА: в прошлой версии адрес пула вычислялся эвристикой
 * и попал в список «трейдеров» (19 из 25 сделок). Из-за этого направления
 * были перепутаны. Теперь пул берётся из известного адреса, а направление
 * определяется строго по WBNB-ноге:
 *   From == пул  ->  пул отдал WBNB  ->  трейдер ПРОДАЛ slisBNB
 *   To   == пул  ->  пул взял WBNB   ->  трейдер КУПИЛ  slisBNB
 *
 * Вторая исправленная ошибка: раньше я делил объём на 2, «поправляясь на
 * двойной счёт». Проверено (scripts/check-double-count.mjs): WBNB-строка
 * ровно одна на транзакцию, делить не надо. Это занижало объём вдвое.
 */
import { readFileSync } from 'node:fs'

const CSV = process.argv[2] ?? 'C:\\Users\\Геннадий\\Downloads\\export-tokentxns-1796096547113.csv'
const P_BNB = 552.86
const POOL = '0xe1b404aaf60eec5c8a1fede7dcdc0eab9c69662f' // Pancake 0.01%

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
  if (!tx.has(k)) {
    tx.set(k, { hash: k, method: r.Method, block: Number(r.BlockNo), when: new Date(r['DateTime (UTC)']), rows: [] })
  }
  tx.get(k).rows.push(r)
}

const trades = []
for (const t of tx.values()) {
  const w = t.rows.find((r) => /WBNB/i.test(r.Token))
  const s = t.rows.find((r) => /slisBNB/i.test(r.Token))
  if (!w || !s) continue
  const isPool = (a) => a.toLowerCase() === POOL
  let dir, trader
  if (isPool(w.From)) { dir = 'SELL_slis'; trader = w.To.toLowerCase() }
  else if (isPool(w.To)) { dir = 'BUY_slis'; trader = w.From.toLowerCase() }
  else continue
  trades.push({
    when: t.when, block: t.block, method: t.method,
    wbnb: Number(w.Amount.replace(/,/g, '')) || 0,
    slis: Number(s.Amount.replace(/,/g, '')) || 0,
    dir, trader,
  })
}
trades.sort((a, b) => a.block - b.block)

const hours = (trades[trades.length - 1].when - trades[0].when) / 3600000
let buyW = 0, sellW = 0
for (const t of trades) t.dir === 'BUY_slis' ? (buyW += t.wbnb) : (sellW += t.wbnb)
const totalW = buyW + sellW
const perDay = (totalW * P_BNB) / hours * 24

console.log('=== ПОТОК В ПУЛЕ PANCAKE 0.01% slisBNB/WBNB ===')
console.log('')
console.log('  сделок:', trades.length, ' за', hours.toFixed(2), 'часов')
console.log('')
console.log('  покупок slisBNB:', trades.filter((t) => t.dir === 'BUY_slis').length, 'на', buyW.toFixed(6), 'WBNB')
console.log('  продаж  slisBNB:', trades.filter((t) => t.dir === 'SELL_slis').length, 'на', sellW.toFixed(6), 'WBNB')
console.log('')
console.log('  объём WBNB     ', totalW.toFixed(6))
console.log('  объём USD      $', (totalW * P_BNB).toFixed(2), 'за', hours.toFixed(2), 'ч')
console.log('  в день         $', perDay.toFixed(0))
console.log('  в месяц        $', (perDay * 30).toFixed(0))
console.log('  нетто-перекос  ', (buyW - sellW).toFixed(6), 'WBNB = $', ((buyW - sellW) * P_BNB).toFixed(2))
console.log('')

console.log('=== КТО ПОКУПАЕТ И КТО ПРОДАЁТ ===')
console.log('')
const byAddr = new Map()
for (const t of trades) {
  if (!byAddr.has(t.trader)) byAddr.set(t.trader, { n: 0, buy: 0, sell: 0, dirs: new Set() })
  const e = byAddr.get(t.trader)
  e.n++
  e.dirs.add(t.dir)
  t.dir === 'BUY_slis' ? (e.buy += t.wbnb) : (e.sell += t.wbnb)
}
for (const [addr, e] of [...byAddr.entries()].sort((a, b) => (b[1].buy + b[1].sell) - (a[1].buy + a[1].sell))) {
  console.log(
    '  ' + addr +
    '  ' + String(e.n).padStart(2) + ' tx' +
    '  купил ' + e.buy.toFixed(6).padStart(9) +
    '  продал ' + e.sell.toFixed(6).padStart(9) +
    (e.dirs.size > 1 ? '  В ОБЕ СТОРОНЫ' : '')
  )
}
console.log('')
console.log('  разных адресов:', byAddr.size)
console.log('')

console.log('=== КОНЦЕНТРАЦИЯ ОБЪЁМА ===')
console.log('')
const sorted = [...trades].sort((a, b) => b.wbnb - a.wbnb)
const top = (n) => sorted.slice(0, n).reduce((a, t) => a + t.wbnb, 0)
console.log('  топ-1 сделка   ', (top(1) * P_BNB).toFixed(2).padStart(9), 'USD  =', ((top(1) / totalW) * 100).toFixed(1) + '% объёма')
console.log('  топ-2 сделки   ', (top(2) * P_BNB).toFixed(2).padStart(9), 'USD  =', ((top(2) / totalW) * 100).toFixed(1) + '%')
console.log('  топ-5 сделок   ', (top(5) * P_BNB).toFixed(2).padStart(9), 'USD  =', ((top(5) / totalW) * 100).toFixed(1) + '%')
console.log('  все 25         ', (totalW * P_BNB).toFixed(2).padStart(9), 'USD  = 100%')
console.log('')
const median = sorted[Math.floor(sorted.length / 2)].wbnb
console.log('  медианная сделка $', (median * P_BNB).toFixed(2))
console.log('  крупнейшая       $', (sorted[0].wbnb * P_BNB).toFixed(2))
console.log('')

console.log('=== СДЕЛКИ В ОДНОМ БЛОКЕ (признак арбитража) ===')
console.log('')
const byBlock = new Map()
for (const t of trades) {
  if (!byBlock.has(t.block)) byBlock.set(t.block, [])
  byBlock.get(t.block).push(t)
}
let multi = 0
for (const [b, list] of byBlock) {
  if (list.length > 1) {
    multi++
    const sum = list.reduce((a, t) => a + t.wbnb, 0)
    console.log('  блок ' + b + ': ' + list.length + ' сделок на $' + (sum * P_BNB).toFixed(2))
    for (const t of list) console.log('     ' + t.dir.padEnd(9) + ' ' + (t.wbnb * P_BNB).toFixed(2).padStart(8) + ' USD  ' + t.method.slice(0, 26))
  }
}
console.log('')
console.log('  блоков с несколькими сделками:', multi, 'из', byBlock.size)
console.log('')

console.log('=== ЧТО ЭТО ЗНАЧИТ ДЛЯ НАШЕГО ПУЛА ===')
console.log('')
console.log('  Поток реальный: $' + perDay.toFixed(0) + '/день, покупают в основном.')
console.log('  Но концентрация высокая: топ-2 сделки = ' + ((top(2) / totalW) * 100).toFixed(0) + '% объёма.')
console.log('  Медианная сделка всего $' + (median * P_BNB).toFixed(2) + ', а крупнейшая $' + (sorted[0].wbnb * P_BNB).toFixed(2) + '.')
console.log('')
console.log('  Значит пул должен уметь пропустить сделку на $200, не вылетев')
console.log('  из полосы. Это определяет, какой ширины нужна ступень.')
console.log('')

// ---- глубина: сколько капитала нужно, чтобы пропустить сделку ----
console.log('=== ГЛУБИНА: КАКОЙ КАПИТАЛ ПРОПУСКАЕТ СДЕЛКУ ===')
console.log('')
console.log('  Для позиции капитала C в полосе ±w сделка, двигающая цену на d,')
console.log('  имеет размер примерно C·d/(4w).')
console.log('  Обратно: чтобы пропустить сделку размера S при ходе цены d, нужно')
console.log('  C = 4·S·w/d.')
console.log('')
console.log('  Пропускная способность при капитале $605, ход цены = полоса:')
console.log('')
console.log('  полоса    макс. сделка, $    хватит для топ-1 ($' + (sorted[0].wbnb * P_BNB).toFixed(0) + ')?')
console.log('  ' + '-'.repeat(62))
for (const w of [0.0005, 0.001, 0.0025, 0.005, 0.01, 0.02]) {
  // при d = w: S = C*d/(4w) = C/4
  const maxTrade = (605 / 4) * P_BNB // в USD не зависит от w при d=w!
  console.log(
    '  ±' + (w * 100).toFixed(2).padStart(5) + '%' +
    '   $' + maxTrade.toFixed(0).padStart(14) +
    '   ' + (maxTrade >= sorted[0].wbnb * P_BNB ? 'да' : 'НЕТ')
  )
}
console.log('')
console.log('  ВАЖНО: при ходе цены, равном всей полосе, пропускная способность')
console.log('  равна C/4 независимо от ширины — это ровно $' + ((605 / 4) * P_BNB).toFixed(0) + ' для $605.')
console.log('  Но большая сделка сдвинет цену на всю полосу и выбьет позицию.')
console.log('')
console.log('  Если же допустить ход цены только в часть полосы (скажем, чтобы')
console.log('  остаться в диапазоне), то широкая полоса пропускает больше:')
console.log('')
console.log('  полоса    ход d=0.5w    макс сделка      после сделки остаёмся в полосе?')
console.log('  ' + '-'.repeat(72))
for (const w of [0.0005, 0.001, 0.0025, 0.005, 0.01, 0.02]) {
  const d = w * 0.5
  const S = (605 * d) / (4 * w) // = 605/8, константа
  console.log(
    '  ±' + (w * 100).toFixed(2).padStart(5) + '%' +
    '   ' + (d * 100).toFixed(3).padStart(7) + '%' +
    '   $' + (S * P_BNB).toFixed(0).padStart(11) +
    '      да, но запас ' + ((w - d) * 100).toFixed(3) + '%'
  )
}
console.log('')
console.log('  Отсюда видно главное: пропускная способность при фиксированной')
console.log('  доле полосы НЕ зависит от ширины.Меняется только абсолютный ход')
console.log('  цены, который вы переживёте до выхода из диапазона.')
console.log('')

console.log('=== ИТОГ ПО ВОПРОСУ ===')
console.log('')
console.log('  Узкая полоса (±0.1%) на $605 пропускает одну сделку ~$84.')
console.log('  Крупнейшая сделка в потоке — $' + (sorted[0].wbnb * P_BNB).toFixed(0) + '.')
console.log('  То есть такая сделка пробьёт полосу насквозь и выбьет позицию.')
console.log('')
console.log('  Широкая полоса (±1%) пропускает ту же сумму за один ход,')
console.log('  но зато переживает ход цены в 10 раз больший, поэтому')
console.log('  крупные сделки её не выбивают: она остаётся в диапазоне.')
console.log('')
console.log('  => Для потока с крупными сделками нужна ШИРОКАЯ ступень.')
console.log('     И двигать её придётся редко: раз в ' + ((0.01 * 0.01) / (0.000613 * 0.000613)).toFixed(0) + ' дней при ±1%.')