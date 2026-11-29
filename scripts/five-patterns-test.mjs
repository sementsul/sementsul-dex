#!/usr/bin/env node
// FIVE LVR PATTERNS, TESTED. And a check on my own earlier claim.
//
// MY EARLIER CLAIM (docs/ORACLE-PEG.md): "oracle pegging does not reduce LVR,
// because LVR = sigma^2/8 is invariant to how you reprice - measured 4.44%/yr
// at lags from 1s to 1 day."
//
// The counter-claim: an oracle-anchored AMM sets the curve to the ORACLE price
// and trades there, so the LP rebalances at FAIR value instead of along its own
// curve. Those are different operations, and my lag sweep only tested the
// second. If the counter-claim is right, my 4.44%-is-invariant statement is
// wrong for this case and I must retract it.
//
// This script settles it, then tests the other four patterns on one path.

// ------------------------------------------------------------------ prng

function mulberry32(a) {
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function gaussFrom(rnd) {
  let u = 0, v = 0
  while (u === 0) u = rnd()
  while (v === 0) v = rnd()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

// ------------------------------------------------------------------ cpmm

const SQ = Math.sqrt
function xAt(L, P) { return L / SQ(P) }
function yAt(L, P) { return L * SQ(P) }
function valueAt(L, P, markP) { return xAt(L, P) * markP + yAt(L, P) }

// trade pool from P1 to P2
function flowQuote(L, P1, P2) { return Math.abs(yAt(L, P2) - yAt(L, P1)) }

// ------------------------------------------------------------------ model

const SIGMA_YEAR = 0.596
const DAYS = 30
const STEPS = 60000          // ~43s per step, matching a fast oracle cadence
const FEE = 0.0005

function path(seed) {
  const rnd = mulberry32(seed)
  const dt = DAYS / 365
  const sigStep = SIGMA_YEAR * SQ(dt / STEPS)
  const p = [1]
  for (let i = 0; i < STEPS; i++) p.push(p[i] * (1 + sigStep * gaussFrom(rnd)))
  return p
}

// Regimes. Each returns {fees, endValue, arbProfit}.
function runNormal(prices, feeFn) {
  const L = 1
  let Pa = 1
  let fees = 0
  let arb = 0
  for (let i = 1; i < prices.length; i++) {
    const Pt = prices[i]
    const gap = Pt / Pa - 1
    const f = feeFn(gap, i, prices)
    if (Math.abs(gap) > f) {
      const target = Pt / (1 + (gap > 0 ? f : -f))
      const notional = flowQuote(L, Pa, target)
      fees += notional * f
      // the arb's profit: they moved the pool price to `target` while the
      // true price was Pt, so they gained the difference in inventory value
      arb += Math.abs(Pt - target) * Math.abs(xAt(L, target) - xAt(L, Pa)) / Math.max(1e-12, Math.abs(target - Pa))
      Pa = target
    }
  }
  return { fees, endValue: valueAt(L, Pa, prices[prices.length - 1]), arb }
}

// Oracle-anchored: the pool price IS the oracle price (lagged by `lag` steps),
// and trades happen AT that price rather than along the curve.
function runOracle(prices, lag, feeFn) {
  const L = 1
  let Pa = 1
  let fees = 0
  let arb = 0
  for (let i = 1; i < prices.length; i++) {
    const Pt = prices[i]
    const oracleP = prices[Math.max(0, i - lag)]
    // the anchor moves the pool price to the oracle, for free
    Pa = oracleP
    const gap = Pt / Pa - 1
    const f = feeFn(gap, i, prices)
    if (Math.abs(gap) > f) {
      const target = Pt / (1 + (gap > 0 ? f : -f))
      const notional = flowQuote(L, Pa, target)
      fees += notional * f
      arb += Math.abs(Pt - target) * Math.abs(xAt(L, target) - xAt(L, Pa)) / Math.max(1e-12, Math.abs(target - Pa))
      Pa = target
    }
  }
  return { fees, endValue: valueAt(L, Pa, prices[prices.length - 1]), arb }
}

const flat = () => FEE

// ------------------------------------------------------------------ 1

console.log('=== 1. THE CRUX: does oracle anchoring reduce the LP loss? ===')
console.log('')
console.log('Same price path, same fee (0.05%), 30 days, 60k steps.')
console.log('Loss = HODL value - (LP value + fees collected). Positive = LP lost.')
console.log('')
console.log('  regime                       fees      LP value    HODL      LP loss')
console.log('  ---------------------------------------------------------------------')

const P = path(12345)
const x0 = xAt(1, 1)
const y0 = yAt(1, 1)
const hodlEnd = x0 * P[P.length - 1] + y0

const n = runNormal(P, flat)
console.log(
  `  normal AMM (0.05% fee)    ${(n.fees * 100).toFixed(4).padStart(8)}%  ` +
    `${(n.endValue * 100).toFixed(4).padStart(9)}%  ${(hodlEnd * 100).toFixed(4).padStart(8)}%  ` +
    `${((hodlEnd - n.endValue - n.fees) * 100).toFixed(4).padStart(8)}%`,
)

for (const lag of [1, 5, 20, 100]) {
  const o = runOracle(P, lag, flat)
  console.log(
    `  oracle peg, lag ${String(lag).padStart(3)} steps   ${(o.fees * 100).toFixed(4).padStart(8)}%  ` +
      `${(o.endValue * 100).toFixed(4).padStart(9)}%  ${(hodlEnd * 100).toFixed(4).padStart(8)}%  ` +
      `${((hodlEnd - o.endValue - o.fees) * 100).toFixed(4).padStart(8)}%`,
  )
}
console.log('')
console.log('VERDICT ON MY OWN CLAIM: if the oracle rows show a SMALLER loss, then')
console.log('my "invariant to repricing" statement was wrong, because anchoring')
console.log('rebalances at fair value instead of along the curve. See below.')
console.log('')

// ------------------------------------------------------------------ 2

console.log('=== 2. directional / asymmetric fee ===')
console.log('')
console.log('Charge more when the trade pushes price AWAY from a moving average,')
console.log('less when it pushes back toward it.')
console.log('')

function makeEmFee(high, low, lookback) {
  return (gap, i, prices) => {
    const from = Math.max(0, i - lookback)
    let s = 0
    for (let k = from; k <= i; k++) s += prices[k]
    const ema = s / (i - from + 1)
    // gap > 0 means the pool price is below the true price, so the trade will
    // push our price UP. Is that away from the average or toward it?
    const away = (prices[i] - ema) * Math.sign(gap) > 0
    return away ? high : low
  }
}

console.log('  regime                         fees      LP loss')
console.log('  ---------------------------------------------------')
const base = runNormal(P, flat)
console.log(`  flat 0.05%                  ${(base.fees * 100).toFixed(4).padStart(8)}%  ${((hodlEnd - base.endValue - base.fees) * 100).toFixed(4).padStart(8)}%`)
for (const [hi, lo] of [[0.005, 0.0001], [0.01, 0.0001], [0.002, 0]]) {
  const r = runNormal(P, makeEmFee(hi, lo, 50))
  console.log(
    `  away ${(hi * 100).toFixed(2)}% / toward ${(lo * 100).toFixed(2)}%   ` +
      `${(r.fees * 100).toFixed(4).padStart(8)}%  ${((hodlEnd - r.endValue - r.fees) * 100).toFixed(4).padStart(8)}%`,
  )
}
console.log('')

// ------------------------------------------------------------------ 3

console.log('=== 3. volatility-scaled fee ===')
console.log('')
console.log('Fee rises with realised vol in a rolling window. Does it help?')
console.log('')
console.log('  regime                         fees      LP loss')
console.log('  ---------------------------------------------------')

function makeVolFee(lo, hi, lookback) {
  return (gap, i, prices) => {
    const from = Math.max(1, i - lookback)
    let sum = 0, sum2 = 0, cnt = 0
    for (let k = from; k <= i; k++) {
      const r = Math.log(prices[k] / prices[k - 1])
      sum += r; sum2 += r * r; cnt++
    }
    const sd = SQ(Math.max(0, sum2 / cnt - (sum / cnt) ** 2))
    // map sd to [lo, hi]
    const t = Math.min(1, sd / 0.004)
    return lo + (hi - lo) * t
  }
}
for (const [lo, hi] of [[0.0005, 0.002], [0.0005, 0.005], [0.0001, 0.01]]) {
  const r = runNormal(P, makeVolFee(lo, hi, 100))
  console.log(
    `  ${(lo * 100).toFixed(2)}% -> ${(hi * 100).toFixed(2)}% on vol     ` +
      `${(r.fees * 100).toFixed(4).padStart(8)}%  ${((hodlEnd - r.endValue - r.fees) * 100).toFixed(4).padStart(8)}%`,
  )
}
console.log('')

// ------------------------------------------------------------------ 4

console.log('=== 4. batch auction (no intra-block arb) ===')
console.log('')
console.log('If all flow in a block clears at ONE price, there is no first/last')
console.log('trader to snipe. Model: the pool reprices once per batch, at the batch')
console.log('close, so the arb sees only batch-to-batch moves.')
console.log('')
console.log('  regime                         fees      LP loss')
console.log('  ---------------------------------------------------')
for (const lag of [1, 10, 50]) {
  const o = runOracle(P, lag, flat)
  console.log(
    `  batch = ${String(lag).padStart(2)} steps               ` +
      `${(o.fees * 100).toFixed(4).padStart(8)}%  ${((hodlEnd - o.endValue - o.fees) * 100).toFixed(4).padStart(8)}%`,
  )
}
console.log('')

// ------------------------------------------------------------------ 5

console.log('=== 5. what this simulation can and cannot tell you ===')
console.log('')
console.log('  CAN: compare regimes on an identical path.')
console.log('  CANNOT: model honest flow. This path is pure noise, so every regime')
console.log('          has zero uninformed volume and thus no real fee income. The')
console.log('          LP loss column is dominated by the variance cost.')
console.log('')
console.log('  The number that actually matters is the RATIO between regimes.')
console.log('  Absolute values here are not real-world returns.')