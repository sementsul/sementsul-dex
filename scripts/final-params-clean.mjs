// CLEAN FINAL NUMBERS. Fixes the depth display bug (units) in the last run.
const BNB = 542.48
const BTC = 58555
const RATIO = BTC / BNB
const HAVE_WBNB = 1.124646

const t2p = (t) => 1.0001 ** t
const p2t = (p) => Math.log(p) / Math.log(1.0001)

function plan(usd, w) {
  const lo = Math.ceil(p2t(RATIO * (1 - w)) / 10) * 10
  const hi = Math.floor(p2t(RATIO * (1 + w)) / 10) * 10
  const a = t2p(lo), b = t2p(hi)
  const C = usd / BNB // capital in WBNB units
  const L = C / (2 * Math.sqrt(RATIO) - Math.sqrt(a) - RATIO / Math.sqrt(b))
  const x = L * (1 / Math.sqrt(RATIO) - 1 / Math.sqrt(b)) // BTCB
  const y = L * (Math.sqrt(RATIO) - Math.sqrt(a))         // WBNB
  // depth: dollars to move price 1%, averaged both ways
  // dx is in BTCB, dy is in WBNB; convert both to USD
  const dxBtcb = L * (1 / Math.sqrt(RATIO * 0.99) - 1 / Math.sqrt(RATIO))
  const dyWbnb = L * (Math.sqrt(RATIO * 1.01) - Math.sqrt(RATIO))
  const depth = (dxBtcb * BTC + dyWbnb * BNB) / 2
  const minMove = Math.sqrt((2 * 0.02) / (0.5 * depth / 0.01)) // gas break-even move
  return { lo, hi, a, b, x, y, depth, minMove, usdX: x * BTC, usdY: y * BNB }
}

console.log('=== LIVE ===')
console.log(`  BTC $${BTC}  BNB $${BNB.toFixed(2)}  ratio ${RATIO.toFixed(2)} WBNB per BTCB`)
console.log(`  bot wallet: ${HAVE_WBNB} WBNB ($${(HAVE_WBNB * BNB).toFixed(0)}), 0 BTCB`)
console.log('')

console.log('=== WIDTH COMPARISON AT $610 (our real capital) ===')
console.log('')
console.log('  width   ticks            depth/1%   bot needs move   BTCB      WBNB')
for (const w of [0.05, 0.1, 0.2, 0.3, 0.5, 0.9]) {
  const p = plan(610, w)
  console.log(
    `  +/-${(w * 100).toFixed(0).padStart(3)}%  ${String(p.lo).padStart(6)}..${String(p.hi).padStart(6)}   $${p.depth.toFixed(1).padStart(6)}     ${(p.minMove * 100).toFixed(2).padStart(5)}%        ${p.x.toFixed(6)}  ${p.y.toFixed(6)}`
  )
}
console.log('')
console.log('  depth = dollars needed to move price 1% (average of both directions)')
console.log('  bot move = divergence needed for arb profit to beat gas (~$0.02)')

console.log('')
console.log('=== RECOMMENDED: +/-50%, one position ===')
const P = plan(610, 0.5)
console.log('')
console.log(`  wide tick range (tick spacing must divide by 10):`)
console.log(`     tickLower = ${P.lo}   (price ${P.a.toFixed(2)} WBNB/BTCB  = $${(P.a * BNB).toFixed(0)}/BTC)`)
console.log(`     tickUpper = ${P.hi}   (price ${P.b.toFixed(2)} WBNB/BTCB  = $${(P.b * BNB).toFixed(0)}/BTC)`)
console.log('')
console.log(`  deposit:`)
console.log(`     BTCB  ${P.x.toFixed(6)}   ($${P.usdX.toFixed(0)})`)
console.log(`     WBNB  ${P.y.toFixed(6)}   ($${P.usdY.toFixed(0)})`)
console.log(`     total              ($${(P.usdX + P.usdY).toFixed(0)})`)
console.log('')
console.log(`  depth: $${P.depth.toFixed(1)} per 1% move`)
console.log(`  bot break-even move: ${(P.minMove * 100).toFixed(2)}%`)

console.log('')
console.log('=== SWAP TO FUND IT ===')
const sell = HAVE_WBNB - P.y
console.log(`  we hold ${HAVE_WBNB} WBNB, need ${P.y.toFixed(6)} for the position`)
console.log(`  sell ${sell.toFixed(6)} WBNB ($${(sell * BNB).toFixed(0)}) -> receive ~${P.x.toFixed(6)} BTCB`)
console.log(`  keep ${P.y.toFixed(6)} WBNB for the deposit`)
console.log(`  swap fee 0.05% = $${(sell * BNB * 0.0005).toFixed(2)}, slippage on Pancake ~0.01%`)

console.log('')
console.log('=== HONEST EXPECTATION (from the 30-day backtest) ===')
console.log('  mean IL at +/-50%:        -$11.26 per 30 days per $700')
console.log('  scaled to $610:            -$9.81 per 30 days  (~-1.6%/month)')
console.log('  breakeven volume needed:  ~$750/day')
console.log('  our only measured volume: $1,881/day, for 16.6 hours, once')
console.log('')
console.log('  income/IL ratio = 8f/sigma = ' + (8 * 0.0005 / (0.03122 * Math.sqrt(365))).toFixed(4))
console.log('  -> LVR is ~149x income at ANY width. Width is not a lever.')

console.log('')
console.log('=== ALTERNATIVE IF YOU WANT MINIMAL BLEED ===')
console.log('  put only a token amount in, e.g. $100, and treat the pool as')
console.log('  infrastructure rather than an investment:')
const small = plan(100, 0.5)
console.log(`     $100 -> ${small.x.toFixed(6)} BTCB + ${small.y.toFixed(6)} WBNB`)
console.log(`     expected IL cost about $${(100 * 11.26 / 700).toFixed(2)}/month`)
console.log('  that keeps the pool alive and verifiable for ~$2/month.')