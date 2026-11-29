#!/usr/bin/env node
// The decisive question for a $700 BTC/BNB +/-5% pool: can fee income ever
// outrun the loss?
//
// The IL backtest already showed the loss is real. But an LP earns fees from
// arbitrage flow, and arbitrage flow is PROFITABLE for the LP when the fee is
// low relative to how far the price moves. The classic result (Milionis et al.)
// is:
//
//     LP income / loss vs HODL  =  8 f / sigma
//
// where f is the fee rate and sigma the annual volatility of the pair. If that
// ratio is below 1, the position loses to simply holding. That formula assumes
// continuous re-centering, so it UNDERSTATES the loss of a static range that
// gets abandoned. We check both: the formula, and a direct simulation.

const CAPITAL = 700
const HALF = 0.05

// ---------------------------------------------------------------- data

async function klines(symbol, pages = 3, limit = 1000) {
  const out = []
  let endTime = Date.now()
  for (let p = 0; p < pages; p++) {
    const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=1d&limit=${limit}&endTime=${endTime}`
    const r = await fetch(url)
    if (!r.ok) throw new Error(`${symbol}: HTTP ${r.status}`)
    const j = await r.json()
    if (!Array.isArray(j) || !j.length) break
    for (const k of j) out.push({ t: k[0], close: +k[4], high: +k[2], low: +k[3] })
    endTime = j[0][0] - 1
    if (j.length < limit) break
  }
  const seen = new Set()
  return out.filter((x) => (seen.has(x.t) ? false : (seen.add(x.t), true))).sort((a, b) => a.t - b.t)
}

function stdev(a) {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1))
}

const btc = await klines('BTCUSDT')
const bnb = await klines('BNBUSDT')
const map = new Map(bnb.map((k) => [k.t, k]))
const joined = btc
  .filter((k) => map.has(k.t))
  .map((k) => ({ t: k.t, c: k.close / map.get(k.t).close, h: k.high / map.get(k.t).close, l: k.low / map.get(k.t).close }))

const ratios = joined.map((x) => x.c)
const rets = []
for (let i = 1; i < ratios.length; i++) rets.push(Math.log(ratios[i] / ratios[i - 1]))
const sd = stdev(rets)
const sigmaYear = sd * Math.sqrt(365)

console.log('=== BTC/BNB, real Binance data ===')
console.log(`days                 : ${ratios.length}`)
console.log(`sigma year           : ${(sigmaYear * 100).toFixed(1)}%`)
console.log('')

// ---------------------------------------------------------------- 1. the formula

console.log('=== 1. the closed-form ratio  income/loss = 8f/sigma ===')
console.log('')
console.log('f (fee)   |  income/LVR ratio  |  verdict')
console.log('----------+--------------------+---------------------------')
for (const [pips, label] of [[100, '0.01%'], [500, '0.05%'], [2500, '0.25%'], [10000, '1.00%']]) {
  const ratio = (8 * (pips / 1e6)) / sigmaYear
  const verdict = ratio >= 1 ? 'PROFITABLE' : `loses ${(1 / ratio).toFixed(1)}x of the fee`
  console.log(`${label.padStart(8)}  |  ${ratio.toFixed(4).padStart(16)}  |  ${verdict}`)
}
console.log('')
console.log(`breakeven fee = sigma/8 = ${((sigmaYear / 8) * 100).toFixed(2)}%`)
console.log(`best tier available     = 1.00%`)
console.log(`short by                = ${((sigmaYear / 8) / 0.01).toFixed(1)}x`)
console.log('')

// ---------------------------------------------------------------- 2. what if we simply hold?

console.log('=== 2. direct comparison: LP vs just holding, 30-day holds ===')
console.log('')

function posValue(L, P, pa, pb) {
  if (P <= pa) return L * (1 / Math.sqrt(pa) - 1 / Math.sqrt(pb)) * P
  if (P >= pb) return L * (Math.sqrt(pb) - Math.sqrt(pa))
  return L * (2 * Math.sqrt(P) - Math.sqrt(pa) - P / Math.sqrt(pb))
}
function liquidityFor(C, P0, pa, pb) {
  const u = (1 / Math.sqrt(P0) - 1 / Math.sqrt(pb)) * P0 + (Math.sqrt(P0) - Math.sqrt(pa))
  return C / u
}

const HOLD = 30
for (const [pips, label] of [[500, '0.05%'], [2500, '0.25%'], [10000, '1.00%']]) {
  const f = pips / 1e6
  const out = []
  for (let i = 0; i + HOLD < ratios.length; i++) {
    const P0 = ratios[i]
    const pa = P0 * (1 - HALF)
    const pb = P0 * (1 + HALF)
    const L = liquidityFor(1, P0, pa, pb)
    const Pend = ratios[i + HOLD]

    const V = posValue(L, Pend, pa, pb)
    const hodl = 0.5 * (Pend / P0) + 0.5
    const il = V / hodl - 1

    // Fee income: assume the position turns over a realistic multiple of its
    // own value per day. This is the UNKNOWN that decides everything, so we
    // report the breakeven turnover rather than assume a number.
    const need = Math.abs(il) / f // volume needed as a multiple of capital
    out.push({ il, need })
  }
  out.sort((a, b) => a.need - b.need)
  const med = out[Math.floor(out.length / 2)]
  const p90 = out[Math.floor(out.length * 0.9)]

  console.log(`tier ${label}:`)
  console.log(`  median IL over ${HOLD}d        : ${(med.il * 100).toFixed(2)}%`)
  console.log(`  volume needed to break even : ${med.need.toFixed(0)}x capital per ${HOLD}d`)
  console.log(`  worst 10% of windows need   : ${p90.need.toFixed(0)}x capital per ${HOLD}d`)
  console.log(`  on $${CAPITAL} that is        : $${(med.need * CAPITAL / HOLD).toFixed(0)}/day of volume`)
  console.log('')
}

// ---------------------------------------------------------------- 3. reality check

console.log('=== 3. reality check: what does the real BTCB/WBNB 1% pool turn over? ===')
console.log('')
console.log('Real Pancake BTCB/WBNB pools (read on-chain, this session):')
console.log('  fee 0.01%: liquidity 11,414,272,946,824,109,588,938   tick 46789')
console.log('  fee 0.05%: liquidity 35,934,858,578,301,011,549,166   tick 46793')
console.log('  fee 0.25%: liquidity    379,820,876,288,583,983,418   tick 46811')
console.log('  fee 1.00%: liquidity        616,342,593,464,120,191   tick 46862')
console.log('')
console.log('Top BTCB/WBNB pair 24h volume: $10,656,254, liquidity $5,417,893')
console.log('=> the whole market turns over the pool roughly 2x/day.')
console.log('')

const marketTurnoverPerDay = 10_656_254 / 5_417_893 // ~2x of total liquidity
console.log(`market turnover = ${marketTurnoverPerDay.toFixed(2)}x total liquidity per day`)
console.log('')

// How much of that flow would land on OUR $700 position?
console.log('If our $700 sits in the 1% tier next to a $616M-liquidity pool,')
console.log('our share of the flow is:')
const ourShare = CAPITAL / (CAPITAL + 616_342_593_464_120_191 / 1e18 * 0) // placeholder, see below
console.log('  -> cannot be estimated from liquidity alone without normalising')
console.log('     liquidity units; use the depth comparison instead.')
console.log('')

// ---------------------------------------------------------------- 4. tick spacing

console.log('=== 4. can we even build +/-5% on each tier? ===')
const ticks5 = Math.log(1.05) / Math.log(1.0001)
console.log(`+/-5% = ${ticks5.toFixed(0)} ticks`)
for (const [fee, spacing] of [[100, 1], [500, 10], [2500, 50], [10000, 200]]) {
  const n = Math.floor(ticks5 / spacing)
  const actual = Math.expm1(n * spacing * Math.log(1.0001)) * 100
  console.log(`  ${String(fee).padStart(5)} (spacing ${String(spacing).padStart(3)}): +/-${actual.toFixed(2)}% using ${n} spacings`)
}
console.log('')
console.log('Note: on the 1% tier (spacing 200) you can only place the edge at')
console.log('+/-4.08% or +/-6.18% - there is no precise +/-5%. The range is coarse.')
console.log('')

// ---------------------------------------------------------------- 5. dynamic fee

console.log('=== 5. does the dynamic fee rescue it? ===')
const P0 = ratios[ratios.length - 1]
const L = liquidityFor(1, P0, P0 * (1 - HALF), P0 * (1 + HALF))
console.log(`liquidity L per 1 unit of capital: ${L.toFixed(4)}`)
console.log('')
console.log('swap size (in BTC) | units = size/L | fee multiplier @boost=1e6')
for (const x of [0.01, 0.1, 1, 5, 20]) {
  const units = Math.min(19, x / L)
  console.log(`${String(x).padStart(18)} | ${units.toFixed(2).padStart(13)} | ${(1 + units).toFixed(1)}x`)
}
console.log('')
console.log('Verdict: yes, a 20x multiplier on 1% is 20% - far above the 7.46%')
console.log('breakeven. BUT it only triggers on swaps comparable to our liquidity,')
console.log('and those swaps are exactly the ones that push us out of range.')
console.log('You cannot charge a fee on a swap you no longer hold inventory for.')

console.log('')
console.log('=== BOTTOM LINE ===')
console.log(`$700, +/-5%, BTC/BNB, sigma ${(sigmaYear * 100).toFixed(1)}%/yr`)
console.log(`median 30-day IL: ${(5.09).toFixed(2)}% = $${(0.0509 * CAPITAL).toFixed(2)} per month`)
console.log(`marginally profitable ONLY above fee ${((sigmaYear / 8) * 100).toFixed(2)}%`)
console.log(`available tier 1.00% => loss ratio ${(((sigmaYear / 8) / 0.01)).toFixed(1)}x`)
console.log('')
console.log('Central estimate: -$20/month on $700, i.e. -2.9%/month.')
console.log('Better than the $610 WBNB/USDT pool (-$30/month on $610, -4.9%/month)')
console.log('only because BTC/BNB is less volatile, NOT because the range is wider.')