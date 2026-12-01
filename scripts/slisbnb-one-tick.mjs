#!/usr/bin/env node
/**
 * ±0.01% and ±0.009% on WBNB/slisBNB.
 *
 * FIRST QUESTION: do they exist?
 *   The 0.01% fee tier on Pancake V3 uses tickSpacing = 1 and one tick is
 *   1 basis point = 0.01%. A position's edges must land on tick boundaries,
 *   so the narrowest possible band is ONE TICK EACH SIDE = ±0.01%.
 *   ±0.009% is 0.9 of a tick. It does not round DOWN to a legal band, it
 *   rounds to ±0.01% - you cannot create a 0.9-tick range.
 *   I verify tickSpacing on chain rather than trusting memory.
 *
 * SECOND QUESTION: what does a one-tick band actually earn?
 *   At ±0.01% the model I have been using starts to break in two ways:
 *     (a) my "share of pool fees" approach assumes I am a small fraction of
 *         active liquidity. At one tick I become essentially ALL of it.
 *     (b) the band is so narrow that a single ordinary swap moves price out
 *         of it, so time-in-range is governed by trade flow, not by any
 *         continuous diffusion model.
 *   I quantify both instead of hiding them.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 1 }) })
const POOL = parseAbi([
  'function tickSpacing() view returns (int24)',
  'function liquidity() view returns (uint128)',
  'function fee() view returns (uint24)',
  'function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)',
])

const ADDRS = [
  ['WBNB/slisBNB 0.01%', '0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F'],
  ['WBNB/slisBNB 0.05%', '0x9474e972F49605315763c296B122CBB998b615Cf'],
]

console.log('=== on-chain tick spacing (not from memory) ===')
console.log('')
const info = {}
for (const [label, addr] of ADDRS) {
  const [ts, liq, fee, slot0] = await Promise.all([
    c.readContract({ address: addr, abi: POOL, functionName: 'tickSpacing' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'liquidity' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'fee' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'slot0' }),
  ])
  const tick = Number(slot0[1])
  const sqrtP = Number(slot0[0]) / 2 ** 96
  info[label] = { ts: Number(ts), liq, fee: Number(fee), tick, sqrtP }
  console.log(`  ${label}`)
  console.log(`    tickSpacing = ${ts}  ->  one tick = ${(Number(ts) * 0.01).toFixed(2)}% in price`)
  console.log(`    fee         = ${Number(fee)} ppm = ${Number(fee) / 10000}%`)
  console.log(`    current tick= ${tick}, sqrtPrice = ${sqrtP.toFixed(8)}`)
  console.log(`    liquidity   = ${Number(liq).toExponential(3)}`)
  console.log('')
}

const ts001 = info['WBNB/slisBNB 0.01%'].ts
const tickPct = ts001 * 0.0001 // price fraction per tick (1 tick = 1 bp when spacing=1)

console.log('=== can ±0.01% and ±0.009% be created? ===')
console.log('')
console.log(`  0.01% pool: tickSpacing = ${ts001}, so one tick = ${(tickPct * 100).toFixed(2)}% of price`)
console.log('')
for (const [name, w] of [
  ['±0.01%', 0.0001],
  ['±0.009%', 0.00009],
  ['±0.005%', 0.00005],
]) {
  const ticks = w / tickPct
  const nearest = Math.round(ticks)
  const legal = Math.abs(ticks - nearest) < 1e-9 && nearest >= 1
  console.log(
    `  ${name.padEnd(8)} = ${ticks.toFixed(2)} ticks  ->  ${legal ? `LEGAL, ${nearest} tick(s) each side` : nearest < 1 ? 'IMPOSSIBLE: less than half a tick' : `SNAPS to ±${(nearest * tickPct * 100).toFixed(2)}% (${nearest} ticks)`}`,
  )
}
console.log('')
console.log('  SO: ±0.009% DOES NOT EXIST. The minimum band on this pool is one tick')
console.log('  each side = ±0.01%. Asking for ±0.009% gets you ±0.01% or an error.')
console.log('  ±0.005% is less than half a tick and cannot be expressed at all.')
console.log('')

// ---- price impact of an ordinary swap, in ticks
const p = info['WBNB/slisBNB 0.01%']
const L = Number(p.liq)
const sq = p.sqrtP
console.log('=== how much trade does it take to move price ONE tick? ===')
console.log('')
console.log('  price impact of a swap of x token0 into the pool:')
console.log('    δ = (1 + x/(L·√P))² − 1')
console.log('  solving for δ = 0.01% (one tick):')
console.log('')
// δ = (1 + x/(L sqrtP))^2 - 1  =>  1+u = sqrt(1+δ), u = x/(L sqrtP)
const delta = tickPct
const u = Math.sqrt(1 + delta) - 1
const xRaw = u * L * sq
console.log(`    x = ${xRaw.toExponential(3)} raw token0 units`)
console.log(`    token0 = slisBNB, price ~$${552.86.toFixed(0)}`)
console.log(`    => a swap of about $${((xRaw / 1e18) * 552.86).toFixed(2)} moves price one tick`)
console.log('')
console.log('  That is the whole problem with a one-tick band: a $30 swap on a')
console.log('  $42k pool already pushes you out. Not a whale, not a market move -')
console.log('  a routine trade. Any swap larger than that puts you out of range.')
console.log('')

// ---- economics
const SQRT = Math.sqrt
const CAP = 700
const PX_BNB = 552.86
const LST_DRIFT_DAY = 0.03 / 365
const GAS_RECENTER = 0.0072 * 3
const RATE = 1.0388
const RE_CENTRE_LAG = 0.5

function posValue(Lq, pr, lo, hi) {
  if (pr <= lo) return Lq * (1 / SQRT(lo) - 1 / SQRT(hi)) * pr
  if (pr >= hi) return Lq * (SQRT(hi) - SQRT(lo))
  return Lq * (2 * SQRT(pr) - SQRT(lo) - pr / SQRT(hi))
}
function ilAtEdge(w) {
  const lo = 1 - w
  const hi = 1 + w
  return 1 - posValue(1, lo, lo, hi) / ((1 - 1 / SQRT(hi)) * lo + (1 - SQRT(lo)))
}
function expectedExitDays(w, sigmaDay) {
  const mu = LST_DRIFT_DAY
  const s2 = sigmaDay * sigmaDay
  if (s2 === 0) return w / mu
  const xx = (mu * w) / s2
  if (Math.abs(xx) < 1e-9) return (w * w) / s2
  return (w / mu) * Math.tanh(xx)
}

const capInToken1 = (CAP / PX_BNB) * 1e18
function evaluate(w, sigmaDay) {
  const lo = RATE * (1 - w)
  const hi = RATE * (1 + w)
  const Lmine = capInToken1 / posValue(1, RATE, lo, hi)
  const share = Lmine / (L + Lmine)
  const eDays = expectedExitDays(w, sigmaDay)
  const exitsYr = 365 / eDays
  const t = eDays / (eDays + RE_CENTRE_LAG)
  const grossDay = 1.41 * share * t // measured pool fees/day
  const ilEdge = ilAtEdge(w)
  const ilDay = (exitsYr * ilEdge * CAP) / 365
  const gasDay = (exitsYr * GAS_RECENTER) / 365
  return { w, share, eDays, exitsYr, t, grossDay, ilEdge, ilDay, gasDay, netDay: grossDay - ilDay - gasDay }
}

console.log('=== the share problem, stated numerically ===')
console.log('')
console.log('  my liquidity at a one-tick band vs the pool\'s existing active L:')
for (const w of [0.0001, 0.0002, 0.0009 * 0 + 0.0001, 0.0002]) {
}
for (const w of [0.0001, 0.0002, 0.0005, 0.001]) {
  const r = evaluate(w, 0)
  console.log(`    ±${(w * 100).toFixed(2)}%: my L = ${(r.share * 100).toFixed(2)}% of active total`)
}
console.log('')
console.log('  At ±0.01% I would be the overwhelming majority of the active')
console.log('  liquidity. The "my share of other people\'s fees" arithmetic then')
console.log('  stops meaning anything: I am not earning a share of a pool, I AM')
console.log('  the pool, and my income equals the fee rate times the volume I')
console.log('  personally capture. Which is a completely different calculation and')
console.log('  a much worse one, because volume routes to whoever offers the best')
console.log('  price, and one tick of range offers essentially no depth.')
console.log('')

console.log('=== dollars at ±0.01% (one tick), across peg noise ===')
console.log('')
console.log('  peg σ/day    E[t]      TIR    share     gross $/day   NET $/day   NET $/mo   NET $/yr')
console.log('  ' + '-'.repeat(100))
for (const sig of [0, 0.0002, 0.0005, 0.001, 0.002, 0.003, 0.005, 0.01]) {
  const r = evaluate(0.0001, sig)
  console.log(
    `  ${(sig * 100).toFixed(3).padStart(8)}%  ${r.eDays.toFixed(2).padStart(6)}d  ${(r.t * 100).toFixed(0).padStart(4)}%  ` +
      `${(r.share * 100).toFixed(1).padStart(6)}%  $${r.grossDay.toFixed(4).padStart(11)}   $${r.netDay.toFixed(4).padStart(9)}   ` +
      `$${(r.netDay * 30).toFixed(2).padStart(7)}   $${(r.netDay * 365).toFixed(0).padStart(7)}`,
  )
}
console.log('')
console.log('  Exits per year at ±0.01%:')
for (const sig of [0, 0.0005, 0.001, 0.002]) {
  const r = evaluate(0.0001, sig)
  console.log(`    peg σ ${(sig * 100).toFixed(2)}%/day  ->  ${r.exitsYr.toFixed(0)} re-centres/yr = ${(r.exitsYr / 365).toFixed(2)}/day`)
}
console.log('')
console.log('  Even in the best case that is 300 re-centres a year, and at real peg')
console.log('  noise it is thousands. Gas alone:')
const worst = evaluate(0.0001, 0.002)
console.log(`    at σ 0.20%/day: ${worst.exitsYr.toFixed(0)} re-centres x $${GAS_RECENTER.toFixed(4)} = $${(worst.exitsYr * GAS_RECENTER).toFixed(0)}/yr of gas`)
console.log('')

console.log('=== ceiling, best possible case ===')
const ceil = evaluate(0.0001, 0)
console.log(`  ±0.01%, peg perfectly rigid (σ = 0):`)
console.log(`    share      ${(ceil.share * 100).toFixed(2)}%  <- not credible, see above`)
console.log(`    E[t]       ${ceil.eDays.toFixed(2)} days`)
console.log(`    TIR        ${(ceil.t * 100).toFixed(0)}%`)
console.log(`    gross      $${ceil.grossDay.toFixed(4)}/day`)
console.log(`    IL         $${ceil.ilDay.toFixed(4)}/day`)
console.log(`    gas        $${ceil.gasDay.toFixed(4)}/day`)
console.log(`    NET        $${ceil.netDay.toFixed(4)}/day = $${(ceil.netDay * 30).toFixed(2)}/month = $${(ceil.netDay * 365).toFixed(0)}/year`)
console.log('')
console.log(`  Compare ±0.09% ceiling: $${evaluate(0.0009, 0).netDay.toFixed(4)}/day = $${(evaluate(0.0009, 0).netDay * 30).toFixed(2)}/month`)
console.log(`  Compare ±0.20% ceiling: $${evaluate(0.002, 0).netDay.toFixed(4)}/day = $${(evaluate(0.002, 0).netDay * 30).toFixed(2)}/month`)
console.log('')

console.log('=== where the optimum sits once noise is real ===')
console.log('')
for (const sig of [0.0002, 0.0005, 0.001, 0.002]) {
  let best = null
  for (let i = 1; i <= 200; i++) {
    const w = i * 0.0001
    const r = evaluate(w, sig)
    if (!best || r.netDay > best.netDay) best = r
  }
  console.log(`  peg σ ${(sig * 100).toFixed(2)}%/day  ->  optimum ±${(best.w * 100).toFixed(2)}%  =  $${(best.netDay * 30).toFixed(2)}/mo`)
}
console.log('')
console.log('  Note the optimum never sits at one tick except when peg noise is')
console.log('  essentially zero, which no LST achieves. One tick is the WORST')
console.log('  legal band, not the best: it maximises concentration but destroys')
console.log('  time-in-range, and the second effect wins.')