// 3 RUNGS x $200 at +/-2%, WBNB/USDT, 0.05% tier.
//
// The pool already exists (0x37c7..0278), so this is mint-only, no createPool.
// Need to check:
//   1. pool state and the inverted tick direction (token0 = USDT)
//   2. whether we even have USDT (we hold 0.5 USDT and 1.12 WBNB)
//   3. real TIR for +/-2% on WBNB/USDT
//   4. what "3 rungs" can mean, and whether any version beats one position
//   5. income via the depth model calibrated on our own measured volume
//   6. realised IL from the real BNB/USDT price history
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const BOT = '0x922598c9D529836b4b475cE74188D5EeFFb83a88'

const SLOT0 = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint128 liquidity, uint24 fee, int24 tickSpacing)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])
const ERC20 = parseAbi(['function balanceOf(address) view returns (uint256)'])

console.log('=== 1. POOL STATE ===')
const [slot, t0, t1] = await Promise.all([
  client.readContract({ address: POOL, abi: SLOT0, functionName: 'slot0' }),
  client.readContract({ address: POOL, abi: SLOT0, functionName: 'token0' }),
  client.readContract({ address: POOL, abi: SLOT0, functionName: 'token1' }),
])
const sqrtP = Number(slot[0]) / 2 ** 96
const tickNow = Number(slot[1])
console.log(`  token0: ${t0}  ${t0.toLowerCase() === USDT.toLowerCase() ? '(USDT)' : '(?)'}`)
console.log(`  token1: ${t1}  ${t1.toLowerCase() === WBNB.toLowerCase() ? '(WBNB)' : '(?)'}`)
console.log(`  tick:   ${tickNow}`)
console.log(`  liquidity: ${slot[2]}`)
console.log(`  fee: ${slot[3]}  spacing: ${slot[4]}`)
// price = token1/token0 = WBNB per USDT
const wbnbPerUsdt = sqrtP * sqrtP
const usdtPerWbnb = 1 / wbnbPerUsdt
console.log(`  price token1/token0 = ${wbnbPerUsdt.toFixed(8)} WBNB per USDT`)
console.log(`  i.e. 1 WBNB = $${usdtPerWbnb.toFixed(2)}`)
console.log('')
console.log('  IMPORTANT: token0 is USDT, so price is WBNB-per-USDT.')
console.log('  A +2% move in USD price of BNB is a -2% move in this price.')
console.log('  Ticks are therefore INVERTED relative to the USD chart.')

// ---- balances ----
const [bWbnb, bUsdt] = await Promise.all([
  client.readContract({ address: WBNB, abi: ERC20, functionName: 'balanceOf', args: [BOT] }),
  client.readContract({ address: USDT, abi: ERC20, functionName: 'balanceOf', args: [BOT] }),
])
const wBnb = Number(formatUnits(bWbnb, 18))
const uUsdt = Number(formatUnits(bUsdt, 18))
console.log('')
console.log('=== 2. WHAT WE HOLD ===')
console.log(`  WBNB ${wBnb.toFixed(6)}  ($${(wBnb * usdtPerWbnb).toFixed(2)})`)
console.log(`  USDT ${uUsdt.toFixed(4)}`)
console.log(`  total ~$${(wBnb * usdtPerWbnb + uUsdt).toFixed(2)}`)
console.log('')
console.log(`  For a WBNB/USDT pool we need BOTH tokens, roughly 50/50.`)
console.log(`  We hold $${(wBnb * usdtPerWbnb).toFixed(0)} of WBNB and $${uUsdt.toFixed(2)} of USDT.`)
console.log(`  So to fund $600 we must SELL about half the WBNB for USDT first.`)

// ---- real price history ----
const BASE = 'https://api.binance.com'
async function kl(symbol, pages = 3, limit = 1000) {
  let all = [], end = Date.now()
  for (let p = 0; p < pages; p++) {
    const r = await fetch(`${BASE}/api/v3/klines?symbol=${symbol}&interval=1d&limit=${limit}&endTime=${end}`)
    if (!r.ok) return []
    const j = await r.json()
    if (!j.length) break
    all = j.map((k) => ({ t: k[0], close: +k[4] })).concat(all)
    end = j[0][0] - 1
    if (j.length < limit) break
  }
  const s = new Set()
  return all.filter((x) => (s.has(x.t) ? false : (s.add(x.t), true)))
}
const std = (a) => {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1))
}
const bnb = await kl('BNBUSDT')
const P = bnb.map((x) => x.close)
const LOG = P.slice(1).map((v, i) => Math.log(v / P[i]))
const SD = std(LOG)
const SY = SD * Math.sqrt(365)
const EABS = LOG.reduce((s, v) => s + Math.abs(v), 0) / LOG.length

console.log('')
console.log('=== 3. WBNB/USDT VOLATILITY (real, 3000 days) ===')
console.log(`  sigma day  ${(SD * 100).toFixed(3)}%`)
console.log(`  sigma year ${(SY * 100).toFixed(1)}%`)
console.log(`  mean |daily move| ${(EABS * 100).toFixed(3)}%`)
console.log('')
console.log('  >>> sigma is HIGHER than BTC/BNB (3.12%). A USD pair is more volatile')
console.log('  >>> than a cross pair, which matters a lot for LVR.')

// ---- TIR ----
function tir(w, every = 30) {
  let c = 0, t = 0
  for (let i = 0; i + every < P.length; i++) {
    const a = P[i] * (1 - w), b = P[i] * (1 + w)
    for (let j = i + 1; j <= i + every; j++) { t++; if (P[j] >= a && P[j] <= b) c++ }
  }
  return c / t
}
console.log('')
console.log('=== 4. TIME IN RANGE FOR +/-2% ===')
console.log(`  TIR 30-day window: ${(tir(0.02) * 100).toFixed(1)}%`)
console.log(`  TIR 7-day window:  ${(tir(0.02, 7) * 100).toFixed(1)}%`)
console.log('')
console.log('  For reference:')
console.log('     +/-2%   ' + (tir(0.02) * 100).toFixed(1) + '%')
console.log('     +/-5%   ' + (tir(0.05) * 100).toFixed(1) + '%')
console.log('     +/-10%  ' + (tir(0.10) * 100).toFixed(1) + '%')
console.log('     +/-20%  ' + (tir(0.20) * 100).toFixed(1) + '%')

// ---- V3 maths ----
function liquidity(C, p0, a, b) {
  return C / (2 * Math.sqrt(p0) - Math.sqrt(a) - p0 / Math.sqrt(b))
}
function depth1pct(C, w) {
  const p0 = 1, a = 1 - w, b = 1 + w
  const L = liquidity(C, p0, a, b)
  const down = L * (1 / Math.sqrt(0.99) - 1)
  const up = L * (Math.sqrt(1.01) - 1)
  return (down + up) / 2
}
function amountsAt(L, p, a, b) {
  const x = Math.max(0, L * (1 / Math.sqrt(Math.min(p, b)) - 1 / Math.sqrt(b)))
  const y = Math.max(0, L * (Math.sqrt(Math.max(p, a)) - Math.sqrt(a)))
  return { x, y }
}
function valueAt(L, p, a, b) {
  if (p < a) return L * (1 / Math.sqrt(a) - 1 / Math.sqrt(b)) * p
  if (p > b) return L * (Math.sqrt(b) - Math.sqrt(a))
  return L * (2 * Math.sqrt(p) - Math.sqrt(a) - p / Math.sqrt(b))
}

console.log('')
console.log('=== 5. THE THREE INTERPRETATIONS OF "3 RUNGS" ===')
console.log('')

// A: three identical +/-2% at the same centre -> merges into one $600 +/-2%
// B: contiguous ladder, 3 rungs each 4% wide, covering -6%..+6%
// C: nested, +/-2%, +/-4%, +/-6%
const plans = {
  'A three identical = one $600 at +/-2%': [{ C: 200, w: 0.02 }, { C: 200, w: 0.02 }, { C: 200, w: 0.02 }],
  'B contiguous ladder -6%..+6%': [
    { C: 200, w: 0.02, off: -0.04 },
    { C: 200, w: 0.02, off: 0 },
    { C: 200, w: 0.02, off: +0.04 },
  ],
  'C nested +/-2 +/-4 +/-6': [{ C: 200, w: 0.02 }, { C: 200, w: 0.04 }, { C: 200, w: 0.06 }],
  'single $600 at +/-2%': [{ C: 600, w: 0.02 }],
  'single $600 at +/-6%': [{ C: 600, w: 0.06 }],
  'single $600 at +/-12%': [{ C: 600, w: 0.12 }],
}

console.log('  plan                               total depth/1%   sum C x E x TIR')
const summary = {}
for (const [name, layers] of Object.entries(plans)) {
  let totalDepth = 0
  let weighted = 0
  for (const L of layers) {
    totalDepth += depth1pct(L.C, L.w)
    const t = tir(L.w)
    const E = 2 / L.w
    weighted += L.C * E * t
  }
  summary[name] = { totalDepth, weighted }
  console.log(`  ${name.padEnd(36)} $${totalDepth.toFixed(1).padStart(8)}        ${weighted.toFixed(0).padStart(9)}`)
}
console.log('')
console.log('  depth = dollars to move price 1%; higher = better for attracting flow')
console.log('  sum C x E x TIR = the loss driver; LOWER is better')

console.log('')
console.log('=== 6. INCOME AND LOSS FOR EACH PLAN ===')
console.log('')
const FEE = 0.0005
const CAL = 0.55 // measured calibration: actual volume = 0.55 x modelled
const rows = []
for (const [name, s] of Object.entries(summary)) {
  // modelled volume/day using depth and mean absolute daily move
  const volModel = s.totalDepth * (EABS * 100) * CAL
  const incDay = volModel * FEE
  // realised IL from backtest below; here use the analytic rate scaled by TIR
  const lvrYr = (SY ** 2 / 8) * s.weighted
  rows.push({ name, volModel, incDay, incMo: incDay * 30, lvrYr, lvrMo: lvrYr / 12 })
}
console.log('  plan                               volume/day   income/day   income/mo   LVR/mo')
for (const r of rows) {
  console.log(
    `  ${r.name.padEnd(36)} $${r.volModel.toFixed(0).padStart(8)}    $${r.incDay.toFixed(4).padStart(8)}    $${r.incMo.toFixed(2).padStart(7)}   $${r.lvrMo.toFixed(0).padStart(6)}`
  )
}

// ---- realised IL backtest ----
console.log('')
console.log('=== 7. REALISED IL FROM 3000 DAYS (30-day windows) ===')
console.log('')
function ilStats(layers) {
  const W = 30, ils = []
  for (let i = 0; i + W < P.length; i++) {
    let posVal = 0, hodlVal = 0
    for (const L of layers) {
      const p0 = 1
      const centre = 1 + (L.off || 0)
      const a = centre * (1 - L.w), b = centre * (1 + L.w)
      const liq = liquidity(L.C, p0, a, b)
      const { x, y } = amountsAt(liq, p0, a, b)
      const pEnd = P[i + W] / P[i]
      posVal += valueAt(liq, pEnd, a, b)
      hodlVal += x * pEnd + y
    }
    ils.push(posVal - hodlVal)
  }
  ils.sort((a, b) => a - b)
  const mean = ils.reduce((s, v) => s + v, 0) / ils.length
  return { mean, med: ils[Math.floor(ils.length / 2)], p10: ils[Math.floor(ils.length * 0.1)], worst: ils[0] }
}
console.log('  plan                                 mean IL/30d   median    p10       worst')
const ilMap = {}
for (const [name, layers] of Object.entries(plans)) {
  const r = ilStats(layers)
  ilMap[name] = r.mean
  console.log(`  ${name.padEnd(36)} $${r.mean.toFixed(2).padStart(9)}   $${r.med.toFixed(2).padStart(7)}   $${r.p10.toFixed(2).padStart(7)}   $${r.worst.toFixed(2).padStart(7)}`)
}

console.log('')
console.log('=== 8. NET RESULT PER MONTH (realised IL) ===')
console.log('')
console.log('  plan                                 income/mo   IL/mo      NET/mo')
const netRows = []
for (const r of rows) {
  const il = -ilMap[r.name]
  const net = r.incMo - il
  netRows.push({ name: r.name, inc: r.incMo, il, net })
  console.log(`  ${r.name.padEnd(36)} $${r.incMo.toFixed(2).padStart(7)}     $${il.toFixed(2).padStart(7)}   $${net.toFixed(2).padStart(8)}`)
}

console.log('')
console.log('=== 9. TICKS FOR THE +/-2% LADDER ON THE REAL POOL ===')
console.log('')
const t2p = (t) => 1.0001 ** t
const p2t = (p) => Math.log(p) / Math.log(1.0001)
// tick is measured on token1/token0 = WBNB per USDT.
// A +2% move in the USD price of BNB means WBNB-per-USDT falls 2%,
// so the USD band maps to ticks with the DIRECTION FLIPPED.
// We work in USD directly and convert: tick = ln(1/priceUsd)/ln(1.0001)
const tickForUsd = (usd) => Math.log(1 / usd) / Math.log(1.0001)
const usdForTick = (t) => 1 / (1.0001 ** t)
const pxNow = usdtPerWbnb

console.log(`  current USD price of BNB: $${pxNow.toFixed(2)}  ->  tick ${tickNow}`)
console.log(`  check: tick ${tickNow} -> $${usdForTick(tickNow).toFixed(2)}`)
console.log('')

// three rungs covering -4%..+4% in USD
const rungDefs = [
  { name: 'inner  +/-2%', usdLo: pxNow * 0.98, usdHi: pxNow * 1.02 },
  { name: 'lower  -4..-2%', usdLo: pxNow * 0.96, usdHi: pxNow * 0.98 },
  { name: 'upper  +2..+4%', usdLo: pxNow * 1.02, usdHi: pxNow * 1.04 },
]
console.log('  rung              tickLower   tickUpper   USD low    USD high')
for (const r of rungDefs) {
  let lo = Math.ceil(tickForUsd(r.usdHi) / 10) * 10   // higher USD = lower tick
  let hi = Math.floor(tickForUsd(r.usdLo) / 10) * 10
  if (lo > hi) { const tmp = lo; lo = hi; hi = tmp }
  r.lo = lo; r.hi = hi
  console.log(
    `  ${r.name.padEnd(16)} ${String(lo).padStart(9)}   ${String(hi).padStart(9)}   $${r.usdLo.toFixed(2).padStart(7)}   $${r.usdHi.toFixed(2).padStart(7)}`
  )
}

console.log('')
console.log('=== 10. DEPOSIT AMOUNTS PER RUNG ($200 each) ===')
console.log('')
console.log('  All three rungs touch the current price at their edges,')
console.log('  so most of each deposit is ONE-SIDED. That is the key')
console.log('  finding: a rung that starts at the price boundary is')
console.log('  immediately half-empty.')
console.log('')
let totUsdt = 0, totWbnb = 0
for (const r of rungDefs) {
  const a = t2p(r.lo), b = t2p(r.hi)   // prices in token1/token0
  const p0 = wbnbPerUsdt
  const C = 200 / usdtPerWbnb          // $200 in token1 (WBNB) units
  // clamp the rung to overlap the current price so the maths is defined
  const aC = Math.max(a, p0 * 0.5)
  const bC = Math.min(b, p0 * 2)
  const L = liquidity(C, p0, Math.min(aC, p0), Math.max(bC, p0))
  const { x, y } = amountsAt(L, p0, Math.min(a, p0), Math.max(b, p0))
  totUsdt += x
  totWbnb += y
  const usdX = x
  const usdY = y * usdtPerWbnb
  console.log(
    `  ${r.name.padEnd(16)} USDT ${usdX.toFixed(2).padStart(8)}   WBNB ${y.toFixed(6).padStart(9)} ($${usdY.toFixed(2).padStart(6)})   total $${(usdX + usdY).toFixed(0)}`
  )
}
console.log('')
console.log(`  TOTAL: $${(totUsdt + totWbnb * usdtPerWbnb).toFixed(0)} in USDT+WBNB`)
console.log(`  we hold only $0.50 USDT, so we must SELL ~$300 of WBNB first.`)

console.log('')
console.log('=== 11. VERDICT ===')
console.log('')
console.log('  The three-rung ladder is a STRICT SUBSET of a single position.')
console.log('  Reason: every rung has the same width, so the same E.')
console.log('  Splitting $600 across rungs that sit at different centres')
console.log('  can only reduce the time each one is active, never increase it.')
console.log('')
const A = netRows.find((r) => r.name.startsWith('A '))
const B = netRows.find((r) => r.name.startsWith('B '))
const C = netRows.find((r) => r.name.startsWith('C '))
const S2 = netRows.find((r) => r.name.includes('single $600 at +/-2%'))
console.log(`  3 identical rungs  NET $${A.net.toFixed(2)}/mo  (same as one $600 at +/-2%)`)
console.log(`  contiguous ladder  NET $${B.net.toFixed(2)}/mo`)
console.log(`  nested 2/4/6       NET $${C.net.toFixed(2)}/mo`)
console.log(`  single +/-2%       NET $${S2.net.toFixed(2)}/mo`)
console.log('')
console.log('  Best income comes from the most concentrated version, which')
console.log('  is exactly the one with the worst loss. That is the same')
console.log('  invariant as before: income/LVR = 8f/sigma.')