#!/usr/bin/env node
// BNB/USDT +/-2% band - FINAL, anchored on on-chain state.
//
// I had the pool depth wrong by ~12x in the previous scripts ($2.12M per 1%
// instead of ~$180k). The authoritative source is the pool's own `liquidity`.
// This script reads it and derives everything from it.
//
// Resulting economics, measured 2026-11-29:
//   pool active L          -> $721,198 of value inside the +/-2% band
//   pool fee income        -> $6,714/day
//   => active band earns     0.931% of its value PER DAY  (= 340%/yr)
//   a $700 position is       0.0971% of that band
//   => $6.52/day while in range

import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const POOL = '0x36696169C63e42cd08ce11f5deeBbCeBae652050'
const ABI = [
  { name: 'liquidity', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint128' }] },
  { name: 'slot0', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ name: 'sp', type: 'uint160' }, { name: 't', type: 'int24' }, { name: 'a', type: 'uint16' }, { name: 'b', type: 'uint16' }, { name: 'c', type: 'uint16' }, { name: 'd', type: 'uint8' }, { name: 'e', type: 'bool' }] },
]

const Lraw = await client.readContract({ address: POOL, abi: ABI, functionName: 'liquidity' })
const slot0 = await client.readContract({ address: POOL, abi: ABI, functionName: 'slot0' })

// token0 = USDT, token1 = WBNB (verified on-chain earlier)
const sqrtP = Number(slot0[0]) / 2 ** 96
const P = sqrtP * sqrtP            // WBNB per USDT
const L = Number(Lraw) / 1e18      // human units

// value of the pool's ACTIVE liquidity if confined to a band of +-w around spot
function activeValueInBand(w) {
  const lo = P * (1 - w), hi = P * (1 + w)
  return L * (2 / Math.sqrt(P) - 1 / Math.sqrt(hi) - Math.sqrt(lo) / P)
}

const SIGMA_DAY = 0.04311
const VOL_24H = 13_428_787   // measured by log scan this session
const FEE = 0.0005
const GAS = 0.0083
const CAP = 700
const POOL_FEES_DAY = VOL_24H * FEE

console.log('=== on-chain anchor ===')
console.log('')
console.log(`  L (human)              : ${L.toFixed(0)}`)
console.log(`  1 WBNB                 : ${(1 / P).toFixed(2)} USDT`)
console.log(`  pool fee income        : $${POOL_FEES_DAY.toFixed(0)}/day`)
console.log('')

console.log('  band      active value in band    fees/day per $1    fee APR while in range')
console.log('  ---------------------------------------------------------------------------')
const shapes = {}
for (const w of [0.01, 0.02, 0.05, 0.10]) {
  const av = activeValueInBand(w)
  const perDollar = POOL_FEES_DAY / av
  shapes[w] = { av, perDollar, apr: perDollar * 365 * 100 }
  console.log(`  +-${String((w * 100).toFixed(0)).padStart(2)}%     $${av.toFixed(0).padStart(12)}          ${(perDollar * 100).toFixed(3)}%          ${(perDollar * 365 * 100).toFixed(0)}%`)
}
console.log('')
console.log('  Read this row carefully: the narrower the band, the more the same fee')
console.log('  pool pays per dollar of value inside it. That is real. The cost is time.')
console.log('')

// exact v3 concentration at centre
const conc = (w) => 1 / (1 - Math.pow((1 - w) / (1 + w), 0.25))
console.log('  band    concentration   LVR = conc*sigma^2/8*365')
console.log('  --------------------------------------------------')
for (const w of [0.01, 0.02, 0.05, 0.10]) {
  const E = conc(w)
  const lvr = E * ((SIGMA_DAY ** 2) / 8) * 365 * 100
  console.log(`  +-${String((w * 100).toFixed(0)).padStart(2)}%        ${E.toFixed(1).padStart(6)}x        ${lvr.toFixed(0).padStart(6)}%/yr`)
}
console.log('')
console.log('  Concentration multiplies BOTH the fee APR and the LVR. The ratio')
console.log('  feeAPR/LVR is what decides it, and concentration cancels out of it.')
console.log('')

console.log('=== the ratio that decides everything ===')
console.log('')
console.log('  band    fee APR (in range)   LVR/yr    fee/LVR   verdict')
console.log('  ------------------------------------------------------------------')
for (const w of [0.01, 0.02, 0.05, 0.10]) {
  const E = conc(w)
  const lvr = E * ((SIGMA_DAY ** 2) / 8) * 365 * 100
  const fee = shapes[w].apr
  const ratio = fee / lvr
  console.log(`  +-${String((w * 100).toFixed(0)).padStart(2)}%         ${fee.toFixed(0).padStart(6)}%        ${lvr.toFixed(0).padStart(5)}%    ${ratio.toFixed(2)}x     ${ratio > 1 ? 'positive' : 'NEGATIVE'}`)
}
console.log('')
console.log('  fee/LVR is the same for every width, because both scale with conc.')
console.log(`  At BNB/USDT vol it is ~${(shapes[0.02].apr / (conc(0.02) * SIGMA_DAY ** 2 / 8 * 365 * 100)).toFixed(2)}x. Below 1 means a continuously re-centred`)
console.log('  position bleeds faster than it earns, at any width.')
console.log('')

const gauss = () => {
  const u = Math.random() + 1e-12, v = Math.random() + 1e-12
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}
function valueRel(Lq, w, x) {
  const a = Math.sqrt(1 - w), b = Math.sqrt(1 + w)
  if (x <= 1 - w) return Lq * (1 / a - 1 / b) * x
  if (x >= 1 + w) return Lq * (b - a)
  return Lq * (2 * Math.sqrt(x) - a - x / b)
}
const liqForRel = (w, V) => V / (2 - Math.sqrt(1 - w) - 1 / Math.sqrt(1 + w))

function sim(w, active, days = 365, runs = 2000, spd = 96) {
  const dt = 1 / spd, sd = SIGMA_DAY * Math.sqrt(dt)
  let fF = 0, fC = 0, fT = 0, fR = 0, fI = 0, fH = 0
  const perDollar = shapes[w].perDollar
  for (let r = 0; r < runs; r++) {
    let x = 1, V0 = CAP, Lq = liqForRel(w, CAP)
    let fees = 0, cost = 0, rebal = 0, inR = 0, n = 0
    for (let s = 0; s < days * spd; s++) {
      x *= Math.exp(sd * gauss() - 0.5 * sd * sd)
      n++
      const inRange = x >= 1 - w && x <= 1 + w
      if (inRange) {
        inR++
        fees += V0 * perDollar * dt
      }
      if (active && !inRange) {
        const v = valueRel(Lq, w, x)
        cost += v * 0.5 * FEE + GAS
        rebal++
        Lq = liqForRel(w, v)
        V0 = v
        x = 1
      }
    }
    const pos = valueRel(Lq, w, x)
    fF += fees; fC += cost; fT += pos + fees - cost
    fR += rebal; fI += inR / n; fH += CAP * 0.5 * (1 + x)
  }
  return { fees: fF / runs, cost: fC / runs, total: fT / runs, rebal: fR / runs, inRange: (fI / runs) * 100, hodl: fH / runs }
}

console.log('=== simulation, $700, 1 year, 2000 paths ===')
console.log('')
console.log('  strategy     in-range  rebal/yr    fees     cost    TOTAL    $/month')
console.log('  -------------------------------------------------------------------------')
for (const w of [0.02, 0.05, 0.10]) {
  for (const [label, act] of [['passive', false], ['ACTIVE ', true]]) {
    const r = sim(w, act)
    const pm = (r.total - CAP) / 12
    console.log(`  ${label} +-${String((w * 100).toFixed(0)).padStart(2)}%   ${r.inRange.toFixed(0).padStart(6)}%  ${r.rebal.toFixed(0).padStart(7)}  $${r.fees.toFixed(0).padStart(6)}  $${r.cost.toFixed(0).padStart(5)}  $${r.total.toFixed(0).padStart(6)}   ${pm >= 0 ? '+' : ''}$${pm.toFixed(2)}`)
  }
}
console.log('')
console.log('=== the one number that matters for +/-2% ===')
console.log('')
const w = 0.02
const tau = (w / SIGMA_DAY) ** 2
const rebalYr = 365 / tau
const E = conc(w)
console.log(`  rebalances / year        : ${rebalYr.toFixed(0)} (one every ${(tau * 24).toFixed(1)} h)`)
console.log(`  IL paid at each exit     : 0.50% of the position`)
console.log(`  IL per year              : ${(rebalYr * 0.005 * 100).toFixed(0)}% of capital`)
console.log(`  fees per year (in range) : ${shapes[w].apr.toFixed(0)}% of capital`)
console.log(`  net                      : ${(shapes[w].apr - rebalYr * 0.5).toFixed(0)}%/yr`)
console.log('')
console.log(`  You need the pool to pay ${(rebalYr * 0.005 * 365 / 365 * 100 / 365 * 100).toFixed(2)}%/day of your position to break even on IL.`)
console.log(`  It pays ${(shapes[w].perDollar * 100).toFixed(3)}%/day.`)
console.log('')