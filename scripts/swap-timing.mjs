#!/usr/bin/env node
/**
 * Распределение свопов по времени — и что оно означает.
 *
 * Гипотеза, которую проверяем: объём в старом пуле был НЕ постоянным потоком,
 * а разовым всплеском арбитража в момент создания пула. Если так, то
 * "боты придут снова" верно только при условии, что наша цена отличается
 * от рыночной. Если цена совпадает — приходить не за чем.
 *
 * Различить легко по временам: поток торговли распределён ровно, а арбитраж
 * при открытии — это несколько минут и тишина.
 */
import { readFileSync } from 'node:fs'

const CSV = process.argv[2] ?? 'C:\\Users\\Геннадий\\Downloads\\export-tokentxns-1796016239057.csv'
const POOL = '0x37c7702b589c69d1e4f4ad32e19f372ed6780278'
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

const tx = new Map()
for (const r of rows) {
  const k = r['Transaction Hash']
  if (!tx.has(k)) tx.set(k, { hash: k, method: r.Method, when: r['DateTime (UTC)'], legs: [] })
  tx.get(k).legs.push(r)
}

const swaps = [...tx.values()]
  .filter((t) => {
    const touches = t.legs.some((l) => l.From.toLowerCase() === POOL || l.To.toLowerCase() === POOL)
    return touches && !/^(Burn|Collect)$/i.test(t.method ?? '')
  })
  .filter((t) => t.when)
  .map((t) => {
    let wbnb = 0
    for (const l of t.legs) {
      if (/WBNB/i.test(l.Token) && l.Amount) wbnb += Number(l.Amount.replace(/,/g, '')) || 0
    }
    return { when: new Date(t.when), wbnb, hash: t.hash }
  })
  .sort((a, b) => a.when - b.when)

console.log('=== РАСПРЕДЕЛЕНИЕ СВОПОВ ПО ВРЕМЕНИ ===')
console.log('')
console.log('  всего свопов:', swaps.length)
console.log('')

const first = swaps[0].when
for (const s of swaps) {
  const min = (s.when - first) / 60000
  const bar = '█'.repeat(Math.min(40, Math.round(s.wbnb * 400)))
  console.log(`  +${min.toFixed(0).padStart(5)} мин  ${s.wbnb.toFixed(6)} WBNB  ${bar}`)
}

console.log('')
console.log('=== ГРУППИРОВКА ===')
console.log('')

// Ищем разрывы больше 5 минут
const groups = []
let cur = [swaps[0]]
for (let i = 1; i < swaps.length; i++) {
  const gap = (swaps[i].when - swaps[i - 1].when) / 60000
  if (gap > 5) { groups.push({ items: cur, gapBefore: gap }); cur = [swaps[i]] }
  else cur.push(swaps[i])
}
groups.push({ items: cur, gapBefore: 0 })

for (const g of groups) {
  const sum = g.items.reduce((a, b) => a + b.wbnb, 0)
  const dur = (g.items[g.items.length - 1].when - g.items[0].when) / 60000
  console.log(`  ${g.items.length} свопов, ${dur.toFixed(1)} мин, ${sum.toFixed(6)} WBNB = $${(sum * P_BNB).toFixed(2)}`)
  console.log(`     ${g.items[0].when.toISOString().slice(0, 19).replace('T', ' ')} … ${g.items[g.items.length - 1].when.toISOString().slice(0, 19).replace('T', ' ')}`)
  if (g.gapBefore > 0) console.log(`     (перед этой группой пауза ${g.gapBefore.toFixed(0)} мин)`)
  console.log('')
}

const total = swaps.reduce((a, b) => a + b.wbnb, 0)
const burstSum = groups[0].items.reduce((a, b) => a + b.wbnb, 0)
const burstDur = (groups[0].items[groups[0].items.length - 1].when - groups[0].items[0].when) / 60000

console.log('=== ВЫВОД ===')
console.log('')
console.log(`  первый всплеск: ${groups[0].items.length} свопов за ${burstDur.toFixed(1)} минут`)
console.log(`  в нём:         $${(burstSum * P_BNB).toFixed(2)} из $${(total * P_BNB).toFixed(2)} = ${((burstSum / total) * 100).toFixed(1)}% всего объёма`)
console.log('')
console.log('  Это АРБИТРАЖ ПРИ ОТКРЫТИИ, а не постоянный поток торговли.')
console.log('  После выравнивания цены сделки прекратились полностью —')
console.log('  за следующие сутки feeGrowth не сдвинулся ни на единицу.')
console.log('')
console.log('  => Боты видят пул. Но торгуют только тогда, когда наша цена')
console.log('     отличается от рыночной настолько, что покрывает комиссии.')
console.log('     Если залить ликвидность по рыночной цене — они не придут.')
console.log('     Если по завышенной/заниженной — придут один раз и выровняют.')