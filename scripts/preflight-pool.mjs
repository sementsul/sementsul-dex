#!/usr/bin/env node
/**
 * ПРОВЕРКА ПЕРЕД СОЗДАНИЕМ ПУЛА BTW/USDT.
 *
 * Нужно ответить на три вопроса:
 *   1. Есть ли у нас BTW и USDT и на каком кошельке?
 *   2. Есть ли BNB на газ?
 *   3. Есть ли ПРИВАТНЫЙ КЛЮЧ от кошелька с деньгами?
 *
 * Без ответа «да» на все три создать пул физически невозможно.
 */
import { readFileSync, existsSync } from 'node:fs'

const RPC = 'https://bsc-rpc.publicnode.com'
const W_BNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
let BTW

const UNI_POOL = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'

const WALLETS = [
  { name: 'admin (DEPLOYER_KEY)', addr: '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12', key: 'DEPLOYER_KEY' },
  { name: 'bot', addr: '0x922598c9D529836b4b475cE74188D5EeFFb83a88', key: 'BOT_PRIVATE_KEY' },
  { name: 'mirror (MIRROR_KEY)', addr: '0xC6CF1A60a724c794BeE2F5425D1e418E8c2deb3A', key: 'MIRROR_KEY' },
  { name: 'receiver (RECEIVER_KEY)', addr: '0x22eA591615435a2aF0F705962f85C55FE7B4eB5C', key: 'RECEIVER_KEY' },
  { name: 'user EOA (E69a0bcE)', addr: '0xE69a0bcE418F198Fd869d7Ade2175A06fA215BFE', key: '?' },
]

async function rpc(to, data) {
  for (let a = 0; a < 4; a++) {
    try {
      const r = await fetch(RPC, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
      })
      const j = await r.json()
      if (j.error) throw new Error(j.error.message)
      return j.result
    } catch (e) {
      if (a === 3) throw e
      await new Promise((s) => setTimeout(s, 500))
    }
  }
}

async function bal(addr) {
  const r = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [addr, 'latest'] }),
  })
  const j = await r.json()
  return Number(BigInt(j.result)) / 1e18
}

async function erc20(token, holder) {
  try {
    const r = await rpc(token, '0x70a08231' + holder.slice(2).toLowerCase().padStart(64, '0'))
    return Number(BigInt(r)) / 1e18
  } catch { return 0 }
}

// узнаём адрес BTW из пула
const t0 = '0x' + (await rpc(UNI_POOL, '0x0dfe1681')).slice(26)
const t1 = '0x' + (await rpc(UNI_POOL, '0xd21220a7')).slice(26)
BTW = t0.toLowerCase() === USDT.toLowerCase() ? t1 : t0

console.log('=== ПРОВЕРКА ПЕРЕД СОЗДАНИЕМ ПУЛА BTW/USDT ===')
console.log('')
console.log('  BTW   ' + BTW)
console.log('  USDT  ' + USDT)
console.log('')

// ключи в .env
const envPath = '.env'
const envKeys = []
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=/)
    if (m) envKeys.push(m[1])
  }
}
console.log('  ключи в .env: ' + (envKeys.length ? envKeys.join(', ') : 'НЕТ ФАЙЛА'))
console.log('')

console.log('  кошелёк                    BNB        BTW         USDT       ключ')
console.log('  ' + '-'.repeat(88))
const rows = []
for (const w of WALLETS) {
  const bnb = await bal(w.addr)
  const btw = await erc20(BTW, w.addr)
  const usdt = await erc20(USDT, w.addr)
  const hasKey = envKeys.includes(w.key)
  rows.push({ ...w, bnb, btw, usdt, hasKey })
  console.log(
    '  ' + w.name.padEnd(24) +
    '   ' + bnb.toFixed(6).padStart(9) +
    '  ' + btw.toFixed(6).padStart(10) +
    '  ' + usdt.toFixed(4).padStart(10) +
    '   ' + (hasKey ? 'ДА' : 'нет')
  )
}
console.log('')

// ─── вердикт ─────────────────────────────────────────────────────────────
const usable = rows.filter((r) => r.hasKey && r.bnb > 0.0005)
const funded = usable.filter((r) => r.btw > 0 || r.usdt > 0)

console.log('=== ВЕРДИКТ ===')
console.log('')
console.log('  Кошельки с ключом и газом: ' + (usable.length ? usable.map((r) => r.name).join(', ') : 'НЕТ'))
console.log('  Из них с BTW или USDT:     ' + (funded.length ? funded.map((r) => r.name).join(', ') : 'НЕТ'))
console.log('')

const botRow = rows.find((r) => r.name === 'bot')
if (botRow) {
  console.log('  На бот-кошельке лежит:')
  console.log('    BTW   ' + botRow.btw.toFixed(6) + '  (~$' + (botRow.btw * 2.13).toFixed(2) + ')')
  console.log('    USDT  ' + botRow.usdt.toFixed(4))
  console.log('    BNB   ' + botRow.bnb.toFixed(6) + '  (~$' + (botRow.bnb * 552.86).toFixed(2) + ')')
  console.log('    ключ  ' + (botRow.hasKey ? 'есть' : 'ОТСУТСТВУЕТ В .env'))
  console.log('')
}

if (funded.length === 0) {
  console.log('  >>> СОЗДАТЬ ПУЛ НЕВОЗМОЖНО.')
  console.log('')
  console.log('  Ни на одном кошельке, к которому у меня есть ключ,')
  console.log('  нет ни BTW, ни USDT.')
  console.log('')
  console.log('  Пул требует внести ОБА токена в пропорции цены.')
  console.log('  Нужно не меньше ~$302 в одну сторону, то есть ~$605 всего.')
  console.log('')
  console.log('  Требуется одно из двух:')
  console.log('    a) вы переведёте BTW и USDT на admin-кошелёк')
  console.log('       0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12')
  console.log('    b) вы дадите ключ от бот-кошелька (BOT_PRIVATE_KEY),')
  console.log('       но на нём BTW тоже нет — только WBNB и 0.5 USDT')
} else {
  console.log('  Средства есть. Можно создавать.')
}
console.log('')

// ─── сколько нужно ───────────────────────────────────────────────────────
console.log('=== СКОЛЬКО НУЖНО НА ПУЛ ===')
console.log('')
const P = 2.13017
console.log('  цена 1 BTW = ' + P + ' USDT')
console.log('')
console.log('  капитал   нужно BTW    нужно USDT')
console.log('  ' + '-'.repeat(40))
for (const cap of [100, 200, 605, 1000]) {
  const usdt = cap / 2
  const btw = usdt / P
  console.log(
    '  $' + String(cap).padEnd(9) +
    btw.toFixed(4).padStart(12) +
    usdt.toFixed(2).padStart(13)
  )
}
console.log('')
console.log('  Минимум для полосы ±0.5% при тире 0.25%: примерно $605')
console.log('  (иначе глубина такая, что сделка на $20 уже двигает цену на 2%).')
console.log('')