#!/usr/bin/env node
/**
 * Decode the BscScan token-transfer export the user supplied.
 *
 * WHY THIS FILE MATTERS
 * ---------------------
 * Every getLogs attempt I made returned zero for two separate reasons, and I
 * nearly reported "the pool never traded" because of them:
 *   1. I filtered on Pancake's 9-field Swap topic. Your pool emits the
 *      7-field one (0xc42079f9...), confirmed by decoding a real receipt.
 *   2. Even with the right topic, every public RPC I tried rejects getLogs
 *      over any range ("Request exceeds defined limit" / "Missing or invalid
 *      parameters"), and my `catch {}` swallowed that as "0 results".
 *
 * So the authoritative record is this export: token transfers the pool was
 * party to. A swap shows one token in and the other out. A mint shows BOTH
 * in. A burn shows BOTH out. Classify by direction, not by method name.
 */
import fs from 'node:fs'

const F = 'C:/Users/Геннадий/Downloads/export-tokentxns-1796016239057.csv'
let txt = fs.readFileSync(F, 'utf8')
if (txt.charCodeAt(0) === 0xfeff) txt = txt.slice(1)

function parseLine(line) {
  const out = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (q && line[i + 1] === '"') {
        cur += '"'
        i++
      } else q = !q
    } else if (ch === ',' && !q) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  out.push(cur)
  return out
}

// "0.0₅4781" style subscripts appear in the USD column
function toNum(s) {
  if (!s) return 0
  const t = String(s).trim()
  const m = t.match(/^(-?)0\.0([₀-₉]+)(\d*)$/)
  if (m) {
    const digits = m[2]
      .split('')
      .map((c) => '₀₁₂₃₄₅₆₇₈₉'.indexOf(c))
      .join('')
    const zeros = Number(digits)
    const rest = m[3] || '0'
    const v = Number('0.' + '0'.repeat(zeros) + rest)
    return m[1] === '-' ? -v : v
  }
  const v = Number(t.replace(/[$,]/g, ''))
  return Number.isFinite(v) ? v : 0
}

const lines = txt.split(/\r?\n/).filter((l) => l.trim())
const rows = lines.slice(1).map(parseLine)
const POOL = '0x37c7702b589c69d1e4f4ad32e19f372ed6780278'
const BOT = '0x922598c9d529836b4b475ce74188d5eeffb83a88'

// group transfers by tx
const txs = new Map()
for (const r of rows) {
  const hash = r[0]
  const method = r[2]
  const block = Number(r[3])
  const dt = r[4]
  const from = r[5].toLowerCase()
  const to = r[7].toLowerCase()
  const amount = toNum(r[9])
  const usd = toNum(r[10])
  const token = r[11]

  if (!txs.has(hash)) txs.set(hash, { hash, method, block, dt, legs: [] })
  txs.get(hash).legs.push({ from, to, amount, usd, token })
}

console.log('=== every transaction involving the pool, classified ===')
console.log('')
console.log(`  tx file contains ${txs.size} transactions, ${rows.length} token legs`)
console.log('')

const classified = []
for (const t of txs.values()) {
  let inUsd = 0
  let outUsd = 0
  let inTok = 0
  let outTok = 0
  const detail = []
  for (const l of t.legs) {
    const isBnb = /WBNB/i.test(l.token)
    if (l.to === POOL) {
      inUsd += l.usd
      inTok++
      detail.push(`IN  ${l.amount} ${isBnb ? 'WBNB' : 'USDT'} ($${l.usd.toFixed(2)})`)
    } else if (l.from === POOL) {
      outUsd += l.usd
      outTok++
      detail.push(`OUT ${l.amount} ${isBnb ? 'WBNB' : 'USDT'} ($${l.usd.toFixed(2)})`)
    } else {
      // pool not party: transfer between two other addresses (e.g. router hop)
    }
  }
  let kind
  if (inTok > 0 && outTok > 0) kind = 'SWAP'
  else if (inTok > 0) kind = 'MINT (add liquidity)'
  else if (outTok > 0) kind = 'BURN (remove liquidity)'
  else kind = 'PASS-THROUGH'
  classified.push({ ...t, inUsd, outUsd, kind, detail })
}

const swaps = classified.filter((t) => t.kind === 'SWAP')
const mints = classified.filter((t) => t.kind.startsWith('MINT'))
const burns = classified.filter((t) => t.kind.startsWith('BURN'))

console.log('  breakdown:')
console.log(`    SWAP                 ${swaps.length}`)
console.log(`    MINT (add liquidity) ${mints.length}`)
console.log(`    BURN (remove liq.)   ${burns.length}`)
console.log('')

// show the classified list, newest first
console.log('  block      datetime (UTC)        kind                  in $      out $')
console.log('  ' + '-'.repeat(84))
for (const t of classified.sort((a, b) => b.block - a.block)) {
  console.log(
    `  ${t.block}  ${t.dt}  ${t.kind.padEnd(20)}  ${t.inUsd.toFixed(2).padStart(8)}  ${t.outUsd.toFixed(2).padStart(8)}`,
  )
}
console.log('')

if (swaps.length) {
  console.log('=== the swaps ===')
  console.log('')
  let vol = 0
  for (const s of swaps.sort((a, b) => a.block - b.block)) {
    const notional = Math.max(s.inUsd, s.outUsd)
    vol += notional
    console.log(`  blk ${s.block}  ${s.dt}  $${notional.toFixed(2)}   ${s.method}`)
    for (const d of s.detail) console.log(`      ${d}`)
  }
  const blocks = swaps.map((s) => s.block)
  const spanMin = ((Math.max(...blocks) - Math.min(...blocks)) * 0.45) / 60
  console.log('')
  console.log(`  swaps:        ${swaps.length}`)
  console.log(`  volume:       $${vol.toFixed(2)}`)
  console.log(`  span:         ${spanMin.toFixed(1)} minutes`)
  console.log(`  avg swap:     $${(vol / swaps.length).toFixed(2)}`)
  console.log(`  volume/min:   $${(vol / Math.max(spanMin, 0.1)).toFixed(2)}`)
} else {
  console.log('=== THERE ARE NO SWAPS IN THIS EXPORT ===')
  console.log('')
  console.log('  Every pool interaction in the file is a liquidity add or remove.')
  console.log('  A mint moves BOTH tokens in; a swap moves one in and the other out.')
  console.log('  This distinction is the whole answer, so verify it below:')
  console.log('')
  for (const t of classified.slice(0, 6)) {
    console.log(`  blk ${t.block}  ${t.kind}`)
    for (const d of t.detail) console.log(`      ${d}`)
  }
}
console.log('')

// ---- what the pool's own state says today
console.log('=== current state of the pool (read fresh) ===')
import('viem').then(async ({ createPublicClient, http, formatUnits }) => {
  const { bsc } = await import('viem/chains')
  const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org') })
  const abi = [
    { name: 'liquidity', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint128' }] },
    { name: 'fee', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint24' }] },
  ]
  const erc = [
    { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  ]
  const [liq, fee] = await Promise.all([
    c.readContract({ address: POOL, abi, functionName: 'liquidity' }),
    c.readContract({ address: POOL, abi, functionName: 'fee' }),
  ])
  const [b, u] = await Promise.all([
    c.readContract({ address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', abi: erc, functionName: 'balanceOf', args: [POOL] }),
    c.readContract({ address: '0x55d398326f99059fF775485246999027B3197955', abi: erc, functionName: 'balanceOf', args: [POOL] }),
  ])
  console.log(`  liquidity  ${liq}`)
  console.log(`  fee        ${Number(fee) / 10000}%`)
  console.log(`  WBNB       ${formatUnits(b, 18)}`)
  console.log(`  USDT       ${formatUnits(u, 18)}`)
})