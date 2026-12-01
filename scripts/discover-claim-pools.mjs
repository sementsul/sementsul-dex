#!/usr/bin/env node
/**
 * DISCOVERY: which of the claimed pools actually EXIST on BSC?
 *
 * The claim names tokens I have never seen on BSC: FBTC, WBTC, wstETH, rETH.
 * Before measuring anything I should find out whether they are even here,
 * because last time ankrBNB and stkBNB pools simply did not exist.
 *
 * Method: pull PancakeSwap's official token list, look for the symbols, then
 * ask the V3 factory for a pool at each fee tier.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 1 }) })
const V3F = '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865'
const V2F = '0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73'
const FEE = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const GETPAIR = parseAbi(['function getPair(address,address) view returns (address)'])
const ERC = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)'])

const LISTS = [
  'https://tokens.pancakeswap.finance/pancakeswap-extended.json',
  'https://tokens.pancakeswap.finance/pancakeswap-top-100.json',
]

const tokens = new Map()
for (const url of LISTS) {
  try {
    const r = await fetch(url)
    const j = await r.json()
    for (const t of j.tokens || []) {
      if (t.chainId !== 56) continue
      const k = t.symbol.toUpperCase()
      if (!tokens.has(k)) tokens.set(k, [])
      tokens.get(k).push({ symbol: t.symbol, address: t.address, decimals: t.decimals, name: t.name })
    }
    console.log(`loaded ${url.split('/').pop()}: total symbols now ${tokens.size}`)
  } catch (e) {
    console.log(`failed ${url}: ${e.message}`)
  }
}
console.log('')

// symbols of interest from the claim
const WANT = [
  'WBNB', 'BNB',
  'SLISBNB', 'SLISBNB', 'ANKRBNB', 'STKBNB', 'BNBX',
  'WSTETH', 'RETH', 'STETH', 'EETH', 'WEETH',
  'FBTC', 'WBTC', 'BTCB', 'CBBTC', 'LBTC', 'TBTC', 'SOLVBTC',
  'ETH',
  'USDT', 'USDC',
]

console.log('=== TOKEN ADDRESSES FOUND IN THE PANCAKE LIST ===')
console.log('')
const found = {}
for (const w of WANT) {
  const hits = tokens.get(w.toUpperCase()) || []
  if (hits.length === 0) {
    console.log(`  ${w.padEnd(9)} NOT IN LIST`)
  } else {
    for (const h of hits.slice(0, 3)) {
      console.log(`  ${h.symbol.padEnd(9)} ${h.address}  ${h.name}`)
      if (!found[h.symbol.toUpperCase()]) found[h.symbol.toUpperCase()] = h.address
    }
  }
}
console.log('')

// fallback: tokens I already know exist on BSC even if not in the list
const KNOWN = {
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  USDT: '0x55d398326f99059fF775485246999027B3197955',
  USDC: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d',
  BTCB: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c',
  ETH: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8',
  slisBNB: '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B',
  ankrBNB: '0x52F24a5e03aee338Da5fd9Df68D2b6BABeab80DC',
  stkBNB: '0xc2E9d07F66A281B0dae4f48899f9639b2e0A32B0',
  BNBx: '0x1bdd3Cf7F79cfB8EdbB955f20ad99211551BA275',
}
const ADDR = { ...found, ...KNOWN }
console.log('=== RESOLVED TOKENS USED FOR POOL SEARCH ===')
for (const [k, v] of Object.entries(ADDR)) console.log(`  ${k.padEnd(9)} ${v}`)
console.log('')

// which of these addresses actually have code and a symbol?
console.log('=== ON-CHAIN CHECK (does the token really exist?) ===')
console.log('')
for (const [sym, addr] of Object.entries(ADDR)) {
  try {
    const [s, d, code] = await Promise.all([
      c.readContract({ address: addr, abi: ERC, functionName: 'symbol' }),
      c.readContract({ address: addr, abi: ERC, functionName: 'decimals' }),
      c.getCode({ address: addr }),
    ])
    console.log(`  ${sym.padEnd(9)} ${addr}  symbol=${s} dec=${d}  ${code && code !== '0x' ? 'HAS CODE' : 'NO CODE'}`)
  } catch (e) {
    console.log(`  ${sym.padEnd(9)} ${addr}  ERROR ${e.message.slice(0, 60)}`)
  }
}
console.log('')

// candidate pairs from the claim
const PAIRS = [
  ['WBNB/slisBNB', 'WBNB', 'slisBNB'],
  ['WBNB/ankrBNB', 'WBNB', 'ankrBNB'],
  ['WBNB/stkBNB', 'WBNB', 'stkBNB'],
  ['WBNB/BNBx', 'WBNB', 'BNBx'],
  ['ETH/wstETH', 'ETH', 'WSTETH'],
  ['ETH/rETH', 'ETH', 'RETH'],
  ['BTCB/FBTC', 'BTCB', 'FBTC'],
  ['BTCB/WBTC', 'BTCB', 'WBTC'],
  ['BTCB/ETH', 'BTCB', 'ETH'],
  ['ETH/WBNB', 'ETH', 'WBNB'],
]

console.log('=== POOL EXISTENCE BY FEE TIER ===')
console.log('')
console.log('  pair            0.01%        0.05%        0.25%        1%           V2 pair')
console.log('  ' + '-'.repeat(96))
const live = []
for (const [name, a, b] of PAIRS) {
  const A = ADDR[a]
  const B = ADDR[b]
  if (!A || !B) {
    console.log(`  ${name.padEnd(15)} SKIP (missing address)`)
    continue
  }
  const cells = []
  for (const fee of [100, 500, 2500, 10000]) {
    let s = '—'
    try {
      const p = await c.readContract({ address: V3F, abi: FEE, functionName: 'getPool', args: [A, B, fee] })
      if (p && p !== '0x0000000000000000000000000000000000000000') {
        s = p.slice(0, 8) + '..'
        live.push({ name, fee, addr: p, sym0: a, sym1: b })
      }
    } catch {}
    cells.push(s.padEnd(12))
  }
  let v2 = '—'
  try {
    const p = await c.readContract({ address: V2F, abi: GETPAIR, functionName: 'getPair', args: [A, B] })
    if (p && p !== '0x0000000000000000000000000000000000000000') v2 = p.slice(0, 8) + '..'
  } catch {}
  console.log(`  ${name.padEnd(15)} ${cells.join('')}  ${v2}`)
}
console.log('')
console.log(`  V3 pools found: ${live.length}`)
for (const l of live) console.log(`    ${l.name} fee=${l.fee / 10000}% -> ${l.addr}`)