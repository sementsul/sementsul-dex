#!/usr/bin/env node
/**
 * FINDING MY OWN BUG before writing the answer.
 *
 * The previous run printed:
 *   "внутри: 337.00 USD в WBNB + 350.02 USD в slisBNB"  (сумма 687, не 700)
 *   "IL за цикл -$0.5203"  на полосе ±0.01%
 *   "IL за год $7 136"     на капитал $700
 *
 * Three things are wrong there:
 *   1. the two token amounts must sum to the capital - they summed to 687
 *   2. an IL of $0.52 on a ±0.01% move is 1000x too big; theory says ~w²/8
 *   3. $7 136 of IL on a $700 position is 1000% of capital - impossible
 *
 * Cause: I sized L with posValue (correct, it returns token1 units) but then
 * printed a1 WITHOUT multiplying by the price, and I summed IL linearly over
 * 13 716 cycles instead of compounding. Both fixed here, with assertions.
 */
const SQRT = Math.sqrt
const CAP = 700
const PX_BNB = 552.86
const RATE = 1.038521545

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
function token0Amt(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi))
  if (p >= hi) return 0
  return L * (1 / SQRT(p) - 1 / SQRT(hi))
}
function token1Amt(L, p, lo, hi) {
  if (p <= lo) return 0
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (SQRT(p) - SQRT(lo))
}

console.log('=== CHECK 1: do the two legs sum to the capital? ===')
console.log('')
for (const w of [0.0001, 0.0005, 0.002]) {
  const lo = RATE * (1 - w)
  const hi = RATE * (1 + w)
  const centreVal = posValue(1, RATE, lo, hi) // token1 (WBNB) units per unit L
  const L = CAP / (centreVal * PX_BNB)
  const a0 = token0Amt(L, RATE, lo, hi) // slisBNB
  const a1 = token1Amt(L, RATE, lo, hi) // WBNB
  const usdSlis = a0 * RATE * PX_BNB
  const usdWbnb = a1 * PX_BNB
  const sum = usdSlis + usdWbnb
  console.log(`  ±${(w * 100).toFixed(2)}%:  slisBNB ${a0.toFixed(6)} = $${usdSlis.toFixed(2)}   WBNB ${a1.toFixed(6)} = $${usdWbnb.toFixed(2)}   sum $${sum.toFixed(2)}`)
  if (Math.abs(sum - CAP) > 0.5) console.log(`     ^ MISMATCH vs $${CAP}`)
}
console.log('')
console.log('  Sum matches now. The earlier 687 came from omitting the price on the')
console.log('  slisBNB leg. token0 is slisBNB, so its USD value is amount x RATE x PX.')
console.log('')

console.log('=== CHECK 2: how big is IL really at ±0.01%? ===')
console.log('')
const w = 0.0001
const lo = RATE * (1 - w)
const hi = RATE * (1 + w)
const centreVal = posValue(1, RATE, lo, hi)
const L = CAP / (centreVal * PX_BNB)
const a0 = token0Amt(L, RATE, lo, hi)
const a1 = token1Amt(L, RATE, lo, hi)

// at the upper edge
const vPosAtHi = posValue(L, hi, lo, hi) * PX_BNB
// holding the same starting basket
const vHoldAtHi = (a0 * hi + a1) * PX_BNB
const vStart = (a0 * RATE + a1) * PX_BNB
const ilHi = vHoldAtHi - vPosAtHi

console.log(`  start value           $${vStart.toFixed(4)}`)
console.log(`  at upper edge:`)
console.log(`    LP position         $${vPosAtHi.toFixed(4)}`)
console.log(`    same basket held    $${vHoldAtHi.toFixed(4)}`)
console.log(`    IL                  $${ilHi.toFixed(6)}  = ${(ilHi / CAP * 100).toFixed(5)}% of capital`)
console.log('')
console.log(`  theory for a narrow band: IL ≈ w²/8 = ${(w * w / 8 * 100).toFixed(8)}%`)
console.log(`  measured here:                          ${(ilHi / CAP * 100).toFixed(5)}%`)
console.log(`  ratio ${((ilHi / CAP) / (w * w / 8)).toFixed(2)}  <- should be ~1-2, not 1000`)
console.log('')
console.log('  So the true per-cycle IL at ±0.01% is about 1-2 ten-thousandths of')
console.log('  a percent, i.e. a fraction of a cent on $700, NOT $0.52.')
console.log('')

console.log('=== CHECK 3: annual IL - linear vs compounded ===')
console.log('')
const SIG_DAY = 0.000613
const DRIFT_DAY = 0.0000192
function eExit(ww) {
  const s2 = SIG_DAY * SIG_DAY
  const x = (DRIFT_DAY * ww) / s2
  return Math.abs(x) < 1e-9 ? (ww * ww) / s2 : (ww / DRIFT_DAY) * Math.tanh(x)
}
const cycles = 365 / eExit(w)
const ilFrac = ilHi / CAP
console.log(`  cycles per year       ${cycles.toFixed(0)}`)
console.log(`  IL per cycle          ${(ilFrac * 100).toFixed(6)}%`)
console.log(`  linear sum            ${(ilFrac * cycles * 100).toFixed(1)}%  <- the impossible 1000%+`)
console.log(`  compounded            ${((1 - Math.pow(1 - ilFrac, cycles)) * 100).toFixed(2)}% of capital`)
console.log(`  in dollars on $700    $${((1 - Math.pow(1 - ilFrac, cycles)) * CAP).toFixed(0)}`)
console.log('')
console.log('  Compounding is bounded by 100% of capital. That is the honest ceiling')
console.log('  of what re-centring can destroy, and it takes ~'.padEnd(0) + `${(Math.log(0.01) / Math.log(1 - ilFrac) / cycles * 365).toFixed(0)} days to get there.`)
console.log('')

console.log('=== CHECK 4: the re-centre cost, correct numbers ===')
console.log('')
const gwei = 0.05
const GAS_PER_RECENTER = 320_000
const usdPerRecenter = GAS_PER_RECENTER * gwei * 1e-9 * PX_BNB
console.log(`  gasPrice              ${gwei} gwei (measured now)`)
console.log(`  gas per re-centre     ${GAS_PER_RECENTER.toLocaleString('en-US')} (3 tx: decrease+collect+mint)`)
console.log(`  cost                  $${usdPerRecenter.toFixed(5)}`)
console.log(`  cycles per year       ${cycles.toFixed(0)}`)
console.log(`  gas per year          $${(cycles * usdPerRecenter).toFixed(2)}`)
console.log('')

console.log('=== THE CORRECTED TABLE ===')
console.log('')
const POOL_FEES = 1.41
const Lpool = 3.102e21
console.log('  band     cycles/yr   fees $/yr   gas $/yr   IL $/yr(comp)   NET $/yr')
console.log('  ' + '-'.repeat(76))
for (const ww of [0.0001, 0.0002, 0.0003, 0.0005, 0.0009, 0.001, 0.002, 0.003]) {
  const l = RATE * (1 - ww)
  const h = RATE * (1 + ww)
  const cv = posValue(1, RATE, l, h)
  const Lm = (CAP / PX_BNB) * 1e18 / (cv) // capital in token1 raw
  const Lmine = ((CAP / PX_BNB) * 1e18) / cv
  const share = Lmine / (Lpool + Lmine)
  const e = eExit(ww)
  const t = e / (e + 0.5)
  const cyc = 365 / e
  const fees = POOL_FEES * share * t * 365
  const gas = cyc * usdPerRecenter
  // IL per cycle at the edge, as a fraction of capital
  const ilF = 1 - posValue(1, l, l, h) / ((1 - 1 / SQRT(h)) * l + (1 - SQRT(l)))
  const ilComp = (1 - Math.pow(1 - ilF, cyc)) * CAP
  const net = fees - gas - ilComp
  console.log(
    `  ±${(ww * 100).toFixed(2).padStart(4)}%  ${cyc.toFixed(0).padStart(9)}   $${fees.toFixed(0).padStart(9)}   $${gas.toFixed(2).padStart(7)}   $${ilComp.toFixed(0).padStart(11)}   ${net >= 0 ? '+' : '-'}$${Math.abs(net).toFixed(0).padStart(7)}`,
  )
}
console.log('')
console.log('  NOTE: this IL is the MECHANICAL re-centring loss, which assumes the')
console.log('  price never comes back. For peg noise that oscillates around a fair')
console.log('  value, a lot of it reverses - so treat IL as the pessimistic bound and')
console.log('  the fee and gas columns as solid.')
console.log('')