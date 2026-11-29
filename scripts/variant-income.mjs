// Daily and monthly income for the two variants I proposed.
// Also fixes a coverage error from the previous answer:
//   n rungs, centres spaced by w, each half-width w  =>  covers ±((n+1)/2)*w
//   so 3 x ±5% covers ±10% (NOT ±15%), and 5 x ±5% covers ±15%.
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }) })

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
const P = (await kl('BNBUSDT')).map((x) => x.close)
const LOG = P.slice(1).map((v, i) => Math.log(v / P[i]))
const SD = Math.sqrt(LOG.reduce((s, v) => s + (v - LOG.reduce((a, b) => a + b, 0) / LOG.length) ** 2, 0) / (LOG.length - 1))
const EABS = LOG.reduce((s, v) => s + Math.abs(v), 0) / LOG.length
const PX = P[P.length - 1]
const CAL = 1297 / 2379
const FEE = 0.0005
const CAP = 610
const BNB = PX

console.log('=== INPUTS ===')
console.log(`  WBNB/USDT, ${P.length} days, last $${PX.toFixed(2)}`)
console.log(`  sigma_day ${(SD * 100).toFixed(3)}%   mean |daily move| ${(EABS * 100).toFixed(3)}%`)
console.log(`  calibration ${CAL.toFixed(2)}   fee ${(FEE * 100).toFixed(2)}%   capital $${CAP}`)

function depthPer1pct(C, w) {
  const a = 1 - w, b = 1 + w
  const L = C / (2 - Math.sqrt(a) - 1 / Math.sqrt(b))
  return (L * (1 / Math.sqrt(0.99) - 1) + L * (Math.sqrt(1.01) - 1)) / 2
}
// fraction of days the price sits inside an absolute band [lo,hi] set at entry
function bandTIR(lo, hi) {
  let c = 0, t = 0
  for (let i = 0; i + 30 < P.length; i++) {
    const base = P[i]
    for (let j = i + 1; j <= i + 30; j++) {
      t++
      const rel = P[j] / base
      if (rel >= lo && rel <= hi) c++
    }
  }
  return c / t
}

// ---------- variant definitions ----------
// Each rung: centre offset from entry price, half-width
const V1 = [{ c: 0, w: 0.20 }]
const V2 = [{ c: -0.05, w: 0.05 }, { c: 0, w: 0.05 }, { c: 0.05, w: 0.05 }]

function evalVariant(rungs) {
  const per = CAP / rungs.length
  let depthTotal = 0
  let feesDay = 0
  const rows = []
  for (const r of rungs) {
    const d = depthPer1pct(per, r.w)
    const lo = (1 + r.c) * (1 - r.w)
    const hi = (1 + r.c) * (1 + r.w)
    const t = bandTIR(lo, hi)
    const volDay = d * (EABS * 100) * CAL * t
    const feeDay = volDay * FEE
    depthTotal += d
    feesDay += feeDay
    rows.push({ ...r, d, t, volDay, feeDay, lo, hi })
  }
  const coverLo = Math.min(...rungs.map((r) => (1 + r.c) * (1 - r.w)))
  const coverHi = Math.max(...rungs.map((r) => (1 + r.c) * (1 + r.w)))
  return { rows, depthTotal, feesDay, feesMonth: feesDay * 30, feesYear: feesDay * 365, coverLo, coverHi }
}

// gas: mint on a fresh range ~500k, burn ~200k, at 0.05 gwei
const GWEI = 0.05
const gasMintBnb = 500_000 * GWEI * 1e-9
const gasBurnBnb = 200_000 * GWEI * 1e-9
const rebalCostUsd = (n) => n * (gasMintBnb + gasBurnBnb) * BNB

for (const [name, rungs, rebalDays] of [
  ['V1  one rung ±20%', V1, 7],
  ['V2  three rungs ±5% (centres -5/0/+5)', V2, 3],
]) {
  const e = evalVariant(rungs)
  console.log('')
  console.log('='.repeat(62))
  console.log(`  ${name}`)
  console.log('='.repeat(62))
  console.log('')
  console.log('  rung      band            depth/1%   TIR    vol/day   fee/day')
  for (const r of e.rows) {
    console.log(
      `  centre ${(r.c * 100).toFixed(0).padStart(3)}%  ` +
      `${(r.lo * 100).toFixed(0).padStart(4)}%..${(r.hi * 100).toFixed(0).padStart(4)}%  ` +
      `$${r.d.toFixed(1).padStart(7)}  ${(r.t * 100).toFixed(0).padStart(3)}%  ` +
      `$${r.volDay.toFixed(1).padStart(6)}  $${r.feeDay.toFixed(4).padStart(7)}`
    )
  }
  console.log('')
  console.log(`  total depth        $${e.depthTotal.toFixed(1)} per 1%`)
  console.log(`  covers             ${(e.coverLo * 100).toFixed(0)}% .. +${(e.coverHi * 100).toFixed(0)}%`)
  console.log('')
  console.log('  ---------- INCOME ----------')
  console.log(`  per day            $${e.feesDay.toFixed(4)}`)
  console.log(`  per week           $${(e.feesDay * 7).toFixed(3)}`)
  console.log(`  per month (30d)    $${e.feesMonth.toFixed(2)}`)
  console.log(`  per year           $${e.feesYear.toFixed(2)}`)
  console.log('')
  const rebal = rebalCostUsd(rungs.length) * (30 / rebalDays)
  console.log('  ---------- GAS FOR REPOSITIONING ----------')
  console.log(`  per reposition (${rungs.length} burn + ${rungs.length} mint)  $${rebalCostUsd(rungs.length).toFixed(4)}`)
  console.log(`  every ${rebalDays} days -> ${(30 / rebalDays).toFixed(1)} times/month`)
  console.log(`  gas per month      $${rebal.toFixed(2)}`)
  console.log('')
  console.log(`  ---------- NET AFTER GAS ----------`)
  const net = e.feesMonth - rebal
  console.log(`  $${e.feesMonth.toFixed(2)} - $${rebal.toFixed(2)} = $${net.toFixed(2)}/month`)
  console.log(`  as a yield on $${CAP}: ${(net / CAP * 100).toFixed(2)}%/month, ${(net / CAP * 12 * 100).toFixed(1)}%/year`)
}

// ---------- what capital would be needed for a real income ----------
console.log('')
console.log('='.repeat(62))
console.log('  CAPITAL NEEDED FOR A REAL INCOME (variant 1, ±20%)')
console.log('='.repeat(62))
console.log('')
const e1 = evalVariant(V1)
const perDollarDay = e1.feesDay / CAP
console.log(`  variant 1 earns $${perDollarDay.toFixed(6)} per $1 per day`)
console.log('')
console.log('  target/month   needed capital')
for (const t of [10, 50, 100, 500, 1000]) {
  const need = t / (perDollarDay * 30)
  console.log(`  $${String(t).padStart(6)}          $${Math.round(need).toLocaleString()}`)
}
console.log('')
console.log('  and that ignores the loss side entirely.')
console.log('  measured loss is about $30/month per $610, i.e. $0.049 per $1 per month.')
console.log(`  income is $${(perDollarDay * 30).toFixed(4)} per $1 per month.`)
console.log(`  so income covers ${(perDollarDay * 30 / 0.049 * 100).toFixed(1)}% of the loss, at any size.`)

console.log('')
console.log('='.repeat(62))
console.log('  CORRECTION TO WHAT I TOLD YOU')
console.log('='.repeat(62))
console.log('')
console.log('  I said "three rungs ±5% covers ±15%". That was WRONG.')
console.log('  Centres at -5/0/+5 with half-width 5% cover -10%..+10% = ±10%.')
console.log('')
console.log('  General rule: n rungs, adjacent centres, half-width w')
console.log('     covers ±((n+1)/2) * w')
console.log(`     n=1, w=20%  ->  ±20%   (correct as stated)`)
console.log(`     n=3, w=5%   ->  ±10%   (I said ±15%)`)
console.log(`     n=5, w=5%   ->  ±15%`)
console.log(`     n=3, w=2%   ->  ±4%`)
console.log(`     n=5, w=2%   ->  ±6%`)