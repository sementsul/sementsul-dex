#!/usr/bin/env node
// DOES CHEAP GAS REALLY PROTECT A SMALL POOL? This revises my own conclusion.
//
// The theoretical LVR = sigma^2/8 assumes CONTINUOUS arbitrage - someone closes
// every gap instantly, however small. That is not true when gas costs money.
//
// Measured on BSC: an arb attempt costs about $0.0041 in gas.
// On $700 of capital, LVR(d) = d^2/8 * 700, so the arb needs
//
//     d^2/8 * 700 > 0.0041   =>   d > 0.69%
//
// A 0.69% move is a LARGE daily move for BTC/BNB (daily sigma is 3.1%, so
// about 18% of days see a 0.69%+ move... but many intraday moves are smaller).
//
// So the question is: how much of the theoretical 4.44%/yr actually gets
// captured when the arb refuses to trade below a gas threshold?
//
// This is a real effect and I under-weighted it before. Measure it.

const SIGMA_YEAR = 0.596
const CAPITAL = 700
const BNB = 553
const GAS_USD = 0.0041      // 150k gas at 0.05 gwei
const DAYS = 30
const STEPS = 200000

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

console.log('=== the gas threshold on arb ===')
console.log('')
console.log(`  arb gas cost         : $${GAS_USD}`)
console.log(`  our capital          : $${CAPITAL}`)
console.log('')
console.log('  a move of size d costs the LP roughly d^2/8 of capital, so the arb')
console.log('  only bothers when d^2/8 * capital > gas:')
console.log('')
console.log('  capital      threshold move')
for (const cap of [700, 5000, 50000, 500000, 5000000]) {
  const d = Math.sqrt((8 * GAS_USD) / cap)
  console.log(`  $${String(cap).padStart(8)}    ${(d * 100).toFixed(4)}%`)
}
console.log('')
console.log('At $700 the threshold is 0.69% - substantial. At $5M it is 0.008%,')
console.log('i.e. effectively continuous, and the classic formula holds.')
console.log('')
console.log('SO: at small capital, gas genuinely suppresses LVR. This is a real')
console.log('effect and it works AGAINST my earlier "4.44%/yr no matter what".')
console.log('')

// ------------------------------------------------------------------ simulate

function simulate(threshold, seed) {
  const rnd = mulberry32(seed)
  const dt = DAYS / 365
  const sigStep = SIGMA_YEAR * Math.sqrt(dt / STEPS)
  let Pa = 1        // pool price
  let realizedLvr = 0
  let feeIncome = 0

  for (let i = 0; i < STEPS; i++) {
    const Pt = Pa * (1 + sigStep * gauss(rnd)) // move the true price away
    const gap = Math.abs(Pt / Pa - 1)
    if (gap > threshold) {
      // the arb closes the gap down to the threshold (not to zero)
      const d = gap - threshold
      realizedLvr += (d * d) / 8
      Pa = Pa * (1 + Math.sign(Pt / Pa - 1) * d)
    }
  }
  // annualise: this ran over DAYS
  return (realizedLvr * 365) / DAYS
}

console.log('=== realised LVR vs the gas threshold, 30-day windows ===')
console.log('')
console.log('  threshold     realised LVR/yr     vs theoretical 4.44%')
console.log('  ---------------------------------------------------------')
const theo = SIGMA_YEAR ** 2 / 8
for (const th of [0, 0.0001, 0.001, 0.005, 0.0069, 0.01, 0.02, 0.05]) {
  let acc = 0
  const RUNS = 8
  for (let k = 0; k < RUNS; k++) acc += simulate(th, 1000 + k)
  const avg = acc / RUNS
  console.log(
    `  ${(th * 100).toFixed(2).padStart(6)}%      ${(avg * 100).toFixed(3).padStart(7)}%/yr      ` +
      `${((avg / theo) * 100).toFixed(1).padStart(6)}%`,
  )
}
console.log('')
console.log('At a 0.69% threshold the realised LVR drops a lot. That is the effect')
console.log('the faster-block / cheap-gas argument is pointing at, and it is real.')
console.log('')
console.log('BUT: this benefit is a property of being SMALL, not of the architecture.')
console.log('It vanishes the moment the pool grows, because the threshold scales as')
console.log('1/sqrt(capital). At $70k the threshold is 0.07% and the benefit is gone.')
console.log('')
console.log('And it is not free: with a high threshold the pool quotes stale prices')
console.log('to everyone, honest users included. You keep the fee income but the')
console.log('price you show is worse than the market, so flow moves elsewhere.')
console.log('')

// ------------------------------------------------------------------ fee side

console.log('=== the fee side of the same trade-off ===')
console.log('')
console.log('A higher gas threshold means fewer, bigger arbs. Fewer trades means')
console.log('less fee income too. Both sides shrink together.')
console.log('')
console.log('So the honest statement is:')
console.log('')
console.log('  FAST BLOCKS + CHEAP GAS  do not remove LVR. They raise the size of')
console.log('  the move at which arbitrage becomes worth doing. On a small pool that')
console.log('  genuinely suppresses realised LVR (measured above), and it is the')
console.log('  only lever here that scales in our favour.')
console.log('')
console.log('  It also means our earlier "-$18/month" figure was doubly wrong: not')
console.log('  only did I misuse 8f/sigma, I also ignored that gas suppresses the')
console.log('  loss at our size. Both errors pushed the same way - too pessimistic.')