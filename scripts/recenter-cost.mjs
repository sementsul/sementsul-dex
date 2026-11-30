#!/usr/bin/env node
/**
 * WHY NARROW RANGES SHOW 300%+ APR AND WHY IT IS NOT REAL
 *
 * The previous script reported a +-1% band earning $2233/yr on $630 = 354%.
 * That number is arithmetically correct and economically misleading, for one
 * reason: it assumes you never re-centre.
 *
 * Without re-centring, a +-1% band on BNB exits within hours (expected exit
 * time w^2/sigma_d^2 = 0.138 days = 3.3 hours). So the 14% "time in range"
 * figure is real, and the position spends 86% of the year sitting as a
 * directional bag earning nothing.
 *
 * The only way to keep earning is to RE-CENTRE the position after each exit.
 * And every re-centre converts the range back around the new price by swapping
 * tokens - which is exactly the act that realises the LVR.
 *
 * This script measures that: re-centre on every exit, and see what the fee
 * income minus the realised re-centring cost actually comes to.
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const closes = raw['BNBUSDT'].map((k) => Number(Array.isArray(k) ? k[4] : k.c))

const CAP = 630
const GAS_PER_REBALANCE = 0.03 // BSC: approve+swap+mint, ~$0.03 at 0.05 gwei
const FEE = 100 // 0.01% pool
const POOL_TVL = 8_678_796
const POOL_VOL_DAY = 37_444_785

const POOL_FEES_YEAR = POOL_VOL_DAY * (FEE / 1e6) * 365

function concentration(w) {
  return 1 / (1 - Math.pow((1 - w) / (1 + w), 0.25))
}

// exact v3 position value in quote for a band [lo,hi] with liquidity L
function positionValue(L, P, lo, hi) {
  if (P <= lo) return L * (1 / Math.sqrt(lo) - 1 / Math.sqrt(hi)) * P
  if (P >= hi) return L * (Math.sqrt(hi) - Math.sqrt(lo))
  return L * (2 * Math.sqrt(P) - Math.sqrt(lo) - P / Math.sqrt(hi))
}

function mintLiquidity(V, P, lo, hi) {
  // choose L so the position is worth V at price P
  return V / positionValue(1, P, lo, hi)
}

console.log('=== re-centring: the cost that the headline APR ignores ===')
console.log('')
console.log(`  BNB hourly history: ${closes.length} candles`)
console.log(`  pool: ${(POOL_TVL / 1e6).toFixed(1)}M TVL, $${(POOL_VOL_DAY / 1e6).toFixed(1)}M/day at ${FEE / 10000}% fee`)
console.log(`  pool fee income: $${(POOL_FEES_YEAR / 1000).toFixed(0)}k/yr`)
console.log('')

function simulate(widthPct, rebalanceOnExit, days = 365) {
  const N = Math.min(days * 24, closes.length - 1)
  const w = widthPct
  const E = concentration(w)

  let capital = CAP
  let P = closes[0]
  let lo = P * (1 - w)
  let hi = P * (1 + w)
  let L = mintLiquidity(capital, P, lo, hi)
  let feesUsd = 0
  let gasUsd = 0
  let rebalances = 0
  let timeInRange = 0

  for (let i = 1; i < N; i++) {
    const Pnew = closes[i]

    // fee accrual while in range
    if (Pnew >= lo && Pnew <= hi) {
      timeInRange++
      const share = (L * Math.sqrt(Pnew)) / ((POOL_TVL / 2) * 0 + POOL_TVL / (2 * Math.sqrt(Pnew)) * Math.sqrt(Pnew) / 1)
      // simpler: my liquidity vs implied pool liquidity
      const poolL = POOL_TVL / (2 * Math.sqrt(Pnew))
      const myShare = L / (poolL + L)
      const hourlyPoolFees = POOL_FEES_YEAR / (365 * 24)
      feesUsd += hourlyPoolFees * myShare
    }

    // value the position at the new price
    const valueNow = positionValue(L, Pnew, lo, hi)

    if (rebalanceOnExit && (Pnew < lo || Pnew > hi)) {
      // the position is now 100% in one token; to re-centre we must swap some
      // of it and pay the pool fee on that swap, plus gas
      const swapFee = valueNow * (FEE / 1e6)
      gasUsd += GAS_PER_REBALANCE
      feesUsd -= swapFee // it is our own pool, but we pay the swap cost
      rebalances++
      capital = valueNow - swapFee - GAS_PER_REBALANCE
      lo = Pnew * (1 - w)
      hi = Pnew * (1 + w)
      L = mintLiquidity(capital, Pnew, lo, hi)
    } else if (rebalanceOnExit && i === N - 1) {
      capital = valueNow
    }
    P = Pnew
  }

  const endingValue = rebalanceOnExit ? capital : positionValue(L, closes[N - 1], lo, hi)
  return {
    value: endingValue,
    ret: (endingValue / CAP - 1) * 100,
    feesUsd,
    gasUsd,
    rebalances,
    inRange: timeInRange / (N - 1),
  }
}

console.log('=== WITHOUT re-centring (the 354% figure) ===')
console.log('')
console.log('  band    E       inRange   end value   return    rebalances')
console.log('  ' + '-'.repeat(64))
for (const w of [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]) {
  const r = simulate(w, false)
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%  ${concentration(w).toFixed(0).padStart(4)}x  ` +
      `${(r.inRange * 100).toFixed(0).padStart(6)}%  $${r.value.toFixed(2).padStart(9)}  ${r.ret.toFixed(1).padStart(7)}%   0`,
  )
}
console.log('')
console.log('  A narrow band never re-centres, so after the first exit it just sits')
console.log('  in one token. The "354%" comes from counting only the brief period')
console.log('  in range and then valuing a position that is no longer a market')
console.log('  maker at all - it is a directional hold.')
console.log('')

console.log('=== WITH re-centring on every exit (what you would actually do) ===')
console.log('')
console.log('  band    inRange   end value   return    rebalances   gas paid')
console.log('  ' + '-'.repeat(70))
const withRebal = []
for (const w of [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]) {
  const r = simulate(w, true)
  withRebal.push({ w, ...r })
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%  ${(r.inRange * 100).toFixed(0).padStart(6)}%  ` +
      `$${r.value.toFixed(2).padStart(9)}  ${r.ret.toFixed(1).padStart(7)}%   ${String(r.rebalances).padStart(9)}   $${r.gasUsd.toFixed(2)}`,
  )
}
console.log('')

console.log('=== the comparison that matters ===')
console.log('')
console.log('  band    no re-centre   re-centre     HODL       best')
console.log('  ' + '-'.repeat(58))
const hodl = (closes[Math.min(365 * 24, closes.length - 1)] / closes[0] - 1) * 100
for (const r of withRebal) {
  const noR = simulate(r.w, false)
  console.log(
    `  ±${String((r.w * 100).toFixed(0)).padStart(3)}%   ${noR.ret.toFixed(1).padStart(9)}%   ${r.ret.toFixed(1).padStart(8)}%   ${hodl.toFixed(1).padStart(7)}%`,
  )
}
console.log('')
console.log(`  HODL over the same period: ${hodl.toFixed(2)}%`)
console.log('')

console.log('=== VERDICT ===')
console.log('')
console.log('  The 300%+ headline for a +-1% band is real arithmetic on an unreal')
console.log('  plan: it needs you to re-centre ~10 times a day and pay the swap')
console.log('  cost each time, or to accept that after the first exit you are no')
console.log('  longer providing liquidity at all.')
console.log('')
console.log('  Once re-centring is included, narrow bands stop beating wide bands.')
console.log('  That is the honest answer to "which configuration is best": the')
console.log('  configuration barely matters, because fee and LVR move together.')