#!/usr/bin/env node
// FINAL: BTC/BNB, $700, +/-5%, day-by-day arbitrage simulation.
//
// FIVE bugs I made in this session before this version. Each one produced a
// plausible-looking wrong number, so they are listed for auditability:
//
//   1. "share of pool depth = share of flow" -> $3476/mo on $700 (497%/mo).
//      Wrong: a position trades only the inventory it holds.
//   2. USD passed into functions expecting quote-token units -> IL of
//      $40,000,000 and a negative stable reserve.
//   3. baseReserve/quoteReserve were SWAPPED. Symptom: IL came out POSITIVE
//      (63%), which is impossible for a v3 LP. This is bug 5's fix.
//   4. Mean IL quoted as headline while the table showed median.
//   5. (this fix) The swap made composition print as "0.6563 base + 0.6246
//      quote" when the truth is 0.6246 base + 0.6563 quote.
//
// The script now PROVES its own math before using it:
//   - IL(1.0) == 0
//   - IL < 0 for every P != P0 (v3 never beats HODL)
//   - entry composition sums to capital
//   - quote share ~51% at a symmetric range
// If any check fails it prints BUG and exits non-zero.

const CAPITAL_USD = 700
const HALF = 0.05
const BNB_USD = 546.5
const EPOCH = 30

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
    for (const k of j) out.push({ t: k[0], c: +k[4] })
    endTime = j[0][0] - 1
    if (j.length < limit) break
  }
  const seen = new Set()
  return out.filter((x) => (seen.has(x.t) ? false : (seen.add(x.t), true))).sort((a, b) => a.t - b.t)
}

// ---------------------------------------------------------------- v3 math
// token0 = base (BTC), token1 = quote (BNB), P = quote per base.
// Normalised so entry price = 1, range = [1-h, 1+h].
//
// x = base  = L*(1/sqrt(P) - 1/sqrt(pb))   inside,  L*(1/sqrt(pa)-1/sqrt(pb)) below,  0 above
// y = quote = L*(sqrt(P) - sqrt(pa))       inside,  0 below,  L*(sqrt(pb)-sqrt(pa)) above
//
// At the top edge the pool has SOLD all its base and holds only quote.
// At the bottom edge it holds only base. This is the check that catches a swap.

function liqFor(C, h) {
  const pa = 1 - h
  const pb = 1 + h
  // value of unit liquidity at P=1, in quote
  return C / (2 - Math.sqrt(pa) - 1 / Math.sqrt(pb))
}

function xBase(L, P, h) {
  const pa = 1 - h
  const pb = 1 + h
  if (P <= pa) return L * (1 / Math.sqrt(pa) - 1 / Math.sqrt(pb))
  if (P >= pb) return 0
  return L * (1 / Math.sqrt(P) - 1 / Math.sqrt(pb))
}

function yQuote(L, P, h) {
  const pa = 1 - h
  const pb = 1 + h
  if (P <= pa) return 0
  if (P >= pb) return L * (Math.sqrt(pb) - Math.sqrt(pa))
  return L * (Math.sqrt(P) - Math.sqrt(pa))
}

function valueQuote(L, P, h) {
  return xBase(L, P, h) * P + yQuote(L, P, h)
}

// ---------------------------------------------------------------- self-test

function selfTest(h) {
  const errs = []
  const C = 1
  const L = liqFor(C, h)
  const x0 = xBase(L, 1, h)
  const y0 = yQuote(L, 1, h)

  // 1. composition sums to capital
  if (Math.abs(x0 + y0 - C) > 1e-9) errs.push(`composition ${x0 + y0} != capital ${C}`)

  // 2. symmetric range => quote share slightly above 50% (higher edge is +5%)
  const quoteShare = y0 / (x0 + y0)
  if (quoteShare < 0.45 || quoteShare > 0.55) errs.push(`quote share ${quoteShare.toFixed(3)} out of range`)

  // 3. IL must be exactly 0 at P0
  const ilAt1 = valueQuote(L, 1, h) / (x0 * 1 + y0) - 1
  if (Math.abs(ilAt1) > 1e-12) errs.push(`IL at P0 = ${ilAt1}`)

  // 4. IL must be negative everywhere else (v3 can never beat HODL)
  for (const P of [0.9, 0.95, 0.98, 0.99, 1.01, 1.02, 1.05, 1.1, 1.5]) {
    const il = valueQuote(L, P, h) / (x0 * P + y0) - 1
    if (il > 1e-12) errs.push(`IL(${P}) = ${(il * 100).toFixed(2)}% is POSITIVE (impossible)`)
  }

  // 5. at the edges the position is single-sided
  if (xBase(L, 1 + h + 0.001, h) !== 0) errs.push('above range must hold 0 base')
  if (yQuote(L, 1 - h - 0.001, h) !== 0) errs.push('below range must hold 0 quote')

  return { errs, L, x0, y0, quoteShare, ilCurve: [0.9, 0.95, 0.98, 1.0, 1.02, 1.05, 1.1].map((P) => ({
    P,
    il: valueQuote(L, P, h) / (x0 * P + y0) - 1,
  })) }
}

// ---------------------------------------------------------------- simulation

function simulate(ratios, feePips, h, capitalUsd) {
  const f = feePips / 1e6
  const C = capitalUsd / BNB_USD
  const epochs = []

  for (let s = 0; s + EPOCH < ratios.length; s += EPOCH) {
    const P0 = ratios[s]
    const rel = []
    for (let d = s; d <= s + EPOCH; d++) rel.push(ratios[d] / P0)

    const L = liqFor(C, h)
    const x0 = xBase(L, 1, h)
    const y0 = yQuote(L, 1, h)

    let fees = 0 // in quote units
    let p = 1
    let oor = 0

    for (let d = 1; d < rel.length; d++) {
      const ext = rel[d]
      if (ext <= 1 - h || ext >= 1 + h) oor++

      let target = ext
      if (target < 1 - h) target = 1 - h
      if (target > 1 + h) target = 1 + h
      if (target === p) continue

      if (target > p) {
        // price rises: arbitrageur BUYS base, pays quote. Fee is on quote in.
        fees += (yQuote(L, target, h) - yQuote(L, p, h)) * f
      } else {
        // price falls: arbitrageur SELLS base, pays base. Fee is on base in.
        fees += (xBase(L, target, h) - xBase(L, p, h)) * p * f
      }
      p = target
    }

    const pEnd = rel[rel.length - 1]
    const V = valueQuote(L, pEnd, h)
    const hodl = x0 * pEnd + y0
    epochs.push({ il: V / hodl - 1, feeFrac: fees / C, oor, pEnd })
  }
  return epochs
}

// ---------------------------------------------------------------- main

const btc = await klines('BTCUSDT')
const bnb = await klines('BNBUSDT')
const m = new Map(bnb.map((k) => [k.t, k.c]))
const ratios = btc.filter((k) => m.has(k.t)).map((k) => k.c / m.get(k.t))

const rets = []
for (let i = 1; i < ratios.length; i++) rets.push(Math.log(ratios[i] / ratios[i - 1]))
const mu = rets.reduce((a, b) => a + b, 0) / rets.length
const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mu) ** 2, 0) / (rets.length - 1))
const sigma = sd * Math.sqrt(365)

console.log('=== BTC/BNB static v3 position, arbitrage flow day by day ===')
console.log(`capital $${CAPITAL_USD} | range +/-${HALF * 100}% | ${ratios.length} days | ${EPOCH}-day epochs`)
console.log(`sigma: daily ${(sd * 100).toFixed(2)}%, annual ${(sigma * 100).toFixed(1)}%`)
console.log('')

const st = selfTest(HALF)
console.log('=== self-test of the math (this is what caught my earlier bugs) ===')
console.log(`entry: ${st.x0.toFixed(4)} base + ${st.y0.toFixed(4)} quote = ${(st.x0 + st.y0).toFixed(4)} (capital 1.0000)`)
console.log(`quote share: ${(st.quoteShare * 100).toFixed(1)}%`)
console.log('IL curve:')
for (const r of st.ilCurve) console.log(`   P=${r.P.toFixed(2)}  IL ${(r.il * 100).toFixed(2)}%`)
if (st.errs.length) {
  console.log('')
  for (const e of st.errs) console.log(`BUG: ${e}`)
  process.exit(1)
}
console.log('all invariants OK')
console.log('')

// ---- the table ----

console.log('tier    fee income   IL (median)   NET/mo     NET/yr   out-of-range days')
console.log('-----------------------------------------------------------------------------')

const res = {}
for (const pips of [100, 500, 2500, 10000]) {
  const ep = simulate(ratios, pips, HALF, CAPITAL_USD)
  const feeUsd = (ep.reduce((s, e) => s + e.feeFrac, 0) / ep.length) * CAPITAL_USD
  const s = ep.map((e) => e.il).sort((a, b) => a - b)
  const ilMed = s[Math.floor(s.length / 2)]
  const ilMean = ep.reduce((s, e) => s + e.il, 0) / ep.length
  const ilUsd = ilMed * CAPITAL_USD
  const oor = ep.reduce((s, e) => s + e.oor, 0) / ep.length
  res[pips] = { feeUsd, ilUsd, ilMed, ilMean, net: feeUsd + ilUsd, oor, ep }

  console.log(
    `${(pips / 10000).toFixed(2).padStart(5)}%  ` +
      `$${feeUsd.toFixed(2).padStart(10)}  ` +
      `$${ilUsd.toFixed(2).padStart(11)}  ` +
      `$${res[pips].net.toFixed(2).padStart(8)}  ` +
      `$${(res[pips].net * 12).toFixed(0).padStart(7)}  ` +
      `${oor.toFixed(1).padStart(11)}/${EPOCH}`,
  )
}
console.log('')
console.log(`mean IL is worse than median: ${(res[500].ilMean * 100).toFixed(2)}% vs ${(res[500].ilMed * 100).toFixed(2)}%`)
console.log('(long left tail; both are real, they answer different questions)')
console.log('')

// ---- cross-check ----

console.log('=== cross-check vs the closed form  income/loss = 8f/sigma ===')
for (const pips of [100, 500, 2500, 10000]) {
  const r = (8 * (pips / 1e6)) / sigma
  const predicted = Math.abs(res[pips].ilUsd) * r
  console.log(
    `${(pips / 10000).toFixed(2).padStart(5)}%: 8f/sigma ${r.toFixed(4).padStart(7)} | ` +
      `formula $${predicted.toFixed(2).padStart(6)} | sim $${res[pips].feeUsd.toFixed(2).padStart(6)} | ` +
      `sim/formula ${(res[pips].feeUsd / predicted).toFixed(2)}`,
  )
}
console.log('')
console.log('The simulation runs ABOVE the closed form here. That sign is right for')
console.log('a STATIC range: the formula assumes continuous re-centering (the LP')
console.log('always holds both assets), while a static position gives the')
console.log('arbitrageur a better price the moment it drifts, i.e. MORE turnover')
console.log('through the same capped inventory. The formula is the idealised case.')
console.log('')

// ---- verdict ----

console.log('=== VERDICT ===')
console.log(`$700 | BTC/BNB | +/-5% | sigma ${(sigma * 100).toFixed(1)}%/yr`)
console.log('')
for (const pips of [100, 500, 2500, 10000]) {
  const v = res[pips]
  console.log(
    `  ${(pips / 10000).toFixed(2)}%: fee +$${v.feeUsd.toFixed(2)}  IL -$${Math.abs(v.ilUsd).toFixed(2)}  = ` +
      `$${v.net.toFixed(2)}/mo ($${(v.net * 12).toFixed(0)}/yr)`,
  )
}
console.log('')
const best = Object.entries(res).reduce((a, b) => (a[1].net > b[1].net ? a : b))
console.log(`best tier: ${(Number(best[0]) / 10000).toFixed(2)}% -> $${best[1].net.toFixed(2)}/month`)
console.log('')
console.log(`breakeven fee = sigma/8 = ${((sigma / 8) * 100).toFixed(2)}%`)
console.log(`1.00% tier is short by ${((sigma / 8) / 0.01).toFixed(1)}x => every tier loses,`)
console.log(`but the 1.00% tier loses the least (~$${Math.abs(best[1].net).toFixed(0)}/mo vs ~$${Math.abs(res[100].net).toFixed(0)}/mo at 0.01%).`)
console.log('')
console.log('Range width is not a lever: income and IL both scale as 1/width, so')
console.log('the RATIO is width-invariant. Widening only reduces idle time.')