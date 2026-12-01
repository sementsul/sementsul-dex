#!/usr/bin/env node
/**
 * Кто на самом деле гонял объём через старый пул?
 *
 * Из CSV видно 21 своп и 8 разных контрагентов. Но контрагент в строке
 * token-transfer — это НЕ инициатор сделки: там стоит роутер или агрегатор,
 * через который прошёл обмен. Чтобы понять, приходили ли арбитражные боты
 * или объём гоняли мы сами, надо смотреть tx.from у каждой транзакции.
 *
 * Ответ на вопрос «придут ли боты снова» зависит ровно от этого:
 *   если from = наш кошелёк  -> объём свой, боты не приходили;
 *   если from = чужие адреса -> боты действительно нашли пул.
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const CSV = process.argv[2] ?? 'C:\\Users\\Геннадий\\Downloads\\export-tokentxns-1796016239057.csv'
const POOL = '0x37c7702b589c69d1e4f4ad32e19f372ed6780278'
const OUR_WALLETS = {
  '0x922598c9d529836b4b475ce74188d5eeffb83a88': 'наш bot',
  '0x1c1e586d5ca9d96a169d47ba98dab85d11b4da12': 'наш admin',
  '0xc6cf1a60a724c794bee2f5425d1e418e8c2deb3a': 'наш mirror',
  '0x22ea591615435a2af0f705962f85c55fe7b4eb5c': 'наш receiver',
}

const c = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 90000, retryCount: 3 }),
})

function parseLine(line) {
  const out = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (q && line[i + 1] === '"') { cur += '"'; i++ } else q = !q
    } else if (ch === ',' && !q) { out.push(cur); cur = '' }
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

// группируем по транзакции
const tx = new Map()
for (const r of rows) {
  const k = r['Transaction Hash']
  if (!tx.has(k)) tx.set(k, { hash: k, method: r.Method, when: r['DateTime (UTC)'], legs: [] })
  tx.get(k).legs.push(r)
}

const swaps = [...tx.values()].filter((t) => {
  const touches = t.legs.some((l) => l.From.toLowerCase() === POOL || l.To.toLowerCase() === POOL)
  return touches && !/^(Burn|Collect)$/i.test(t.method ?? '')
})

console.log('=== КТО ИНИЦИИРОВАЛ СВОПЫ В СТАРОМ ПУЛЕ ===')
console.log('')
console.log('  свопов в выгрузке:', swaps.length)
console.log('')

const senders = new Map()
let ourVol = 0
let foreignVol = 0

for (const t of swaps) {
  let info
  try {
    info = await c.request({
      method: 'eth_getTransactionByHash',
      params: [t.hash],
    })
  } catch (e) {
    console.log(`  ${t.hash.slice(0, 18)}…  ОШИБКА ЧТЕНИЯ: ${e.message.slice(0, 60)}`)
    continue
  }
  if (!info) { console.log(`  ${t.hash.slice(0, 12)}…  нет в сети`); continue }

  const from = info.from.toLowerCase()
  const to = (info.to ?? '').toLowerCase()
  const sel = (info.input ?? '0x').slice(0, 10)
  const who = OUR_WALLETS[from] ?? 'ЧУЖОЙ'

  // объём свопа в WBNB из ног
  let wbnb = 0
  for (const l of t.legs) {
    if (/WBNB/i.test(l.Token) && l.Amount) {
      wbnb += Number(l.Amount.replace(/[,]/g, '')) || 0
    }
  }
  if (OUR_WALLETS[from]) ourVol += wbnb
  else foreignVol += wbnb

  senders.set(who === 'ЧУЖОЙ' ? from : who, (senders.get(who === 'ЧУЖОЙ' ? from : who) ?? 0) + 1)

  console.log(`  ${t.hash.slice(0, 14)}…  ${t.when ?? ''}`)
  console.log(`     from  ${from}  ${who === 'ЧУЖОЙ' ? '' : '<-- ' + who}`)
  console.log(`     to    ${to}`)
  console.log(`     метод ${sel}  ${t.method?.slice(0, 24) ?? ''}`)
  console.log(`     объём ${wbnb.toFixed(6)} WBNB`)
  console.log('')
}

console.log('=== ИТОГ ПО ИНИЦИАТОРАМ ===')
console.log('')
for (const [k, n] of [...senders.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(n).padStart(3)} свопов  ${k}`)
}
console.log('')
console.log(`  объём с наших кошельков : ${ourVol.toFixed(6)} WBNB = $${(ourVol * 552.86).toFixed(2)}`)
console.log(`  объём с чужих кошельков : ${foreignVol.toFixed(6)} WBNB = $${(foreignVol * 552.86).toFixed(2)}`)
console.log('')
const total = ourVol + foreignVol
if (total > 0) {
  console.log(`  доля чужих: ${((foreignVol / total) * 100).toFixed(1)}%`)
  console.log('')
  if (foreignVol / total > 0.5) {
    console.log('  ВЫВОД: объём пришёл СНАРУЖИ. Боты действительно нашли пул.')
  } else {
    console.log('  ВЫВОД: объём ГНАЛИ МЫ САМИ. Боты пул не находили.')
    console.log('  Значит рассчитывать на их приход в новый пул не на что.')
  }
}