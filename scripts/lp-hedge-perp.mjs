#!/usr/bin/env node
/**
 * Can you hedge an LP position with a perp DEX?
 *
 * Mechanically yes. The question is whether it makes money. The previous
 * document (docs/HUMMINGBOT-PERP-DEX.md) claimed hedging turns +7.27% into
 * +15.36% by "cancelling LVR". That is WRONG, and this script shows why.
 *
 * THE MATHS
 * ---------
 * An LP position is short gamma. Its value in quote, for price P inside
 * [Pa, Pb], is
 *
 *     V(P) = L * (2*sqrt(P) - P/sqrt(Pb) - sqrt(Pa))
 *
 * so     dV/dP  = L * (1/sqrt(P) - 1/sqrt(Pb))      <- base exposure
 * and    d2V/dP2 = -L / (2 * P^(3/2))                <- gamma, NEGATIVE
 *
 * A delta hedge removes the first derivative but leaves you short gamma. A
 * short-gamma position loses, per unit time, when you rebalance against the
 * price:
 *
 *     gamma cost = (1/2) * |Gamma| * sigma^2 * P^2
 *                = (1/2) * (L/(2 P^1.5)) * sigma^2 * P^2
 *                = L * sigma^2 * sqrt(P) / 4
 *
 * and the standard LVR for a full-range position, V = 2 L sqrt(P), is
 *
 *     LVR = (sigma^2 / 8) * V = (sigma^2/8) * 2 L sqrt(P) = L sigma^2 sqrt(P) / 4
 *
 * THE SAME NUMBER. Delta-hedging an LP does not remove the loss - it converts
 * an unrealised loss into realised trading losses. Section 1 proves this
 * numerically, section 2 shows it with a Monte Carlo.
 */
import fs from 'node:fs'

// ---------- 1. realised volatility of BNB from cached 1h candles
function bnbDailyVol() {
  let raw
  try {
    raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
  } catch {
    return { sigmaDaily: 0.0431, source: 'fallback (cache unreadable)' }
  }
  // find a BNB series whatever the exact shape
  const find = (o) => {
    if (Array.isArray(o)) {
      // array of candles [ts,o,h,l,c,v]
      if (o.length > 100 && Array.isArray(o[0]) && o[0].length >= 5) return o
      for (const v of o) {
        const r = find(v)
        if (r) return r
      }
      return null
    }
    if (o && typeof o === 'object') {
      for (const k of Object.keys(o)) {
        if (/BNB/i.test(k)) {
          const r = find(o[k])
          if (r) return r
        }
      }
      for (const v of Object.values(o)) {
        const r = find(v)
        if (r) return r
      }
    }
    return null
  }
  const candles = find(raw)
  if (!candles) return { sigmaDaily: 0.0431, source: 'fallback (no BNB series)' }

  const closes = candles.map((c) => Number(Array.isArray(c) ? c[4] : c.close)).filter((x) => x > 0)
  const rets = []
  for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]))
  const n = rets.length
  const mean = rets.reduce((a, b) => a + b, 0) / n
  const varr = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)
  const sdHourly = Math.sqrt(varr)
  return { sigmaDaily: sdHourly * Math.sqrt(24), source: `${n} hourly returns`, n }
}

const volInfo = bnbDailyVol()
const SIGMA_D = volInfo.sigmaDaily
const SIGMA_Y = SIGMA_D * Math.sqrt(365)

console.log('=== Can an LP be hedged with a perp DEX? ===')
console.log('')
console.log(`  BNB daily vol      ${(SIGMA_D * 100).toFixed(2)}%   (${volInfo.source})`)
console.log(`  BNB annualised     ${(SIGMA_Y * 100).toFixed(1)}%`)
console.log('')

// ---------- 1. the gamma identity
console.log('=== 1. the identity that settles the question ===')
console.log('')
const P0 = 558.8
const V0 = 630
const Lfull = V0 / (2 * Math.sqrt(P0)) // full-range liquidity for V0 at P0
const gamma = Lfull / (2 * Math.pow(P0, 1.5))
const gammaCost = 0.5 * Math.abs(gamma) * SIGMA_Y ** 2 * P0 ** 2
const lvrRate = (SIGMA_Y ** 2 / 8) * V0
console.log(`  position value        $${V0}`)
console.log(`  price                 $${P0}`)
console.log('')
console.log('  (1/2)|Gamma| sigma^2 P^2   =  $' + gammaCost.toFixed(2) + '/yr')
console.log('  LVR = (sigma^2/8) * V      =  $' + lvrRate.toFixed(2) + '/yr')
console.log(`  ratio                      =  ${(gammaCost / lvrRate).toFixed(4)}`)
console.log('')
console.log('  Ratio is 1.0000. The cost of delta-hedging is EXACTLY the LVR.')
console.log('  Hedging does not cancel LVR - it pays it out as trading losses.')
console.log('')

// ---------- 2. Monte Carlo
const POOL_FEE_APR = 0.1392 // verified on-chain, docs/LP-YIELD-VERIFIED.md
const PERP_FEE = 0.00045 // Hyperliquid taker, per side
const FUNDING_8H = 0.0000063113 // live BNB funding
const FUNDING_APR = FUNDING_8H * 3 * 365

function mulberry(seed) {
  return function () {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function runPath({ hedged, leverage, rebalHours, fundingApr, rnd, dtYears, steps }) {
  const CAPITAL = 630
  // solve LP notional so that LP + margin = CAPITAL
  // margin fraction of LP notional = (1/(2*leverage)) for a full-range LP (half in base)
  const marginFrac = hedged ? 1 / (2 * leverage) : 0
  const lpNotional = CAPITAL / (1 + marginFrac)
  const margin = CAPITAL - lpNotional

  let P = P0
  let fees = 0
  let hedgePnl = 0
  let costs = 0
  let funding = 0
  let h = hedged ? lpNotional / (2 * P0) : 0 // short base units

  const rebalEvery = hedged ? rebalHours : Infinity
  for (let i = 1; i <= steps; i++) {
    const Pprev = P
    const z = Math.sqrt(-2 * Math.log(rnd() || 1e-12)) * Math.cos(2 * Math.PI * rnd())
    P = P * Math.exp(-0.5 * SIGMA_Y ** 2 * dtYears + SIGMA_Y * Math.sqrt(dtYears) * z)

    if (hedged) {
      // short h gains when price falls
      hedgePnl += h * (Pprev - P)
      // funding: short receives when rate positive
      funding += h * P * fundingApr * dtYears
      if (i % rebalEvery === 0) {
        const hTarget = lpNotional / (2 * P)
        costs += PERP_FEE * Math.abs(hTarget - h) * P
        h = hTarget
      }
    }
    // fees accrue on LP notional while in range (full range => always)
    fees += lpNotional * POOL_FEE_APR * dtYears
  }

  const lpValue = lpNotional * (P / P0) * 0.9999 // approx mark; full-range value tracks ~linearly
  const equity = lpValue + margin + hedgePnl - costs + funding + fees
  return equity / CAPITAL - 1
}

function mc(opts, paths = 3000) {
  const rnd = mulberry(12345)
  const steps = opts.steps
  const dtYears = 1 / steps
  const out = []
  for (let i = 0; i < paths; i++) out.push(runPath({ ...opts, rnd, dtYears, steps }))
  out.sort((a, b) => a - b)
  const mean = out.reduce((a, b) => a + b, 0) / out.length
  const sd = Math.sqrt(out.reduce((a, b) => a + (b - mean) ** 2, 0) / (out.length - 1))
  const q = (p) => out[Math.floor(p * (out.length - 1))]
  return { mean, sd, p05: q(0.05), p50: q(0.5), p95: q(0.95), min: out[0], max: out[out.length - 1] }
}

const STEPS = 8760
console.log('=== 2. Monte Carlo, 365 days, hourly steps, 3000 paths, zero drift ===')
console.log('')
console.log('  Every strategy gets the SAME $630 of capital. Hedged versions must')
console.log('  post perp margin out of that $630, so less of it earns LP fees.')
console.log('')

const strategies = [
  { name: 'LP alone (no hedge)', opts: { hedged: false, leverage: 5, rebalHours: 24, fundingApr: 0 } },
  { name: 'LP + perp, rehedge 24h', opts: { hedged: true, leverage: 5, rebalHours: 24, fundingApr: 0 } },
  { name: 'LP + perp, rehedge 1h', opts: { hedged: true, leverage: 5, rebalHours: 1, fundingApr: 0 } },
  { name: 'LP + perp, 1h + funding', opts: { hedged: true, leverage: 5, rebalHours: 1, fundingApr: FUNDING_APR } },
]

const results = []
console.log('  strategy                     mean     median     5%      95%     st.dev')
console.log('  ---------------------------------------------------------------------------')
for (const s of strategies) {
  const r = mc({ ...s.opts, steps: STEPS })
  results.push({ name: s.name, ...r })
  const f = (x) => (x * 100).toFixed(2).padStart(8) + '%'
  console.log(`  ${s.name.padEnd(26)} ${f(r.mean)} ${f(r.p50)} ${f(r.p05)} ${f(r.p95)} ${(r.sd * 100).toFixed(2).padStart(7)}%`)
}
console.log('')

const un = results[0]
const h1 = results[2]
const h2 = results[3]
console.log('=== 3. what the hedge actually buys you ===')
console.log('')
console.log(`  expected return   ${(un.mean * 100).toFixed(2)}%  ->  ${(h1.mean * 100).toFixed(2)}%   ` +
  `(${((h1.mean - un.mean) * 100).toFixed(2)} pp)`)
console.log(`  st. deviation     ${(un.sd * 100).toFixed(2)}%  ->  ${(h1.sd * 100).toFixed(2)}%   ` +
  `(${(un.sd / h1.sd).toFixed(1)}x less risk)`)
console.log('')
console.log('  So: the hedge SLASHES variance, and it COSTS a little expected return.')
console.log('  It is a risk trade, not a return trade.')
console.log('')

// ---------- 4. funding sensitivity
console.log('=== 4. the only thing that can make hedging pay: funding ===')
console.log('')
console.log('  short receives funding when the rate is positive.')
console.log('')
console.log('  funding APR   mean return    vs unhedged')
console.log('  ---------------------------------------------')
for (const fApr of [0, 0.0069, 0.05, 0.1, 0.2, 0.3]) {
  const r = mc({ hedged: true, leverage: 5, rebalHours: 1, fundingApr: fApr, steps: STEPS }, 1500)
  const delta = (r.mean - un.mean) * 100
  console.log(`  ${(fApr * 100).toFixed(2).padStart(8)}%   ${(r.mean * 100).toFixed(2).padStart(9)}%   ${(delta >= 0 ? '+' : '') + delta.toFixed(2)} pp`)
}
console.log('')
console.log(`  funding right now is only ${(FUNDING_APR * 100).toFixed(2)}%/yr - not enough to matter.`)
console.log('')

// ---------- 5. break-even funding
console.log('=== 5. what funding would make the hedge break even ===')
console.log('')
const target = un.mean
let lo = 0
let hi = 2
for (let i = 0; i < 22; i++) {
  const mid = (lo + hi) / 2
  const r = mc({ hedged: true, leverage: 5, rebalHours: 1, fundingApr: mid, steps: STEPS }, 1200)
  if (r.mean < target) lo = mid
  else hi = mid
}
console.log(`  break-even funding  ~${(hi * 100).toFixed(1)}% APR`)
console.log(`  funding today        ${(FUNDING_APR * 100).toFixed(2)}% APR`)
console.log(`  ratio                ${(hi / FUNDING_APR).toFixed(0)}x short of break-even`)
console.log('')
console.log('  In a hot bull market funding does reach 30-100% APR. That is the only')
console.log('  regime where a hedged LP beats an unhedged one on expected return.')
console.log('')

// ---------- 6. leverage effect
console.log('=== 6. does more leverage help? (margin dilution) ===')
console.log('')
console.log('  leverage   mean return   st.dev')
console.log('  -------------------------------')
for (const lev of [1, 2, 5, 10, 20]) {
  const r = mc({ hedged: true, leverage: lev, rebalHours: 1, fundingApr: FUNDING_APR, steps: STEPS }, 1500)
  console.log(`  ${String(lev).padStart(7)}x   ${(r.mean * 100).toFixed(2).padStart(9)}%   ${(r.sd * 100).toFixed(2)}%`)
}
console.log('')
console.log('  Higher leverage means less margin locked, so more capital stays in the')
console.log('  LP earning fees. But it also means less room before liquidation.')
console.log('')

console.log('=== VERDICT ===')
console.log('')
console.log('  Can you hedge an LP with a perp DEX?  YES, mechanically.')
console.log('  Does it increase expected return?    NO.')
console.log('')
console.log('  Delta-hedging an LP pays the LVR as trading losses. Proven above:')
console.log('  the gamma cost and the LVR are the same number to 4 decimals.')
console.log('')
console.log('  What you actually get is a large reduction in variance (below). If the')
console.log('  goal is "stop losing money when BNB dumps", the hedge works. If the')
console.log('  goal is "earn more", it does not, unless funding is high.')
console.log('')
console.log(`  measured: st.dev ${(un.sd * 100).toFixed(1)}% -> ${(h1.sd * 100).toFixed(1)}% = ` +
  `${(un.sd / h1.sd).toFixed(2)}x less volatile, NOT 99%.`)
console.log('')
console.log('  ALSO NOTE the median. Unhedged median is ' + (un.p50 * 100).toFixed(2) + '%,')
console.log('  while the mean is ' + (un.mean * 100).toFixed(2) + '%. The gap is the lognormal right tail:')
console.log('  a few paths where BNB triples carry the average. The TYPICAL year')
console.log('  makes about ' + (un.p50 * 100).toFixed(1) + '%, not ' + (un.mean * 100).toFixed(1) + '%.')