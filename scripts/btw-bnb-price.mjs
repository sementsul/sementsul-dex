#!/usr/bin/env node
/**
 * 1. Настоящая цена BNB — сверка с моей оценкой $552.86.
 * 2. История свопов через наш пул (Etherscan v2, chainid в query).
 */
import { readFileSync } from 'node:fs'

const env = {}
for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/)
  if (m) env[m[1]] = m[2]
}
const RPC = 'https://bsc-rpc.publicnode.com'
const POOL = '0x5B9a6F8C3dEF6E30942d6F80511E5b95345dDCA6'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

async function ethCall(to, data) {
  const r = await fetch(RPC, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
  })
  const j = await r.json()
  return j.result
}

// цена BNB из пула Pancake WBNB/USDT 0.01% (большой, надёжный)
const PANCAKE_WBNB_USDT = '0xEaB5DE1bB0C8F2F1B7bD2e9E6F0a4d5c3b2a1f00'
console.log('=== ЦЕНА BNB ===')
// проще: возьмём резервы V2 пары WBNB/USDT Pancake
const V2_PAIR = '0x16b9a82891338f9ba80e2d6970fdda79d1eb0dae'
const res = await ethCall(V2_PAIR, '0x0902f1ac')
if (res && res.length > 130) {
  const r0 = BigInt('0x' + res.slice(2, 66))
  const r1 = BigInt('0x' + res.slice(66, 130))
  // token0 = WBNB, token1 = USDT (проверим)
  const t0 = await ethCall(V2_PAIR, '0x0dfe1681')
  const isWbnbT0 = ('0x' + t0.slice(26)).toLowerCase() === WBNB.toLowerCase()
  const wbnb = Number(isWbnbT0 ? r0 : r1) / 1e18
  const usdt = Number(isWbnbT0 ? r1 : r0) / 1e18
  console.log('  пара Pancake V2 WBNB/USDT')
  console.log('  WBNB ' + wbnb.toFixed(4) + '   USDT ' + usdt.toFixed(2))
  console.log('  1 BNB = $' + (usdt / wbnb).toFixed(2))
  console.log('')
  console.log('  я использовал $552.86 — расхождение ' + (((usdt / wbnb) / 552.86 - 1) * 100).toFixed(2) + '%')
}

// ─── свопы через наш пул ─────────────────────────────────────────────────
console.log('')
console.log('=== СВОПЫ ЧЕРЕЗ НАШ ПУЛ (Etherscan v2) ===')
const API = 'https://api.etherscan.io/v2/api'
async function tokentx(contractaddress) {
  const q = new URLSearchParams({
    chainid: '56', module: 'account', action: 'tokentx',
    contractaddress, address: POOL, page: '1', offset: '50', sort: 'desc',
    apikey: env.ETHERSCAN_API_KEY ?? '',
  })
  const r = await fetch(API + '?' + q, { method: 'GET' })
  const j = await r.json()
  return j
}
for (const [name, tok] of [['BTW', '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'], ['USDT', USDT]]) {
  const j = await tokentx(tok)
  if (j.status !== '1') { console.log('  ' + name + ': ' + j.message + ' ' + String(j.result).slice(0, 100)); continue }
  console.log('')
  console.log('  --- ' + name + ' (' + j.result.length + ' переводов) ---')
  for (const t of j.result.slice(0, 15)) {
    const isIn = t.to.toLowerCase() === POOL.toLowerCase()
    const who = (isIn ? t.from : t.to).slice(0, 10)
    console.log('    ' + (isIn ? 'В ПУЛ ' : 'ИЗ ПУЛ') + ' ' + (Number(t.value) / 1e18).toFixed(6).padStart(13) + '  ' + who + '  блок ' + t.blockNumber + '  ' + t.hash.slice(0, 10))
  }
}