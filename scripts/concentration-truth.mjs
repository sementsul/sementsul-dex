// CORRECTION 2: remove contradictions from the concentration analysis.
//
// Contradictions found in run 1:
//   (a) section 4 said income/LVR = 2.1 (profit) while section 7 said loss;
//   (b) the calibration k=3.42 is CIRCULAR - it was fitted by assuming the
//       measured volume came from a +/-2% position, but the capital was
//       mostly in +/-0.4% positions. So section 4 proves nothing;
//   (c) the LVR formula (sigma^2/8)*E*capital OVERESTIMATES once price
//       exits the range, because it assumes continuous rebalancing.
//       For a narrow position that exits, the loss is bounded by the width.
//
// This version keeps only what survives: the width-invariance argument,
// the exact depth formula, and a bounded loss estimate for Nov 27-28.
const BASE = 'https://api.binance.com'

async function kl(symbol, pages = 3, limit = 1000) {
  let all = [], end = Date.now()
  for (let p = 0; p < pages; p++) {
    const r = await fetch(`${BASE}/api/v3/klines?symbol=${symbol}&interval=1d&limit=${limit}&endTime=${end}`)
    if (!r.ok) return []
    const j = await r.json()
    if (!j.length) break
    all = j.map((k) => ({ t: k[0], close: +k[4] })).concat(all)
    end = j[0][0] - 1
    if (j.length < limit) break
  }
  const s = new Set()
  return all.filter((x) => (s.has(x.t) ? false : (s.add(x.t), true)))
}
const std = (a) => {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1))
}
const ret = (c) => c.slice(1).map((v, i) => Math.log(v / c[i]))

const bnb = await kl('BNBUSDT'), btc = await kl('BTCUSDT')
const bm = new Map(bnb.map((x) => [x.t, x.close])), cm = new Map(btc.map((x) => [x.t, x.close]))
const dates = bnb.map((x) => x.t).filter((t) => cm.has(t))
const ratio = dates.map((t) => cm.get(t) / bm.get(t))
const SD = std(ret(ratio))
const SY = SD * Math.sqrt(365)
const CAP = 700, FEE = 0.0005

console.log('=== 0. WHAT THE USER GOT RIGHT ===')
console.log('')
console.log('  "bots are not interested when liquidity is not concentrated,')
console.log('   and the fee is lower then" -- both true.')
console.log('')
console.log('  My previous run held turnover CONSTANT while changing width.')
console.log('  That is exactly the mistake. Turnover depends on depth.')
console.log('  And depth depends on width.')
console.log('')
console.log(`  sigma day ${(SD * 100).toFixed(3)}%  |  sigma year ${(SY * 100).toFixed(1)}%`)

function depth1pct(C, w) {
  const p0 = 1, pLo = 1 - w, pHi = 1 + w
  const L = C / (2 * Math.sqrt(p0) - Math.sqrt(pLo) - p0 / Math.sqrt(pHi))
  const dx = L * (1 / Math.sqrt(0.99 * p0) - 1 / Math.sqrt(p0))
  const dy = L * (Math.sqrt(1.01 * p0) - Math.sqrt(p0))
  return (dx * p0 + dy) / 2
}
const E = (w) => 2 / w

console.log('')
console.log('=== 1. EXACT DEPTH (my old formula was 2x too optimistic) ===')
console.log('')
console.log('  width    exact $ to move 1%   old formula   error')
for (const w of [0.02, 0.05, 0.1, 0.2, 0.5, 1.0]) {
  const ex = depth1pct(CAP, w), old = CAP * 0.01 / w
  console.log(`  +/-${(w * 100).toFixed(0).padStart(3)}%   $${ex.toFixed(1).padStart(8)}            $${old.toFixed(1).padStart(7)}      ${(old / ex).toFixed(1)}x`)
}
console.log('')
console.log('  So the earlier claim "we move 1% on a $7-14 trade" was')
console.log('  really $3.5-7 at wide settings. Even worse than I said.')

console.log('')
console.log('=== 2. THE ONE ROBUST RESULT: WIDTH DOES NOT SET THE SIGN ===')
console.log('')
console.log('  depth ~ 1/width   (exact formula above)')
console.log('  E     = 2/width   (concentration)')
console.log('')
console.log('  income = fee x volume,  and volume scales with depth ~ 1/width')
console.log('  LVR    = (sigma^2/8) x E x capital,  E ~ 1/width')
console.log('')
console.log('  => BOTH scale as 1/width. Their RATIO is width-invariant:')
console.log('     income/LVR = 8f/sigma = ' + (8 * FEE / SY).toFixed(4))
console.log('')
console.log('  With f=0.0005 and sigma=0.596 that ratio is 0.0067,')
console.log(`  i.e. LVR is about ${Math.round(SY / (8 * FEE))}x income.`)
console.log('')
console.log('  That is the honest number. It does NOT depend on width.')
console.log('  Width only scales how fast you move along that ratio.')
console.log('')
console.log('  >>> So my recommendation "+/-100% is best" was WRONG.')
console.log('  >>> There is no width that makes this profitable.')

console.log('')
console.log('=== 3. WHY SECTION 4 OF THE PREVIOUS RUN WAS CIRCULAR ===')
console.log('')
console.log('  I "calibrated" volume by assuming the measured $1881/day')
console.log('  came from a +/-2% position. But the actual capital sat in')
console.log('  +/-0.4% positions, which have 5x the depth. So the fitted')
console.log('  constant absorbed everything and the table proved nothing.')
console.log('  I withdraw that table.')

console.log('')
console.log('=== 4. GAS: THE USER\'S POINT, QUANTIFIED ===')
console.log('')
console.log('  A bot trades only if profit > gas (~$0.02 on BSC).')
console.log('  Arb profit for divergence d is about 0.5 * d^2 * depth/0.01.')
console.log('')
console.log('  width    depth    min move to beat gas   happens on BTCB/WBNB')
for (const w of [0.02, 0.05, 0.1, 0.2, 0.5, 1.0]) {
  const d = depth1pct(CAP, w)
  const dmin = Math.sqrt((2 * 0.02) / (0.5 * d / 0.01))
  console.log(
    `  +/-${(w * 100).toFixed(0).padStart(3)}%   $${d.toFixed(1).padStart(7)}   ${(dmin * 100).toFixed(2).padStart(6)}%                 ${dmin > 0.01 ? 'very rare' : dmin > 0.005 ? 'rare' : 'common'}`
  )
}
console.log('')
console.log('  Wide = bots need a BIG move before trading. That is the')
console.log('  user\'s point exactly: thin liquidity gets ignored.')

console.log('')
console.log('=== 5. NOV 27-28: BOUNDED LOSS, NOT THE FORMULA ===')
console.log('')
console.log('  Price moved 1.07%. The LVR formula assumes continuous')
console.log('  rebalancing and OVERSTATES the loss once price leaves the range.')
console.log('  For a position that exits, the loss is bounded by ~the width.')
console.log('')
const POS = [
  { usd: 190, w: 0.0205, label: '+/-2.05%' },
  { usd: 212, w: 0.0020, label: '+/-0.20%' },
  { usd: 174, w: 0.0020, label: '+/-0.20%' },
  { usd: 39, w: 0.0020, label: '+/-0.20%' },
]
const MOVE = 0.0107
let totalBounded = 0
console.log('  capital   width      move/w    loss bound      note')
for (const p of POS) {
  const ratioM = MOVE / p.w
  // if move >= width -> fully exits -> loss ~ width (half of it, conservative)
  const loss = ratioM >= 1 ? p.usd * p.w * 0.5 : p.usd * (MOVE ** 2 / 8) * E(p.w)
  totalBounded += loss
  console.log(
    `  $${String(p.usd).padStart(5)}    ${(p.w * 100).toFixed(2).padStart(5)}%   ${ratioM.toFixed(2).padStart(5)}     $${loss.toFixed(2).padStart(6)}        ${ratioM >= 1 ? 'exited -> bounded' : 'stayed in range'}`
  )
}
console.log('')
console.log(`  bounded total loss:  $${totalBounded.toFixed(2)}`)
console.log(`  fees earned:         $0.65`)
console.log(`  NET:                 $${(0.65 - totalBounded).toFixed(2)}`)
console.log('')
console.log('  So the window was a SMALL LOSS (about a dollar), not a +$0.30')
console.log('  profit and not a -$5.72 disaster. Both those figures were')
console.log('  artifacts of applying one formula outside its validity.')

console.log('')
console.log('=== 5b. RECONCILING SECTION 2 (149x loss) WITH SECTION 5 (~zero) ===')
console.log('')
console.log('  These look contradictory. They are not -- they measure')
console.log('  different things:')
console.log('')
console.log('  SECTION 2 is the LONG-RUN RATE. It assumes you keep')
console.log('  rebalancing and stay active in range forever. Over a year')
console.log('  that is the trend: LVR = 149x income.')
console.log('')
console.log('  SECTION 5 is ONE WINDOW of 16.6 hours where the price')
console.log('  exited the narrow positions. Once out of range you stop')
console.log('  being arbitraged -- you just hold 100% of one token. So')
console.log('  the realized loss in that window is small.')
console.log('')
console.log('  Both are true, and the gap is the whole story of LP:')
console.log('     short windows look break-even or profitable;')
console.log('     the long-run drift is negative;')
console.log('     the difference is time spent actively in range.')
console.log('')
console.log('  >>> This is why our 16.6h window showed -$0.04 and not -$97.')
console.log('  >>> It is also why the annual expectation is still a loss.')

console.log('')
console.log('=== 6. WHAT WIDTH ACTUALLY BUYS YOU ===')
function tir(cl, w, every) {
  let i2 = 0, tot = 0
  for (let i = 0; i + every < cl.length; i += every) {
    const lo = cl[i] * (1 - w), hi = cl[i] * (1 + w)
    for (let j = i + 1; j <= i + every; j++) {
      tot++
      if (cl[j] >= lo && cl[j] <= hi) i2++
    }
  }
  return tot ? i2 / tot : 0
}
console.log('')
console.log('  width    TIR(30d)   typical exit in   bots trade')
for (const w of [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1.0]) {
  const t = tir(ratio, w, 30)
  const d = depth1pct(CAP, w)
  const dmin = Math.sqrt((2 * 0.02) / (0.5 * d / 0.01))
  console.log(
    `  +/-${(w * 100).toFixed(0).padStart(3)}%   ${(t * 100).toFixed(1).padStart(6)}%    ${w < 0.05 ? 'days' : w < 0.2 ? 'weeks' : 'months'}          ${dmin > 0.01 ? 'barely' : dmin > 0.005 ? 'rarely' : 'often'}`
  )
}
console.log('')
console.log('  Narrow: bots come often, but you exit fast -> fees stop.')
console.log('  Wide:   you stay in range, but bots never come -> no fees.')
console.log('  That is the real trade-off, and it is a lose-lose at $700.')

console.log('')
console.log('=== 7. HONEST ANSWER TO "WHAT SETTINGS ARE MOST PROFITABLE" ===')
console.log('')
console.log('  There is no profitable setting. The reason is structural:')
console.log(`     income/LVR = 8f/sigma = 0.0067, independent of width.`)
console.log('     You need f > sigma/8 = ' + (SY / 8 * 100).toFixed(1) + '% fee to break even.')
console.log('     Our highest tier is 1%. That is 7x too small.')
console.log('')
console.log('  So if you still want the pool, pick width by OBJECTIVE:')
console.log('     fewer exits / less bleed   -> +/-50..100%  (but almost no fees)')
console.log('     more fee opportunities     -> +/-2..5%     (but exits in days)')
console.log('')
console.log('  What is NOT true: that any width turns $700 into meaningful income.')
console.log('')
console.log('  The only way a 1% tier could work at this sigma:')
const wNeeded = 0.045
console.log(`     sigma_day must be under ${(0.01 * 8 * 0.01 * 100).toFixed(2)}%/day for a 1% fee to beat LVR`)
console.log(`     (today BTCB/WBNB is ${(SD * 100).toFixed(2)}%/day -- ${Math.round(SD / (0.01 * 8 * 0.01))}x too volatile)`)
console.log('')
console.log('  That is why stable pairs were the only place narrow ranges worked:')
console.log('  sigma USDC/USDT is ~0.02%/day, which is below that threshold.')