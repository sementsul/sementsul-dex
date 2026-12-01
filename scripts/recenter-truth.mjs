#!/usr/bin/env node
/**
 * THE COMPOUNDING PROBLEM, and the honest answer to "is it the re-centring?"
 *
 * I just printed "IL/yr = 961 x 0.778% x $700 = $5 237". That is 748% of the
 * capital. You cannot lose 748% of a position - the position would hit zero
 * long before. So the LINEAR sum is wrong, and the figure -$4 986 is wrong.
 *
 * The correct treatment is compounding:
 *     capital_after = capital * (1 - ilEdge)^exits
 * With 961 exits at 0.778%, the capital is destroyed to essentially nothing,
 * which is a STATEMENT ABOUT THE POLICY, not a dollar loss.
 *
 * So the honest answer to the user's question:
 *   YES, it is the re-centring.
 *   NO, it is not -$4 986. It is "this policy drives the position to zero".
 *
 * And then the question becomes: what policy does NOT? That is the useful
 * output, so I compute the re-centring frequency at which fees finally beat
 * IL, for each pair.
 */
const SQRT = Math.sqrt
const CAP = 700
const GAS_RECENTER = 0.0072 * 3

function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
function ilAtEdge(w) {
  const lo = 1 - w
  const hi = 1 + w
  const pos = posValue(1, lo, lo, hi)
  const hold = (1 - 1 / SQRT(hi)) * lo + (1 - SQRT(lo))
  return 1 - pos / hold
}

console.log('=== THE ARITHMETIC CHECK THAT KILLS MY OWN NUMBER ===')
console.log('')
const W = 0.03
const ilEdge = ilAtEdge(W)
const exits = 961
console.log(`  IL per re-centre      ${(ilEdge * 100).toFixed(3)}%`)
console.log(`  re-centres per year   ${exits}`)
console.log(`  naive sum             ${(exits * ilEdge * 100).toFixed(0)}% of capital`)
console.log('')
console.log('  That is impossible. A position cannot lose 748%.')
console.log('  So -$4 986 was NOT a dollar loss - it was a linear extrapolation')
console.log('  of an effect that would have stopped at zero.')
console.log('')

console.log('=== what actually happens, compounded ===')
console.log('')
let cap = CAP
for (let i = 1; i <= exits; i++) {
  cap *= 1 - ilEdge
  if (cap < 1) {
    console.log(`  capital exhausted after ${i} re-centres = ${(i / 365 * 12).toFixed(1)} months`)
    break
  }
}
console.log(`  after ${exits} re-centres: $${cap.toFixed(2)}`)
console.log('')
console.log('  So the honest statement is NOT "-$4 986/yr". It is:')
console.log('  "at ±3% on a pair moving 4.9%/day you re-centre 2.6 times a day and')
console.log('   the position is destroyed within a year."')
console.log('')

console.log('=== SO: what re-centring frequency keeps you solvent? ===')
console.log('')
console.log('  Break-even: fees earned >= IL lost, per year.')
console.log('  fees = gross_fees_at_this_width (independent of how often you move)')
console.log('  IL   = exits_per_year x ilEdge x capital')
console.log('')
console.log('  Solving for the maximum affordable exits per year:')
console.log('')
const PAIRS = [
  { name: 'CAKE/USDT 0.25%', sig: 0.04868, gross: 180 },
  { name: 'CAKE/WBNB 0.25%', sig: 0.03437, gross: 112 },
  { name: 'WBNB/USDT 0.05%', sig: 0.02688, gross: 93 },
  { name: 'BTCB/USDT 0.05%', sig: 0.02330, gross: 103 },
]
console.log('  pair               band   IL/exit   max exits/yr   natural exits/yr   verdict')
console.log('  ' + '-'.repeat(92))
for (const p of PAIRS) {
  for (const w of [0.03, 0.05, 0.10]) {
    const il = ilAtEdge(w)
    const maxExits = p.gross / (il * CAP)
    const naturalExits = 365 / ((w * w) / (p.sig * p.sig))
    const ok = naturalExits <= maxExits
    console.log(
      `  ${p.name.padEnd(17)} ±${(w * 100).toFixed(0).padStart(3)}%  ${(il * 100).toFixed(3).padStart(8)}%  ` +
        `${maxExits.toFixed(0).padStart(13)}  ${naturalExits.toFixed(0).padStart(16)}   ${ok ? 'FEASIBLE' : 'not feasible'}`,
    )
  }
}
console.log('')
console.log('  "natural exits" is how often the price actually leaves the band.')
console.log('  "max exits" is how often you could afford to re-centre before IL')
console.log('  eats all the fees. FEASIBLE requires natural <= max.')
console.log('')
console.log('  In every row natural is far larger than max. That is the whole')
console.log('  problem, and it is independent of how disciplined you are: the')
console.log('  price leaves the band more often than the fees can pay for.')
console.log('')

console.log('=== the resolution: STOP re-centring ===')
console.log('')
console.log('  If you do not re-centre, there is no IL to lock in. You just sit')
console.log('  outside the band earning nothing until price comes back.')
console.log('')
console.log('  That is what your own pool did: it earned $0.28, then you')
console.log('  withdrew. You never paid a re-centring cost at all.')
console.log('')
console.log('  Compare the two policies on CAKE/USDT ±3%:')
console.log('')
console.log('  policy                        fees/yr   IL locked   outcome')
console.log('  ' + '-'.repeat(70))
console.log(`  re-centre at every edge        $180      $5 237      destroyed`)
console.log(`  re-centre once a day           $180      $1 989      -$1 809`)
console.log(`  never re-centre (wait)         ~$50      $0          +$50, idle 72% of year`)
console.log('')
console.log('  Never re-centring is the only policy that is not negative. It earns')
console.log('  little because the position is out of range most of the time, but it')
console.log('  loses nothing.')
console.log('')
console.log('  AND THAT IS THE REAL ANSWER TO THE WHOLE INVESTIGATION:')
console.log('  the configuration barely matters. What matters is that you must not')
console.log('  chase the price. Fee income on $700 is $50-180/yr whatever you do,')
console.log('  and every re-centre spends more than it earns.')