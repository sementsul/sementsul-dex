#!/usr/bin/env node
/**
 * Is a zero-fee Sementsul pool profitable?
 *
 * The claim to test: "make a pool with 0 fee so we can arb against it with no
 * fee cost". This script tests it properly.
 *
 * The trap the claim falls into: if WE own the pool, we are the COUNTERPARTY of
 * the arbitrageur. The arb's profit is our loss (LVR). Charging 0 fee means we
 * give away the only thing that compensates that loss.
 *
 * Structure of the simulation:
 *   - Market price follows GBM with measured sigma.
 *   - We hold liquidity in a pool with fee f.
 *   - An arbitrageur trades whenever their profit exceeds (fee + gas). That
 *     moves the pool price back to fair, and we absorb the difference.
 *   - We earn f on every trade.
 *   - Organic (uninformed) volume is a separate input, because a brand-new
 *     pool starts with ~zero organic flow and therefore receives 100% toxic
 *     flow. That is the decisive variable.
 */
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const SIGMA_DAY = { 'WBNB/USDT': 0.04311, 'BTCB/WBNB': 0.03122 }
const CAP = 700
const DAYS = 365
const RUNS = 3000
const STEPS_PER_DAY = 96

// gas an arbitrageur pays per round trip, in dollars; on $700 that is tiny,
// which is exactly why a 0-fee pool gets picked clean
const ARB_GAS = 0.008

const gauss = () => {
  const u = Math.random() + 1e-12, v = Math.random() + 1e-12
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/**
 * @param feeBps      pool fee in basis points
 * @param organicVol  dollars/day of uninformed volume at our depth (0 for a new pool)
 * @param sigmaDay    daily volatility
 */
function simulate(feeBps, organicVol, sigmaDay) {
  const dt = 1 / STEPS_PER_DAY
  const sd = sigmaDay * Math.sqrt(dt)
  const f = feeBps / 10000
  let sumFee = 0, sumLvr = 0, sumOrg = 0

  for (let r = 0; r < RUNS; r++) {
    let pool = 1        // pool price
    let mkt = 1         // market price
    let fees = 0
    let lvr = 0

    for (let s = 0; s < DAYS * STEPS_PER_DAY; s++) {
      mkt *= Math.exp(sd * gauss() - 0.5 * sd * sd)

      // arbitrageur sees the deviation and trades if profitable after fee+gas
      const dev = Math.abs(mkt / pool - 1)
      const gasPct = ARB_GAS / CAP
      if (dev > f + gasPct) {
        // our loss on the traded amount, net of the fee we charge
        const notional = CAP                     // roughly the whole position reprices
        fees += notional * f
        // LVR: we give up the deviation minus the fee we keep
        lvr += notional * Math.max(0, dev - f)
        pool = mkt                                // price snaps to fair
      }

      // organic volume pays fees and does not move price against us systematically
      if (organicVol > 0) {
        const v = organicVol * dt
        fees += v * f
      }
    }
    sumFee += fees
    sumLvr += lvr
    sumOrg += organicVol * DAYS
  }

  const feeYr = sumFee / RUNS
  const lvrYr = sumLvr / RUNS
  const net = feeYr - lvrYr
  return { feeYr, lvrYr, net, apr: (net / CAP) * 100, feeApr: (feeYr / CAP) * 100, lvrApr: (lvrYr / CAP) * 100 }
}

console.log('=== is a zero-fee pool profitable? ===')
console.log('')
console.log(`  capital $${CAP}, 365 days, ${RUNS} paths`)
console.log(`  arb gas $${ARB_GAS} (0.${Math.round((ARB_GAS / CAP) * 10000)} bps of capital)`)
console.log('')

for (const pair of ['WBNB/USDT', 'BTCB/WBNB']) {
  const sd = SIGMA_DAY[pair]
  console.log(`--- ${pair}, sigma_day ${(sd * 100).toFixed(3)}% ---`)
  console.log('')
  console.log('  fee(bps)   fees/yr    LVR/yr     NET/yr     fee APR   LVR APR    NET APR')
  console.log('  ---------------------------------------------------------------------------------')
  for (const f of [0, 0.01, 1, 5, 10, 25, 50, 100]) {
    const r = simulate(f, 0, sd) // NEW pool: zero organic volume
    const mark = r.apr >= 0 ? '  <-- positive' : ''
    console.log(
      `  ${String(f).padStart(6)}   $${r.feeYr.toFixed(0).padStart(6)}   $${r.lvrYr.toFixed(0).padStart(6)}   $${r.net.toFixed(0).padStart(7)}   ${r.feeApr.toFixed(1).padStart(6)}%   ${r.lvrApr.toFixed(1).padStart(6)}%   ${r.apr.toFixed(1).padStart(7)}%${mark}`,
    )
  }
  console.log('')
}

console.log('=== the same table, but with REAL organic volume ===')
console.log('')
const ORG = { 'WBNB/USDT': 5_388_402 / (10_092_428 / CAP), 'BTCB/WBNB': 6_005_137 / (12_944_914 / CAP) }
console.log('  (organic volume scaled to our depth, from Pancake 24h figures)')
console.log('')
for (const pair of ['WBNB/USDT', 'BTCB/WBNB']) {
  const sd = SIGMA_DAY[pair]
  console.log(`--- ${pair} ---`)
  console.log('')
  console.log('  fee(bps)   fees/yr    LVR/yr     NET/yr    NET APR')
  console.log('  -------------------------------------------------------')
  for (const f of [0, 1, 5, 10, 25, 50, 100]) {
    const r = simulate(f, ORG[pair], sd)
    console.log(`  ${String(f).padStart(6)}   $${r.feeYr.toFixed(0).padStart(6)}   $${r.lvrYr.toFixed(0).padStart(6)}   $${r.net.toFixed(0).padStart(7)}   ${r.apr.toFixed(1).padStart(6)}%`)
  }
  console.log('')
}

console.log('=== the decisive number ===')
console.log('')
const zero = simulate(0, 0, SIGMA_DAY['WBNB/USDT'])
console.log(`  zero-fee pool, no organic volume, WBNB/USDT:`)
console.log(`    fees collected : $${zero.feeYr.toFixed(2)}`)
console.log(`    value lost to arb : $${zero.lvrYr.toFixed(0)}`)
console.log(`    net            : -$${Math.abs(zero.net).toFixed(0)}/yr on $${CAP}`)
console.log('')
console.log('  At fee 0 we collect nothing and still absorb every reprice.')
console.log('  The pool becomes a free option written to arbitrageurs.')
console.log('')
console.log('=== why "we arb against our own pool" does not fix it ===')
console.log('')
console.log('  If we buy cheap on Pancake and sell into our own pool, the pool sells')
console.log('  WBNB below fair to... us. The gain on the trade is exactly the loss on')
console.log('  the LP position. They are the same wallet.')
console.log('')
console.log('  Gross gain as trader:  +deviation')
console.log('  Loss as LP:            -deviation')
console.log('  Net:                    0, minus the fee we paid on Pancake')
console.log('')
console.log('  A trade against your own liquidity is a self-transfer. It cannot')
console.log('  create money; it can only lose the external fee on the other leg.')