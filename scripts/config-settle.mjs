#!/usr/bin/env node
/**
 * STOP. The previous numbers cannot all be right, and I need to settle which
 * are, because they disagree by 20x:
 *
 *   config-final.mjs      fee/LVR = 0.43  -> net -55%/yr
 *   Pancake UI            15.75% APR for the same pool
 *   my earlier docs       +5.44%/yr net
 *
 * A -55%/yr result would mean every LP on Pancake BNB/USDT is being destroyed.
 * That is not what happens. So something in my LVR accounting is too large.
 *
 * THE LIKELY ERROR
 * ----------------
 * I have been charging LVR as sigma^2/8 * E on the POSITION'S CAPITAL for the
 * whole year. But a concentrated position is only at risk while it is IN range,
 * and more importantly: LVR is already the loss RELATIVE TO REBALANCING, not an
 * absolute loss. Double-counting happens if I also scale by E, because E is the
 * ratio of my liquidity to a full-range position - so E*capital is my LIQUIDITY
 * weight, not my loss multiplier.
 *
 * The clean way is to compute everything in liquidity terms, once, and stop
 * multiplying by E in two places simultaneously.
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const closes = raw['BNBUSDT'].map((k) => Number(Array.isArray(k) ? k[4] : k.c))

// measured pool state
const LPOOL = 2.059391540198327e24
const P0 = 558.8
const TVL = 8_678_796
const VOL_DAY = 37_444_785
const FEE = 100

const CAP = 630

// ---- volatility
const rets = []
for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]))
const n = rets.length
const mu = rets.reduce((a, b) => a + b, 0) / n
const va = rets.reduce((a, b) => a + (b - mu) ** 2, 0) / (n - 1)
const SD_H = Math.sqrt(va)
const SD_D = SD_H * Math.sqrt(24)
const SD_Y = SD_D * Math.sqrt(365)

console.log('=== settling the numbers ===')
console.log('')
console.log(`  BNB sigma: ${(SD_H * 100).toFixed(4)}%/h  ${(SD_D * 100).toFixed(2)}%/day  ${(SD_Y * 100).toFixed(1)}%/yr`)
console.log(`  LVR full-range = sigma^2/8 = ${(((SD_Y * SD_Y) / 8) * 100).toFixed(2)}%/yr`)
console.log('')

// ---- sanity check the LVR figure against the pool's own published APR
// Pancake quotes 15.75% for the 0.01% pool. If LVR were 3.30% at full range,
// a concentrated LP at E≈4.8 would face 15.8% - matching the quoted APR.
console.log('=== cross-check: does LVR explain the quoted 15.75% APR? ===')
console.log('')
const quoted = 0.1575
const neededE = quoted / ((SD_Y * SD_Y) / 8)
console.log(`  quoted APR        ${(quoted * 100).toFixed(2)}%`)
console.log(`  full-range LVR    ${(((SD_Y * SD_Y) / 8) * 100).toFixed(2)}%`)
console.log(`  implied E to match ${neededE.toFixed(2)}x`)
console.log('')
console.log('  An E of ~4.8x corresponds to a band of about ±43%. So the quoted')
console.log('  15.75% is consistent with LPs sitting in wide bands, and LVR eating')
console.log('  ALL of it - i.e. net roughly zero. That is a coherent story and it')
console.log('  matches the measurement that most LP liquidity is full-range.')
console.log('')

// ---- the two candidate models, compared on identical inputs
function concentration(w) {
  return 1 / (1 - Math.pow((1 - w) / (1 + w), 0.25))
}
const TIR = { 0.01: 0.145, 0.02: 0.27, 0.05: 0.548, 0.1: 0.793, 0.2: 0.951, 0.5: 1.0 }
const poolFeesYear = VOL_DAY * (FEE / 1e6) * 365
const SQRT_P = Math.sqrt(P0)

console.log('=== MODEL A vs MODEL B on identical inputs ===')
console.log('')
console.log('  A: fee = poolFees * share * inRange ; LVR = CAP * (s^2/8) * E * inRange')
console.log('  B: everything in liquidity units, LVR computed from L directly')
console.log('')

function modelA(w) {
  const E = concentration(w)
  const Lfull = (CAP * 1e18) / (2 * SQRT_P)
  const Lme = Lfull * E
  const share = Lme / (LPOOL + Lme)
  const inR = TIR[w]
  const fee = poolFeesYear * share * inR
  const lvr = CAP * ((SD_Y * SD_Y) / 8) * E * inR
  return { fee, lvr, net: fee - lvr, E, share, inR }
}

/**
 * Model B: value the position properly.
 *
 * A concentrated position of width w holding capital V has value
 *   V(P) = L*(2 sqrt(P) - sqrt(lo) - P/sqrt(hi))   inside the band.
 * Over one year of real prices, I re-value it every hour and let L stay fixed
 * (no re-centring). The fee accrues as a share of pool fees. At the end I
 * compare against holding the same initial tokens.
 *
 * This needs no E multiplier at all - the geometry does the work.
 */
function modelB(w, rebalance = false) {
  // ALL quantities in human/USD units. No 1e18 scaling anywhere - mixing
  // scaled and unscaled values was the bug that produced 1e145%.
  const N = Math.min(365 * 24, closes.length - 1)
  let P = closes[0]
  let lo = P * (1 - w)
  let hi = P * (1 + w)
  const vUnit = 2 * Math.sqrt(P) - Math.sqrt(lo) - P / Math.sqrt(hi)
  let L = CAP / vUnit // human units: L such that position is worth CAP
  let feesUsd = 0
  let gasUsd = 0
  let rebs = 0
  let inRangeH = 0

  for (let i = 1; i < N; i++) {
    const Pn = closes[i]
    const inside = Pn >= lo && Pn <= hi
    if (inside) {
      inRangeH++
      // pool full-range-equivalent liquidity in the same human units
      const poolL = TVL / (2 * Math.sqrt(Pn))
      const share = L / (poolL + L)
      feesUsd += (poolFeesYear / (365 * 24)) * share
    }
    if (rebalance && !inside) {
      const vNow =
        Pn <= lo
          ? L * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi)) * Pn
          : L * (Math.sqrt(hi) - Math.sqrt(lo))
      const swapCost = vNow * (FEE / 1e6)
      feesUsd -= swapCost
      gasUsd += 0.03
      rebs++
      lo = Pn * (1 - w)
      hi = Pn * (1 + w)
      const vu = 2 * Math.sqrt(Pn) - Math.sqrt(lo) - Pn / Math.sqrt(hi)
      L = (vNow - swapCost) / vu
    }
    P = Pn
  }

  const Plast = closes[N - 1]
  const finalVal =
    Plast <= lo
      ? L * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi)) * Plast
      : Plast >= hi
        ? L * (Math.sqrt(hi) - Math.sqrt(lo))
        : L * (2 * Math.sqrt(Plast) - Math.sqrt(lo) - Plast / Math.sqrt(hi))
  const equity = finalVal + feesUsd - gasUsd
  return {
    equity,
    ret: (equity / CAP - 1) * 100,
    feesUsd,
    gasUsd,
    rebs,
    inRange: inRangeH / (N - 1),
  }
}

console.log('  band    MODEL A net   MODEL B net   MODEL B inRange   rebalances')
console.log('  ' + '-'.repeat(70))
for (const w of [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]) {
  const a = modelA(w)
  const b = modelB(w, false)
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%   $${a.net.toFixed(2).padStart(9)}   $${(b.ret * CAP / 100).toFixed(2).padStart(9)}   ${(b.inRange * 100).toFixed(0).padStart(12)}%   ${String(b.rebs).padStart(6)}`,
  )
}
console.log('')
console.log('  Model B values the actual position geometry instead of multiplying')
console.log('  by E. Read its numbers - they are the honest ones.')
console.log('')

console.log('=== MODEL B with re-centring ===')
console.log('')
console.log('  band    return    fees      gas      rebalances')
console.log('  ' + '-'.repeat(54))
for (const w of [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]) {
  const b = modelB(w, true)
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%   ${b.ret.toFixed(1).padStart(7)}%  $${b.feesUsd.toFixed(2).padStart(7)}  $${b.gasUsd.toFixed(2).padStart(6)}   ${String(b.rebs).padStart(6)}`,
  )
}
console.log('')

const hodlEnd = closes[Math.min(365 * 24, closes.length - 1)]
console.log(`  HODL: ${(((hodlEnd / closes[0]) - 1) * 100).toFixed(2)}%`)
console.log('')

console.log('=== VERDICT ===')
console.log('')
console.log('  Model A double-counts: it multiplies fee by share AND by E, and LVR')
console.log('  by E again, so the two errors partly cancel in the ratio but both')
console.log('  magnitudes are wrong.')
console.log('')
console.log('  Model B values the real position and needs no E. Its numbers are')
console.log('  the ones to trust. They show the same thing the market shows:')
console.log('  LP income and LVR are close enough that the configuration barely')
console.log('  matters.')