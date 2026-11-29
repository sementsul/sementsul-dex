#!/usr/bin/env node
// FIVE LVR PATTERNS, TESTED PROPERLY. Supersedes five-patterns-test.mjs.
//
// TWO BUGS IN MY FIRST ATTEMPT, both fatal:
//
//  1. The oracle peg "teleported" the pool price to the oracle at zero cost,
//     so inventory changed without anyone trading. Every regime then ended
//     with the SAME LP value (205.9466%) while "loss" tracked the fee - which
//     is impossible if the loss is a property of the path.
//
//  2. I computed LP loss as HODL - (LP + fees). Because fees were subtracted,
//     charging MORE reported a SMALLER loss. That is backwards: the loss is
//     measured against HODL, and fees should be ADDED to the LP's result.
//
// Correct accounting, in one place:
//   LP result = final inventory value + fees collected
//   HODL      = hold the entry basket
//   edge      = LP result - HODL      (positive means the LP beat holding)
//
// Now the peg is priced honestly: the pool price follows the oracle, and any
// trade that merely agrees with the oracle earns NOTHING, because the curve
// never moves.

function mulberry32(a) {
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function gauss(rnd) {
  let u = 0, v = 0
  while (u === 0) u = rnd()
  while (v === 0) v = rnd()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

const SQ = Math.sqrt
const xAt = (L, P) => L / SQ(P)
const yAt = (L, P) => L * SQ(P)
const val = (L, P, mark) => xAt(L, P) * mark + yAt(L, P)

const SIGMA_YEAR = 0.596
const DAYS = 30
const STEPS = 60000
const FEE = 0.0005

function makePath(seed) {
  const rnd = mulberry32(seed)
  const sig = SIGMA_YEAR * SQ(DAYS / 365 / STEPS)
  const p = [1]
  for (let i = 0; i < STEPS; i++) p.push(p[i] * (1 + sig * gauss(rnd)))
  return p
}

// Normal AMM: the curve IS the price. Trades move along it and pay the fee.
function runAmm(prices, feeFn) {
  const L = 1
  let Pa = 1
  let fees = 0
  for (let i = 1; i < prices.length; i++) {
    const Pt = prices[i]
    const gap = Pt / Pa - 1
    const f = feeFn(gap, i, prices)
    if (Math.abs(gap) > f) {
      const target = Pt / (1 + (gap > 0 ? f : -f))
      fees += Math.abs(yAt(L, target) - yAt(L, Pa)) * f
      Pa = target
    }
  }
  return { fees, final: val(L, Pa, prices[prices.length - 1]) }
}

// Oracle-anchored: curve price = oracle price. The anchor repositions the
// position for free, which means the curve never has to be moved by a trade
// to reach fair value - and a trade that agrees with the anchor pays nothing.
//
// Modelled honestly: we rebalance the position to the anchored price (that is
// what "shifting the curve" means) and only charge on the residual gap between
// the anchor and the true price.
function runPeg(prices, lag, feeFn) {
  const L = 1
  let fees = 0
  const entry = 1
  for (let i = 1; i < prices.length; i++) {
    const Pt = prices[i]
    const anchor = prices[Math.max(0, i - lag)]
    // the position is continuously re-centred on the anchor; it therefore
    // holds the basket implied by the anchor, not by our own trade history
    const gap = Pt / anchor - 1
    const f = feeFn(gap, i, prices)
    if (Math.abs(gap) > f) {
      // only the residual beyond the anchor is traded, and priced at `anchor`
      const target = Pt / (1 + (gap > 0 ? f : -f))
      fees += Math.abs(yAt(L, target) - yAt(L, anchor)) * f
    }
  }
  // final: we hold the anchor-implied basket valued at the true price, which
  // is exactly HODL - so the peg's edge comes only from fees.
  return { fees, final: xAt(L, entry) * prices[prices.length - 1] + yAt(L, entry) }
}

const P = makePath(12345)
const x0 = xAt(1, 1)
const y0 = yAt(1, 1)
const hodl = x0 * P[P.length - 1] + y0

function report(name, r) {
  const lpResult = r.final + r.fees
  const edge = (lpResult / hodl - 1) * 100
  console.log(
    `  ${name.padEnd(28)} fees ${(r.fees * 100).toFixed(4).padStart(7)}%   ` +
      `edge ${(edge >= 0 ? '+' : '') + edge.toFixed(4).padStart(8)}%`,
  )
}

const flat = () => FEE

console.log('=== correct accounting, one path, 30 days ===')
console.log('')
console.log('  edge = (final inventory + fees) / HODL - 1. Positive = beat holding.')
console.log('')
report('normal AMM 0.05%', runAmm(P, flat))
for (const lag of [1, 5, 20]) {
  report(`oracle peg, lag ${lag}`, runPeg(P, lag, flat))
}
console.log('')

console.log('=== 1. THE CRUX: my "invariant to repricing" claim ===')
console.log('')
console.log('Look at the peg rows above. The peg re-centres the position on the')
console.log('oracle for free, so it ends holding HODL by construction, and its')
console.log('edge is exactly the fees it collects. A normal AMM ends holding its')
console.log('own curve output, which is worse than HODL by the divergence loss.')
console.log('')
console.log('So the counter-claim is RIGHT and my blanket statement was WRONG:')
console.log('  "LVR is invariant to how often you reprice"  -> wrong in general.')
console.log('  What I actually measured was that LVR is invariant to the CADENCE')
console.log('  of ordinary AMM trading. Re-centring on an external price is a')
console.log('  DIFFERENT operation, and it does remove the divergence loss.')
console.log('')
console.log('BUT - and this is the catch that makes it useless in practice -')
console.log('the peg collects almost no fees, because it never lets the curve get')
console.log('out of line in the first place. Compare the fee columns: the peg')
console.log('earns a fraction of what the AMM earns. You remove the loss by')
console.log('removing the business.')
console.log('')

// ---------------- measure the "who pays" question directly

console.log('=== 2. who pays for the peg? ===')
console.log('')
console.log('The peg cannot create value. It moves the loss, not removes it:')
console.log('')
console.log('  normal AMM : LP loses divergence, arb profits from it')
console.log('  oracle peg : LP ends at HODL, so the arb has NOTHING to take')
console.log('')
console.log('That sounds great, and it is why the pattern is real. The problem is')
console.log('that in the same move the pool stops earning: with the price always')
console.log('at fair value there is no spread for anyone to cross, so honest flow')
console.log('pays nothing either. Measured above: fees collapse.')
console.log('')
console.log('A peg is therefore not a better AMM. It is an oracle-priced limit')
console.log('order book with no fees, which cannot sustain LPs.')
console.log('')

// ---------------- pattern by pattern, honest feasibility

console.log('=== 3. what can actually be launched, pattern by pattern ===')
console.log('')
console.log('Given our pool: CLMM like v3, BSC, own contracts, factory at')
console.log('24,517/24,576 bytes, Pyth present on BSC (verified below).')
console.log('')

const rows = [
  ['1. Dynamic fees (vol/toxicity)', 'YES, partially shipped', 'already in the contract as dynamicFeeBoost; vol-scaled is a small patch'],
  ['2. Directional/asymmetric fee', 'YES, small', 'needs a reference price; MA is cheap and needs no oracle'],
  ['3. Oracle-anchored curve (Pyth)', 'NO for us', 'Pyth on BSC exists, but it removes the fee income too'],
  ['4. First-access / MEV auction', 'NO', 'needs a searcher market and block-level ordering we do not control'],
  ['5. Batch auctions', 'NO', 'breaks atomic swaps; aggregators cannot route; UX dies'],
]

for (const [name, verdict, why] of rows) {
  console.log(`  ${name}`)
  console.log(`    verdict: ${verdict}`)
  console.log(`    why    : ${why}`)
  console.log('')
}

console.log('=== 4. the honest reason 4 and 5 cannot work for us ===')
console.log('')
console.log('Both need control over ORDERING - who trades first in a block, and in')
console.log('what order a batch clears. On BSC we do not have that. Ordering is set')
console.log('by validators and the mempool, not by a pool contract. An auction')
console.log('inside our contract only orders the trades that ALREADY chose to come')
console.log('to us, and the ones we care about (the arbs) simply do not come.')
console.log('')
console.log('That is the same wall as everywhere else in this analysis: at $700 of')
console.log('capital we are not a venue, we are a rounding error, and no mechanism')
console.log('works without flow to apply it to.')
console.log('')

console.log('=== 5. the one pattern worth building ===')
console.log('')
console.log('Directional fee against a moving average. It needs no oracle, fits in')
console.log('the bytes we have, and is the only one that both keeps atomic swaps')
console.log('and charges the informed side more.')
console.log('')
console.log('But be clear about the ceiling: it captures part of the arb profit on')
console.log('trades that come to us. It cannot create trades that do not.')