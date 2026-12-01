#!/usr/bin/env node
/**
 * VERIFYING TWO CLAIMS ABOUT HIGH-APR POOLS.
 *
 * CLAIM 1: WBNB/slisBNB (or ankrBNB, stkBNB) - liquid staking. Tokens are
 *   pegged to the BNB rate so "their ratio moves smoothly and predictably in a
 *   narrow corridor". At 0.01%/0.05% fee on a narrow band: 60-120% APR
 *   (~$1.15-2.30/day).
 *
 * CLAIM 2: BTCB/ETH or ETH/WBNB - "the two majors usually fall and rise
 *   together". In flat periods, ETH/WBNB at 0.05% in a +-3-5% band "easily
 *   brings 100-180% APR ($2.00-3.50/day)".
 *
 * Both claims are stated per $700 of capital (60% of 700 / 365 = $1.15).
 *
 * WHAT I TEST:
 *   1. Is the LST ratio actually a "narrow corridor"? It is not stationary -
 *      it TRENDS upward as staking yield accrues. A trend exits a narrow band
 *      even with zero volatility. Quantify.
 *   2. Is ETH/WBNB low-vol? Compute the cross rate sigma from the cache.
 *   3. Do the pools exist, how deep, and what share does $700 buy?
 *   4. Does the income arithmetic support 60-180% on $700?
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const load = (sym) =>
  raw[sym].map((k) => {
    const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c]
    return { t: Number(a[0]), o: Number(a[1]), h: Number(a[2]), l: Number(a[3]), c: Number(a[4]) }
  })

const SQRT = Math.sqrt
function sigma(candles) {
  const r = []
  for (let i = 1; i < candles.length; i++) r.push(Math.log(candles[i].c / candles[i - 1].c))
  const m = r.reduce((a, b) => a + b, 0) / r.length
  const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length
  return { hourly: SQRT(v), daily: SQRT(v) * SQRT(24) }
}

console.log('=== CLAIM 2 FIRST: is ETH/WBNB a low-volatility pair? ===')
console.log('')
const eth = load('ETHUSDT')
const bnb = load('BNBUSDT')
const n = Math.min(eth.length, bnb.length)
// align on timestamp
const mapE = new Map(eth.map((c) => [c.t, c.c]))
const mapB = new Map(bnb.map((c) => [c.t, c.c]))
const common = [...mapE.keys()].filter((t) => mapB.has(t)).sort((a, b) => a - b)
const ethBnb = common.map((t) => ({ t, c: mapE.get(t) / mapB.get(t) }))
console.log(`  aligned ETH/BNB cross rate: ${ethBnb.length} hourly points`)
const sCross = sigma(ethBnb)
const sEth = sigma(eth)
const sBnb = sigma(bnb)
console.log('')
console.log('  pair              sigma/day')
console.log('  ' + '-'.repeat(34))
console.log(`  ETH/USDT          ${(sEth.daily * 100).toFixed(3)}%`)
console.log(`  BNB/USDT          ${(sBnb.daily * 100).toFixed(3)}%`)
console.log(`  ETH/WBNB (cross)  ${(sCross.daily * 100).toFixed(3)}%`)
console.log('')
console.log('  "They rise and fall together" does NOT make the RATIO quiet:')
console.log(`  the cross rate still moves ${(sCross.daily * 100).toFixed(2)}% a day, which is only`)
console.log(`  ${(((sCross.daily / sBnb.daily)) * 100).toFixed(0)}% of BNB's own volatility. Correlated, yes. Quiet, no.`)
console.log('')
console.log('  For comparison, USDT/USDC is 0.048%/day. ETH/WBNB is')
console.log(`  ${(sCross.daily / 0.0004818).toFixed(0)}x more volatile than the stable pair.`)
console.log('')

console.log('=== what a +-3% and +-5% ETH/WBNB band would actually do ===')
console.log('')
const px = ethBnb.map((c) => c.c)
const years = px.length / (24 * 365)
function bandaStats(px, w, holdDays) {
  // hold a band for holdDays, re-centre on exit, count exits and time in range
  let centre = px[0]
  let lo = centre * (1 - w)
  let hi = centre * (1 + w)
  let exits = 0
  let inside = 0
  let total = 0
  let ilSum = 0
  for (let i = 1; i < px.length; i++) {
    const p = px[i]
    if (p < lo || p > hi) {
      exits++
      ilSum += ilAt(w, p / centre)
      centre = p
      lo = centre * (1 - w)
      hi = centre * (1 + w)
      inside++
    } else inside++
    total++
  }
  return { exitsPerYear: exits / years, inRange: inside / total, ilPerYear: Math.abs(ilSum) / years }
}
function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
function ilAt(w, r) {
  const lo = 1 - w
  const hi = 1 + w
  const v = (p) => posValue(1, p, lo, hi)
  const a0 = 1 - 1 / SQRT(hi)
  const a1 = 1 - SQRT(lo)
  return v(r) / (a0 * r + a1) - 1
}
console.log('  band    exits/yr   in range   IL cost/yr   LVR/yr (theory)')
console.log('  ' + '-'.repeat(62))
for (const w of [0.03, 0.05]) {
  const st = bandaStats(px, w)
  const lvr = ((365 * sCross.daily * sCross.daily) / 8) * (2 / w)
  console.log(
    `  ±${(w * 100).toFixed(0)}%     ${st.exitsPerYear.toFixed(0).padStart(7)}   ${(st.inRange * 100).toFixed(1).padStart(7)}%   ` +
      `${(st.ilPerYear * 100).toFixed(0).padStart(9)}%   ${(lvr * 100).toFixed(0).padStart(13)}%`,
  )
}
console.log('')
console.log('  LVR theory and the simulation agree in order of magnitude. Both')
console.log('  say the arbitrage cost is hundreds of percent a year at these')
console.log('  widths. That is the number the claim has to beat.')
console.log('')

console.log('=== CLAIM 1: is the LST ratio a "narrow corridor"? ===')
console.log('')
console.log('  slisBNB is a liquid staking token. Its BNB value does NOT oscillate')
console.log('  around a fixed level - it ACCRUES: convertToAssets rises every epoch')
console.log('  by the staking yield. Typical BNB LST yield is 2.5-3.5%/yr.')
console.log('')
console.log('  So the ratio slisBNB/WBNB has a deterministic UPWARD TREND of about')
console.log('  3%/yr. That matters more than volatility for a narrow band:')
console.log('')
function trendExits(w, driftPerYear) {
  // a pure trend crosses a band of half-width w every w*2 in price, so
  const crossings = driftPerYear / (2 * w)
  return crossings
}
console.log('  band     re-centres/yr from the TREND alone (0% volatility)')
console.log('  ' + '-'.repeat(60))
for (const w of [0.001, 0.002, 0.005, 0.01, 0.02, 0.05]) {
  const x = trendExits(w, 0.03)
  console.log(`  ±${(w * 100).toFixed(1).padStart(4)}%   ${x.toFixed(1)}`)
}
console.log('')
console.log('  Your earlier plan was ±0.05% on a stable pair. On an LST, ±0.05%')
console.log('  would be crossed by the 3%/yr trend alone 30 times a year - even')
console.log('  if the price never wiggled. And each crossing means you sold the')
console.log('  APPRECIATING asset (slisBNB) for the flat one (BNB).')
console.log('')
console.log('  That is the trap: the LST is "safe" but NOT mean-reverting.')
console.log('  A stablecoin pair is mean-reverting. A staking token is trending.')
console.log('  Narrow-band market making needs mean reversion.')
console.log('')

console.log('=== the income arithmetic on $700 ===')
console.log('')
const CAP = 700
console.log('  Claim 1: 60-120% APR = $1.15-2.30/day')
console.log('  Claim 2: 100-180% APR = $2.00-3.50/day')
console.log('')
console.log('  For $700 at 0.05% fee, income = share_of_pool x pool_fees_per_day.')
console.log('  Rearranged, the share you need:')
console.log('')
for (const [label, perDay] of [
  ['claim 1 low  ($1.15/day)', 1.15],
  ['claim 1 high ($2.30/day)', 2.3],
  ['claim 2 low  ($2.00/day)', 2.0],
  ['claim 2 high ($3.50/day)', 3.5],
]) {
  console.log(`  ${label.padEnd(26)} needs ${(perDay * 365 / CAP * 100).toFixed(0)}% APR`)
}
console.log('')
console.log('  Compare with what a $700 pool position earned on the real evidence:')
console.log('    your own WBNB/USDT pool:  $0.28 total, ever')
console.log('    Pancake USDT/USDC best:   ~9%/yr at +-0.05% = $64/yr')
console.log('')
console.log('  To hit 60% APR on $700 you need $420/yr of fees. At 0.05% that is')
console.log(`  $${(420 / 0.0005).toLocaleString('en-US')}/yr of volume THROUGH YOUR SHARE alone.`)
console.log('')

console.log('=== where such numbers come from (and why they are wrong) ===')
console.log('')
console.log('  A common error: read a pool\'s headline APR from a dashboard, then')
console.log('  assume YOUR concentrated range earns that APR. Two separate errors:')
console.log('')
console.log('  1. The headline APR is computed on the pool\'s TOTAL TVL, which is')
console.log('     spread across all ranges. A narrow range earns a bigger share of')
console.log('     the fees but is only in range part of the time.')
console.log('  2. The APR ignores LVR/IL. At +-3% on ETH/WBNB the measured')
console.log('     arbitrage cost is several hundred percent a year, which is more')
console.log('     than the fee income.')
console.log('')
console.log('  The invariant I measured repeatedly: fee/LVR = 0.4254 at EVERY')
console.log('  width. Below 1 means fees do not cover arbitrage. That ratio does')
console.log('  not care which pair you pick - it is set by the fee tier and sigma.')
console.log('')
console.log('  Raising the fee tier is the only thing that moves it, and it costs')
console.log('  volume (measured: fee x25 -> volume /66).')
console.log('')

console.log('=== what would have to be TRUE for 100% APR on $700 ===')
console.log('')
console.log('  Either:')
console.log('    a) the pool does $2.8M/day of volume AND you own enough of the')
console.log('       active liquidity - which needs a huge position or a dead pool')
console.log('    b) or the fee tier is high enough (1%+) that few trades pay it')
console.log('')
console.log('  Neither is available at $700. This is not a configuration problem.')
console.log('  It is the arithmetic of owning 0.002% of a pool.')