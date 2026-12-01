#!/usr/bin/env node
/**
 * VERIFY THE NEW LIST OF CLAIMS.
 *
 * Claimed on $700 of capital:
 *   WBNB/USDT 0.05%, +-3-4%  -> 120-220% APR = $2.30-4.20/day
 *   BTCB/USDT or ETH/USDT 0.05%, +-2-3% -> 100-160% APR = $1.90-3.10/day
 *   CAKE/WBNB or CAKE/USDT 0.25%, +-5%  -> 130-250% APR = $2.50-4.80/day
 *
 * Method (same as the run that finally worked):
 *   1. find the pool via factory.getPool at the stated fee tier
 *   2. measure fees/day from feeGrowthGlobal over 60 minutes  -> dollars
 *   3. compute my share of ACTIVE liquidity at each width      -> dollars
 *   4. multiply by MEASURED time-in-range from 730 days        -> dollars
 *   5. subtract gas and locked IL from re-centring             -> net dollars
 *
 * Step 4 is the one I omitted last time and it was the whole error.
 */
import { createPublicClient, http, formatUnits, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 1 }) })
const SQRT = Math.sqrt
const CAP = 700
const GAS_RECENTER = 0.0072 * 3

const V3F = '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865'
const T = {
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  USDT: '0x55d398326f99059fF775485246999027B3197955',
  BTCB: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c',
  ETH: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8',
  CAKE: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82',
}

const FEE = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const POOL = parseAbi([
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
  'function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)',
])
const ERC = parseAbi(['function decimals() view returns (uint8)', 'function symbol() view returns (string)', 'function balanceOf(address) view returns (uint256)'])

const PX = {}
for (const s of ['BNBUSDT', 'ETHUSDT', 'BTCUSDT', 'CAKEUSDT']) {
  const r = await (await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${s}`)).json()
  PX[s.replace('USDT', '')] = Number(r.price)
}
console.log(`prices: BNB $${PX.BNB.toFixed(2)}  ETH $${PX.ETH.toFixed(2)}  BTC $${PX.BTC.toFixed(2)}  CAKE $${PX.CAKE.toFixed(4)}`)
console.log('')
const usdOf = (sym) =>
  sym.includes('WBNB') ? PX.BNB : sym.includes('CAKE') ? PX.CAKE : sym.includes('ETH') ? PX.ETH : sym.includes('BTC') ? PX.BTC : 1

// candidates: [label, tokenA, tokenB, fee]
const CANDIDATES = [
  ['WBNB/USDT 0.05%', T.WBNB, T.USDT, 500],
  ['WBNB/USDT 0.01%', T.WBNB, T.USDT, 100],
  ['BTCB/USDT 0.05%', T.BTCB, T.USDT, 500],
  ['BTCB/USDT 0.01%', T.BTCB, T.USDT, 100],
  ['ETH/USDT 0.05%', T.ETH, T.USDT, 500],
  ['ETH/USDT 0.01%', T.ETH, T.USDT, 100],
  ['CAKE/WBNB 0.25%', T.CAKE, T.WBNB, 2500],
  ['CAKE/WBNB 0.05%', T.CAKE, T.WBNB, 500],
  ['CAKE/USDT 0.25%', T.CAKE, T.USDT, 2500],
  ['CAKE/USDT 0.05%', T.CAKE, T.USDT, 500],
]

async function snap(addr) {
  const [g0, g1, liq, t0, t1, fee, slot0] = await Promise.all([
    c.readContract({ address: addr, abi: POOL, functionName: 'feeGrowthGlobal0X128' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'feeGrowthGlobal1X128' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'liquidity' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'token0' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'token1' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'fee' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'slot0' }),
  ])
  const [d0, d1, s0, s1] = await Promise.all([
    c.readContract({ address: t0, abi: ERC, functionName: 'decimals' }),
    c.readContract({ address: t1, abi: ERC, functionName: 'decimals' }),
    c.readContract({ address: t0, abi: ERC, functionName: 'symbol' }),
    c.readContract({ address: t1, abi: ERC, functionName: 'symbol' }),
  ])
  const [b0, b1] = await Promise.all([
    c.readContract({ address: t0, abi: ERC, functionName: 'balanceOf', args: [addr] }),
    c.readContract({ address: t1, abi: ERC, functionName: 'balanceOf', args: [addr] }),
  ])
  const sqrtP = Number(slot0[0]) / 2 ** 96
  return {
    g0, g1, liq, t0, t1, fee, d0, d1, s0, s1, b0, b1, sqrtP,
    rawPrice: sqrtP * sqrtP * 10 ** (d0 - d1),
    tvl: Number(formatUnits(b0, d0)) * usdOf(s0) + Number(formatUnits(b1, d1)) * usdOf(s1),
  }
}

const found = []
for (const [label, a, b, fee] of CANDIDATES) {
  let addr
  try {
    addr = await c.readContract({ address: V3F, abi: FEE, functionName: 'getPool', args: [a, b, fee] })
  } catch { continue }
  if (!addr || addr === '0x0000000000000000000000000000000000000000') continue
  const s = await snap(addr)
  if (s.liq === 0n) continue
  found.push({ label, addr, fee, s })
  console.log(`${label.padEnd(20)} ${addr}`)
  console.log(`   TVL $${s.tvl.toLocaleString('en-US', { maximumFractionDigits: 0 })}   L=${Number(s.liq).toExponential(3)}   ${s.s0}/${s.s1}`)
}
console.log('')

const WINDOW = 60
const start = found.map((f) => ({ g0: f.s.g0, g1: f.s.g1 }))
const t0 = Date.now()
console.log(`sampling ${found.length} pools for ${WINDOW} minutes...`)
await new Promise((r) => setTimeout(r, WINDOW * 60 * 1000))
const elapsed = (Date.now() - t0) / 60000
console.log(`elapsed ${elapsed.toFixed(1)} min`)
console.log('')

const res = []
for (let i = 0; i < found.length; i++) {
  const f = found[i]
  const e = await snap(f.addr)
  const d0 = e.g0 - start[i].g0
  const d1 = e.g1 - start[i].g1
  const Lraw = Number(e.liq)
  const f0 = ((Number(d0) * Lraw) / 2 ** 128) / 10 ** e.d0
  const f1 = ((Number(d1) * Lraw) / 2 ** 128) / 10 ** e.d1
  const usd = f0 * usdOf(e.s0) + f1 * usdOf(e.s1)
  const perDay = (usd / elapsed) * 1440
  res.push({ ...f, e, perDay, feeRate: Number(e.fee) / 1e6 })
}

console.log('=== measured pool fee income ===')
console.log('')
console.log('  pool                 TVL        fees/day    volume/day')
console.log('  ' + '-'.repeat(66))
for (const r of res) {
  console.log(
    `  ${r.label.padEnd(19)}  $${(r.e.tvl / 1e6).toFixed(2).padStart(6)}M   $${r.perDay.toFixed(0).padStart(9)}   $${(r.perDay / r.feeRate).toFixed(0).padStart(10)}`,
  )
}
console.log('')

// ---- time in range from cache
import fs from 'node:fs'
const rawC = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const loadS = (s) =>
  rawC[s].map((k) => {
    const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c]
    return { t: Number(a[0]), c: Number(a[4]) }
  })
const M = new Map()
for (const s of ['BNBUSDT', 'ETHUSDT', 'BTCUSDT']) M.set(s, new Map(loadS(s).map((c) => [c.t, c.c])))
const common = [...M.get('ETHUSDT').keys()].filter((t) => M.get('BNBUSDT').has(t) && M.get('BTCUSDT').has(t)).sort((a, b) => a - b)
let cakeS = null
try {
  const r = await fetch('https://api.binance.com/api/v3/klines?symbol=CAKEUSDT&interval=1h&limit=1000')
  cakeS = (await r.json()).map((k) => ({ t: Number(k[0]), c: Number(k[4]) }))
} catch {}
const SERIES = {
  BNB: loadS('BNBUSDT').map((c) => c.c),
  BTC: loadS('BTCUSDT').map((c) => c.c),
  ETH: loadS('ETHUSDT').map((c) => c.c),
  CAKE: cakeS ? cakeS.map((c) => c.c) : null,
}
function sigma(px) {
  const r = []
  for (let i = 1; i < px.length; i++) r.push(Math.log(px[i] / px[i - 1]))
  const m = r.reduce((a, b) => a + b, 0) / r.length
  return SQRT(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length) * SQRT(24)
}
function tir(px, w, horizonHours) {
  let inside = 0
  let total = 0
  for (let i = 0; i + horizonHours < px.length; i += 24) {
    const p0 = px[i]
    const lo = p0 * (1 - w)
    const hi = p0 * (1 + w)
    for (let j = i; j < i + horizonHours; j += 3) {
      if (px[j] >= lo && px[j] <= hi) inside++
      total++
    }
  }
  return total ? inside / total : 0
}
function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
const seriesFor = (label) => (label.startsWith('WBNB') ? 'BNB' : label.startsWith('BTCB') ? 'BTC' : label.startsWith('ETH') ? 'ETH' : 'CAKE')

console.log('=== INCOME ON $700, with time-in-range ===')
console.log('')
for (const r of res) {
  const e = r.e
  const key = seriesFor(r.label)
  const px = SERIES[key]
  if (!px) {
    console.log(`${r.label}: no price series for TIR, skipped`)
    continue
  }
  const sig = sigma(px)
  const usdPerToken0 = usdOf(e.s0)
  console.log(`${r.label}   (pool $${r.perDay.toFixed(0)}/day, sigma ${(sig * 100).toFixed(2)}%/day)`)
  console.log('  band     share      TIR90    $/day     $/month    $/year')
  console.log('  ' + '-'.repeat(60))
  for (const w of [0.01, 0.02, 0.03, 0.04, 0.05]) {
    const capRaw = (CAP / usdPerToken0) * 10 ** e.d0
    const Lmine = capRaw / posValue(1, e.rawPrice, e.rawPrice * (1 - w), e.rawPrice * (1 + w))
    const share = Lmine / (Number(e.liq) + Lmine)
    const t = tir(px, w, 90 * 24)
    const perDay = r.perDay * share * t
    console.log(
      `  ±${(w * 100).toFixed(0).padStart(3)}%   ${(share * 100).toFixed(2).padStart(7)}%   ${(t * 100).toFixed(1).padStart(6)}%   ` +
        `$${perDay.toFixed(3).padStart(7)}   $${(perDay * 30).toFixed(2).padStart(8)}   $${(perDay * 365).toFixed(0).padStart(7)}`,
    )
  }
  console.log('')
}

console.log('=== NET after gas and locked IL (BTCB/USDT +-2-3%) ===')
console.log('')
const btc = res.find((r) => r.label.startsWith('BTCB') && r.label.includes('0.05'))
if (btc) {
  const e = btc.e
  const px = SERIES.BTC
  const sig = sigma(px)
  console.log('  band     gross/yr    gas/yr    IL/yr     NET/yr    NET/mo')
  console.log('  ' + '-'.repeat(62))
  for (const w of [0.02, 0.03]) {
    const capRaw = (CAP / usdOf(e.s0)) * 10 ** e.d0
    const Lmine = capRaw / posValue(1, e.rawPrice, e.rawPrice * (1 - w), e.rawPrice * (1 + w))
    const share = Lmine / (Number(e.liq) + Lmine)
    const t = tir(px, w, 90 * 24)
    const gross = btc.perDay * share * t * 365
    const daysInBand = (w * w) / (sig * sig)
    const exitsYr = Math.min(365 / Math.max(daysInBand, 0.0005), 365 * 50)
    const gasYr = exitsYr * GAS_RECENTER
    const ilEdge = 1 - posValue(1, 1 - w, 1 - w, 1 + w) / ((1 - 1 / SQRT(1 + w)) * (1 - w) + (1 - SQRT(1 - w)))
    const ilYr = exitsYr * ilEdge * CAP
    const net = gross - gasYr - ilYr
    console.log(
      `  ±${(w * 100).toFixed(0).padStart(3)}%   $${gross.toFixed(0).padStart(9)}   $${gasYr.toFixed(0).padStart(7)}   ` +
        `$${ilYr.toFixed(0).padStart(7)}   $${net.toFixed(0).padStart(8)}   $${(net / 12).toFixed(2).padStart(7)}`,
    )
  }
}
console.log('')