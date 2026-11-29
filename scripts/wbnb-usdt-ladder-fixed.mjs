// WBNB/USDT ladder: correct math this time.
//
// BUG I am fixing: my earlier ladder script used
//   L = C / (2 - sqrt(a) - 1/sqrt(b))
// which is only valid when the entry price 1 lies INSIDE [a,b].
// For side rungs (price outside the range) it is plain wrong, which made
// the contiguous ladder look catastrophic. Correct capital->liquidity:
//   price below range (one-sided token0): L = C / (p0*(1/sqrt(a) - 1/sqrt(b)))
//   price above range (one-sided token1): L = C / (sqrt(b) - sqrt(a))
//   price inside range:                   L = C / (2*sqrt(p0) - sqrt(a) - p0/sqrt(b))
import { createPublicClient, http, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }) })

// ---------- data ----------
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
const raw = await kl('BNBUSDT')
const P = raw.map((x) => x.close)
const LOG = P.slice(1).map((v, i) => Math.log(v / P[i]))
const SD = std(LOG)
const EABS = LOG.reduce((s, v) => s + Math.abs(v), 0) / LOG.length
const liveBnb = P[P.length - 1]

console.log('=== WBNB/USDT ===')
console.log(`  days ${P.length}   sigma_day ${(SD * 100).toFixed(3)}%   sigma_yr ${(SD * Math.sqrt(365) * 100).toFixed(1)}%`)
console.log(`  mean |daily move| ${(EABS * 100).toFixed(3)}%`)
console.log(`  last close $${liveBnb.toFixed(2)}`)

// ---------- correct V3 math, price normalised to entry ----------
function liquidityAt(C, p0, a, b) {
  if (p0 < a) return C / (p0 * (1 / Math.sqrt(a) - 1 / Math.sqrt(b)))
  if (p0 > b) return C / (Math.sqrt(b) - Math.sqrt(a))
  return C / (2 * Math.sqrt(p0) - Math.sqrt(a) - p0 / Math.sqrt(b))
}
function amountsAt(L, p, a, b) {
  // Explicit branches. The clamped form I used before
  //   y = L*(sqrt(max(p,a))-sqrt(a))
  // is wrong when p > b: it returns more token1 than the range can hold.
  if (p <= a) return { x: L * (1 / Math.sqrt(a) - 1 / Math.sqrt(b)), y: 0 }
  if (p >= b) return { x: 0, y: L * (Math.sqrt(b) - Math.sqrt(a)) }
  return {
    x: L * (1 / Math.sqrt(p) - 1 / Math.sqrt(b)),
    y: L * (Math.sqrt(p) - Math.sqrt(a)),
  }
}
function valueAt(L, p, a, b) {
  if (p <= a) return L * (1 / Math.sqrt(a) - 1 / Math.sqrt(b)) * p
  if (p >= b) return L * (Math.sqrt(b) - Math.sqrt(a))
  return L * (2 * Math.sqrt(p) - Math.sqrt(a) - p / Math.sqrt(b))
}

// sanity: a rung fully below the price must be 100% token1, fully above 100% token0
{
  const a = 0.90, b = 0.95, C = 100
  const L = liquidityAt(C, 1, a, b)
  const { x, y } = amountsAt(L, 1, a, b)
  console.log('')
  console.log('=== SANITY CHECK (rung 0.90..0.95 with price at 1.00) ===')
  console.log(`  below price -> should be 100% token1: x=${x.toFixed(4)} (y ${(y).toFixed(2)} USD = ${C})`)
  const a2 = 1.05, b2 = 1.10
  const L2 = liquidityAt(C, 1, a2, b2)
  const am2 = amountsAt(L2, 1, a2, b2)
  console.log(`  above price -> should be 100% token0: y=${am2.y.toFixed(4)} (x ${am2.x.toFixed(2)} USD = ${C})`)
}

// ---------- ladder simulation ----------
// rungs: array of {w (half width as fraction), off (centre offset from entry)}
function simulateLadder(series, rungs, totalCapital, recenterDays) {
  const W = 30
  const out = []
  for (let i = 0; i + W < series.length; i++) {
    let fees = 0, posEnd = 0, hodlEnd = 0, deposited = 0
    let capitalLeft = totalCapital
    const epochs = recenterDays === 0 ? 1 : Math.ceil(W / recenterDays)
    const perRung = totalCapital / rungs.length

    for (let e = 0; e < epochs; e++) {
      const s = i + e * (recenterDays || W)
      const en = Math.min(s + (recenterDays || W), i + W)
      if (s >= i + W) break
      const scale = capitalLeft / totalCapital  // carry value forward
      const rungState = []
      for (const r of rungs) {
        const c = perRung * scale
        const a = (1 + r.off) * (1 - r.w)
        const b = (1 + r.off) * (1 + r.w)
        const L = liquidityAt(c, 1, a, b)
        const am = amountsAt(L, 1, a, b)
        deposited += c
        rungState.push({ L, a, b, am })
      }
      let prevP = 1
      for (let j = s + 1; j <= en; j++) {
        const pRel = series[j] / series[s]
        const d = Math.abs(pRel / prevP - 1)
        // total active depth in dollars per 1% at prevP
        let depth = 0
        for (const rs of rungState) {
          if (prevP <= rs.a || prevP >= rs.b) continue
          const down = rs.L * (1 / Math.sqrt(prevP * 0.99) - 1 / Math.sqrt(prevP)) * prevP
          const up = rs.L * (Math.sqrt(prevP * 1.01) - Math.sqrt(prevP)) * prevP
          depth += (down + up) / 2
        }
        fees += depth * d * 100 * 0.0005
        prevP = pRel
      }
      const pEnd = series[en] / series[s]
      let val = 0, hodl = 0
      for (const rs of rungState) {
        val += valueAt(rs.L, pEnd, rs.a, rs.b)
        hodl += rs.am.x * pEnd + rs.am.y
      }
      posEnd += val * (totalCapital / deposited)
      hodlEnd += hodl * (totalCapital / deposited)
      capitalLeft = val / (rungState.reduce((s2, rs) => s2 + valueAt(rs.L, 1, rs.a, rs.b), 0) || 1) * capitalLeft
    }
    out.push({ fees, il: posEnd - hodlEnd, net: fees + posEnd - hodlEnd })
  }
  const mean = (k) => out.reduce((s, v) => s + v[k], 0) / out.length
  const sorted = (k) => out.map((v) => v[k]).sort((a, b) => a - b)
  const ilSorted = sorted('il')
  return {
    fees: mean('fees'),
    il: mean('il'),
    net: mean('net'),
    med: ilSorted[Math.floor(ilSorted.length / 2)],
    p10: ilSorted[Math.floor(ilSorted.length * 0.1)],
    worst: ilSorted[0],
  }
}

// ---------- candidate ladders ----------
const CAP = 610
const DESIGNS = {
  '1 rung ±2%': [{ w: 0.02, off: 0 }],
  '1 rung ±5%': [{ w: 0.05, off: 0 }],
  '1 rung ±10%': [{ w: 0.10, off: 0 }],
  '1 rung ±20%': [{ w: 0.20, off: 0 }],
  '3 rungs ±2% contiguous': [
    { w: 0.02, off: -0.02 }, { w: 0.02, off: 0 }, { w: 0.02, off: 0.02 },
  ],
  '5 rungs ±2% contiguous': [
    { w: 0.02, off: -0.04 }, { w: 0.02, off: -0.02 }, { w: 0.02, off: 0 },
    { w: 0.02, off: 0.02 }, { w: 0.02, off: 0.04 },
  ],
  '3 rungs ±5% contiguous': [
    { w: 0.05, off: -0.05 }, { w: 0.05, off: 0 }, { w: 0.05, off: 0.05 },
  ],
  '5 rungs ±5% contiguous': [
    { w: 0.05, off: -0.10 }, { w: 0.05, off: -0.05 }, { w: 0.05, off: 0 },
    { w: 0.05, off: 0.05 }, { w: 0.05, off: 0.10 },
  ],
  'core+belt ±3/±10': [{ w: 0.03, off: 0 }, { w: 0.10, off: 0 }],
}

console.log('')
console.log('=== STATIC (no repositioning), $610, 30-day windows ===')
console.log('  design                      fees/30d    IL/30d    NET/30d   NET/yr')
const res = {}
for (const [name, rungs] of Object.entries(DESIGNS)) {
  const r = simulateLadder(P, rungs, CAP, 0)
  res[name] = r
  console.log(
    `  ${name.padEnd(26)} $${r.fees.toFixed(2).padStart(7)}  $${r.il.toFixed(2).padStart(8)}  $${r.net.toFixed(2).padStart(8)}  $${(r.net * 12).toFixed(0).padStart(6)}`
  )
}

console.log('')
console.log('=== WITH DAILY REPOSITIONING (the user\'s key point) ===')
console.log('  design                      fees/30d    IL/30d    NET/30d   NET/yr')
const resD = {}
for (const [name, rungs] of Object.entries(DESIGNS)) {
  const r = simulateLadder(P, rungs, CAP, 1)
  resD[name] = r
  console.log(
    `  ${name.padEnd(26)} $${r.fees.toFixed(2).padStart(7)}  $${r.il.toFixed(2).padStart(8)}  $${r.net.toFixed(2).padStart(8)}  $${(r.net * 12).toFixed(0).padStart(6)}`
  )
}

console.log('')
console.log('=== BEST NET FROM THE TABLE ===')
let best = null
for (const [k, v] of Object.entries(resD)) if (!best || v.net > best.net) best = { name: k, ...v }
console.log(`  ${best.name}: NET $${best.net.toFixed(2)}/30d = $${(best.net * 12).toFixed(0)}/yr on $${CAP}`)
console.log(`  that is ${(best.net * 12 / CAP * 100).toFixed(1)}% per year`)

// ---------- what capital gives target yield ----------
console.log('')
console.log('=== CAPITAL NEEDED FOR A TARGET YIELD (best design, scaled) ===')
const dfl = resD[best.name]
const netPerDollar = dfl.net / CAP
console.log(`  best design earns $${netPerDollar.toFixed(4)} per $1 per 30d`)
console.log('')
console.log('  target net/yr    needed capital')
for (const t of [100, 500, 1000, 5000, 10000]) {
  // netPerDollar is per 30d; annual = *12
  const cap = t / (netPerDollar * 12)
  if (netPerDollar >= 0) {
    console.log(`  $${String(t).padStart(6)}/yr       $${Math.round(cap).toLocaleString()}`)
  } else {
    console.log(`  $${String(t).padStart(6)}/yr       IMPOSSIBLE — the design loses money at every size`)
  }
}

console.log('')
console.log('=== WHAT A POSITIVE-YIELD DESIGN WOULD REQUIRE ===')
console.log('  net = fees - IL. fees = depth*TIR*volume*fee. IL grows with depth too.')
console.log('  income/IL = 8f/sigma. For WBNB/USDT sigma_yr = ' + (SD * Math.sqrt(365) * 100).toFixed(1) + '%')
const f = 0.0005
console.log(`  at f=0.05%: 8f/sigma = ${(8 * f / (SD * Math.sqrt(365))).toFixed(4)}`)
console.log(`  income is ${(8 * f / (SD * Math.sqrt(365)) * 100).toFixed(2)}% of the loss`)
const fNeeded = SD * Math.sqrt(365) / 8
console.log(`  to break even you need fee > sigma/8 = ${(fNeeded * 100).toFixed(2)}%`)
console.log(`  our highest tier is 1.00%. Short by ${(fNeeded / 0.01).toFixed(1)}x.`)
console.log('')
console.log('  => no ladder design fixes this. The fee tier is the wall,')
console.log('     and even at 1% it would be ' + (fNeeded / 0.01).toFixed(1) + 'x too small.')