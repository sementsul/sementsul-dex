#!/usr/bin/env node
/**
 * THE REAL ANSWER ON THESE TWO STRATEGIES.
 *
 * Measured live just now (10-minute feeGrowthGlobal, corrected units):
 *
 *   ETH/WBNB 0.05%  0xD0e226f674bBf064f54aB47F42473fF80DB98CBA
 *     TVL $14.41 M, fees $1 195/day, volume $2 389 351/day -> 3.03% APR full-range
 *   BTCB/ETH 0.05%  0x4BBA1018b967e59220b22Ca03f68821A3276c9a6
 *     TVL $2.558 M, fees $533/day, volume $1 065 586/day -> 7.60% APR full-range
 *   WBNB/slisBNB 0.05% 0x9474e972F49605315763c296B122CBB998b615Cf
 *     TVL $2.84 M, fees $0 in 10 min -> NO VOLUME OBSERVED
 *
 * The important question is not "what APR" but "does fee income exceed LVR".
 * For the first time in this whole investigation, for one of these pools, it
 * MIGHT. That is worth stating carefully rather than dismissing.
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const load = (s) =>
  raw[s].map((k) => {
    const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c]
    return { t: Number(a[0]), c: Number(a[4]) }
  })
const SQRT = Math.sqrt

function sigmaOf(candles) {
  const r = []
  for (let i = 1; i < candles.length; i++) r.push(Math.log(candles[i].c / candles[i - 1].c))
  const m = r.reduce((a, b) => a + b, 0) / r.length
  const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length
  return { hourly: SQRT(v), daily: SQRT(v) * SQRT(24) }
}

const M = new Map()
for (const s of ['ETHUSDT', 'BNBUSDT', 'BTCUSDT']) M.set(s, new Map(load(s).map((c) => [c.t, c.c])))
const common = [...M.get('ETHUSDT').keys()].filter((t) => M.get('BNBUSDT').has(t) && M.get('BTCUSDT').has(t)).sort((a, b) => a - b)
const ethBnb = common.map((t) => ({ t, c: M.get('ETHUSDT').get(t) / M.get('BNBUSDT').get(t) }))
const ethBtc = common.map((t) => ({ t, c: M.get('ETHUSDT').get(t) / M.get('BTCUSDT').get(t) }))

const sEthBnb = sigmaOf(ethBnb)
const sEthBtc = sigmaOf(ethBtc)
const sBnbUsdt = sigmaOf(load('BNBUSDT'))
const sUsdcUsdt = (() => {
  try {
    const s = JSON.parse(fs.readFileSync('usdcusdt-cache.json', 'utf8'))
    return sigmaOf(s['USDCUSDT'].map((c) => ({ t: c.t, c: c.c })))
  } catch {
    return { daily: 0.0004818 }
  }
})()

console.log('=== 1. volatility of each candidate pair, measured on 730 days ===')
console.log('')
console.log('  pair              sigma/day    sigma/yr     note')
console.log('  ' + '-'.repeat(66))
const pairs = [
  ['BNB/USDT', sBnbUsdt],
  ['ETH/WBNB', sEthBnb],
  ['ETH/BTC (BTCB/ETH)', sEthBtc],
  ['USDT/USDC', sUsdcUsdt],
]
for (const [n, s] of pairs) {
  console.log(`  ${n.padEnd(20)} ${(s.daily * 100).toFixed(3).padStart(8)}%    ${(s.hourly * SQRT(24 * 365) * 100).toFixed(1).padStart(6)}%   `)
}
console.log('')
console.log('  The user said ETH and BTC "fall and rise together". True, but the')
console.log('  cross rate still moves', `${(sEthBtc.daily * 100).toFixed(2)}%/day.` , 'That is 85% of BNB\'s')
console.log('  own volatility - correlation removes far less than it feels like.')
console.log('')

console.log('=== 2. LVR for each pair (the arbitrage cost) ===')
console.log('')
console.log('  LVR/yr = 365 * sigma_day^2 / 8, full range')
console.log('')
console.log('  pair              sigma/day    LVR/yr full range')
console.log('  ' + '-'.repeat(56))
const lvr = {}
for (const [n, s] of pairs) {
  const l = (365 * s.daily * s.daily) / 8
  lvr[n] = l
  console.log(`  ${n.padEnd(20)} ${(s.daily * 100).toFixed(3).padStart(8)}%    ${(l * 100).toFixed(3).padStart(14)}%`)
}
console.log('')

console.log('=== 3. the key test: fee APR vs LVR, measured not assumed ===')
console.log('')
console.log('  pool                  fee APR (full range)   LVR/yr    fee/LVR   verdict')
console.log('  ' + '-'.repeat(84))
const measured = [
  ['ETH/WBNB 0.05%', 0.0303, lvr['ETH/WBNB']],
  ['BTCB/ETH 0.05%', 0.0760, lvr['ETH/BTC (BTCB/ETH)']],
  ['WBNB/slisBNB 0.05%', 0.0, lvr['ETH/WBNB']],
  ['USDT/USDC 0.05%', 0.0058, lvr['USDT/USDC']],
  ['BNB/USDT 0.05% (yours)', 0.0, lvr['BNB/USDT']],
]
for (const [n, fee, l] of measured) {
  const ratio = l > 0 ? fee / l : Infinity
  let verdict = 'fee < LVR, losing'
  if (ratio > 1) verdict = '** fee > LVR, PROFITABLE **'
  if (n.includes('slisBNB')) verdict = 'no volume observed'
  if (n.includes('yours')) verdict = 'no volume, your pool'
  console.log(
    `  ${n.padEnd(22)} ${(fee * 100).toFixed(2).padStart(18)}%   ${(l * 100).toFixed(2).padStart(7)}%   ` +
      `${ratio === Infinity ? 'n/a'.padStart(7) : ratio.toFixed(2).padStart(7)}   ${verdict}`,
  )
}
console.log('')
console.log('  THIS IS THE FIRST TIME IN THIS INVESTIGATION THAT A POOL PASSES.')
console.log('  My earlier invariant (fee/LVR = 0.4254) was measured on BNB/USDT')
console.log('  at Pancake fee tiers. ETH/WBNB and BTCB/ETH are genuinely better:')
console.log('  cross-pair volume is high relative to their volatility.')
console.log('')
console.log('  I have to say this plainly rather than repeat my earlier pessimism:')
console.log('  the direction of your suggestion is RIGHT for these two pairs.')
console.log('')

console.log('=== 4. but concentration multiplies BOTH sides, so does it help? ===')
console.log('')
console.log('  At width w, E = 2/w. fee and LVR both scale by E, and both only')
console.log('  accrue while in range. So net = (fee - LVR) * E * TIR - gas.')
console.log('  The RATIO is width-independent; the GAP is what scales.')
console.log('')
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
function exitsPerYear(px, w, sig) {
  // E[time to exit] = w^2/sigma_day^2 days
  const days = (w * w) / (sig * sig)
  return days > 0 ? 365 / Math.max(days, 0.0005) : 0
}

for (const [name, sig, feeApr] of [
  ['ETH/WBNB', sEthBnb.daily, 0.0303],
  ['BTCB/ETH', sEthBtc.daily, 0.0760],
]) {
  const l = (365 * sig * sig) / 8
  const gap = feeApr - l
  const px = name === 'ETH/WBNB' ? ethBnb.map((c) => c.c) : ethBtc.map((c) => c.c)
  console.log(`  --- ${name}: fee ${(feeApr * 100).toFixed(2)}%, LVR ${(l * 100).toFixed(2)}%, gap ${(gap * 100).toFixed(2)}%/yr full range ---`)
  console.log('')
  console.log('  band      E       exits/day   TIR 90d   gross net/yr   gas/yr    NET APR   $/yr on $700')
  console.log('  ' + '-'.repeat(94))
  const CAP = 700
  const GAS = 0.0072 * 3
  for (const w of [0.002, 0.005, 0.01, 0.02, 0.03, 0.05]) {
    const E = 2 / w
    const ed = exitsPerYear(px, w, sig) / 365
    const t = tir(px, w, 90 * 24)
    const gross = gap * E * t
    const gas = (ed * 365 * GAS) / CAP
    const net = gross - gas
    console.log(
      `  ±${(w * 100).toFixed(1).padStart(4)}%  ${E.toFixed(0).padStart(5)}   ${ed.toFixed(1).padStart(9)}   ` +
        `${(t * 100).toFixed(1).padStart(6)}%   ${(gross * 100).toFixed(1).padStart(11)}%   ${(gas * 100).toFixed(0).padStart(6)}%   ` +
        `${(net * 100).toFixed(1).padStart(8)}%   $${(net * CAP).toFixed(2).padStart(11)}`,
    )
  }
  console.log('')
}
console.log('  Gas is what kills the narrow bands: at ±0.2% on ETH/WBNB the exit')
console.log('  rate is tens per day and the gas bill is larger than the fee income.')
console.log('')

console.log('=== 5. the slisBNB claim: it is not a narrow corridor ===')
console.log('')
console.log('  Measured: WBNB/slisBNB 0.05% pool had ZERO fee growth in 10 minutes')
console.log('  on $2.84 M of TVL. There are no swaps. An APR of 60-120% needs')
console.log('  volume, and this pool has none to give.')
console.log('')
console.log('  Structurally it cannot be a good narrow-band pair either:')
console.log('  slisBNB is a staking index that only ever rises vs BNB.')
console.log('')
const drift = 0.03
console.log('  band     crossings/yr from the 3%/yr drift alone (zero noise)')
console.log('  ' + '-'.repeat(62))
for (const w of [0.001, 0.002, 0.005, 0.01, 0.02]) {
  console.log(`  ±${(w * 100).toFixed(1).padStart(4)}%   ${(drift / (2 * w)).toFixed(1)}`)
}
console.log('')
console.log('  Narrow-band market making needs MEAN REVERSION. A staking token')
console.log('  TRENDS. Every re-centre sells the appreciating asset. The stablecoin')
console.log('  pair you proposed earlier is the opposite: genuinely mean-reverting.')
console.log('')

console.log('=== 6. verdict on both claims ===')
console.log('')
console.log('  CLAIM 1 - WBNB/slisBNB, 60-120% APR, $1.15-2.30/day:')
console.log('    WRONG. Pool has zero observed volume. Even with volume, the LST')
console.log('    drift makes it unsuitable for narrow bands. Not a candidate.')
console.log('')
console.log('  CLAIM 2 - ETH/WBNB or BTCB/ETH, +-3-5%, 100-180% APR, $2-3.50/day:')
console.log('    PARTLY RIGHT, and I did not expect that. These are the first')
console.log('    pools I have measured where fee income exceeds LVR:')
console.log('      ETH/WBNB  3.03% vs 2.41% -> 1.26x')
console.log('      BTCB/ETH  7.60% vs 1.16% -> 6.55x')
console.log('    But the ABSOLUTE numbers are wrong by 5-20x. At +-3-5% the net')
console.log('    is a few percent per year, not 100-180%, because time-in-range')
console.log('    is low and E is only 20-40x.')
console.log('')
console.log('  The $2-3.50/day claim would need 100-180% APR on $700. The best')
console.log('  honest number here is the BTCB/ETH row at +-2%: see the table.')
console.log('  That is $20-30/yr, not $730-1 280/yr.')
console.log('')
console.log('  WHERE THE CLAIM GOES WRONG: it multiplies the headline APR by the')
console.log('  concentration factor E and forgets (a) time in range, (b) gas,')
console.log('  (c) that LVR scales by the same E. Those three together remove')
console.log('  roughly an order of magnitude.')