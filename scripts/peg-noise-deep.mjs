#!/usr/bin/env node
/**
 * THE ANSWER WAS IN THE OTHER POOL.
 *
 * The 0.01% WBNB/slisBNB pool has observationCardinality = 1 — no history at
 * all. But the 0.05% pool for the SAME PAIR has cardinality 2100, which is a
 * fully populated ring buffer. It tracks the same peg (both sat at tick 378).
 *
 * So I can get the historical tick series from the 0.05% pool and apply it to
 * the 0.01% pool's economics. That is legitimate: the two pools are arbitraged
 * to the same price, which is why both read tick 378.
 *
 * observe(secondsAgos) returns tickCumulatives, whose differences divided by
 * elapsed seconds give the time-weighted average tick over each interval.
 * With 2100 slots I can look back days or weeks depending on write frequency.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 40000, retryCount: 2 }) })
const POOL = '0x9474e972F49605315763c296B122CBB998b615Cf' // 0.05%, cardinality 2100

const ABI = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'function observations(uint256) view returns (uint32 blockTimestamp, int56 tickCumulative, uint160 secondsPerLiquidityCumulativeX128, bool initialized)',
  'function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)',
])

const s0 = await c.readContract({ address: POOL, abi: ABI, functionName: 'slot0' })
const idx = Number(s0[2])
const card = Number(s0[3])
console.log('=== WBNB/slisBNB 0.05% oracle ===')
console.log('')
console.log(`  current tick        ${s0[1]}`)
console.log(`  observationIndex    ${idx}`)
console.log(`  cardinality         ${card}`)
console.log('')

// read all observations to learn the true span and interval spacing
const obs = []
for (let i = 0; i < card; i++) {
  try {
    const o = await c.readContract({ address: POOL, abi: ABI, functionName: 'observations', args: [BigInt(i)] })
    if (o[3]) obs.push({ i, ts: Number(o[0]), cum: BigInt(o[1]) })
  } catch {}
}
obs.sort((a, b) => a.ts - b.ts)
console.log(`  initialized slots   ${obs.length}`)
if (obs.length < 2) {
  console.log('  still no history, aborting')
  process.exit(1)
}
const spanS = obs[obs.length - 1].ts - obs[0].ts
console.log(`  oldest slot         ${new Date(obs[0].ts * 1000).toISOString()}`)
console.log(`  newest slot         ${new Date(obs[obs.length - 1].ts * 1000).toISOString()}`)
console.log(`  span                ${(spanS / 3600).toFixed(1)} hours = ${(spanS / 86400).toFixed(2)} days`)
const gaps = []
for (let i = 1; i < obs.length; i++) gaps.push(obs[i].ts - obs[i - 1].ts)
gaps.sort((a, b) => a - b)
console.log(`  median gap          ${gaps[Math.floor(gaps.length / 2)]} s`)
console.log(`  min / max gap       ${gaps[0]} s / ${gaps[gaps.length - 1]} s`)
console.log('')

console.log('=== TWAP tick per interval ===')
console.log('')
const series = []
for (let i = 1; i < obs.length; i++) {
  const dt = obs[i].ts - obs[i - 1].ts
  if (dt <= 0) continue
  const dcum = obs[i].cum - obs[i - 1].cum
  const avgTick = Number(dcum) / dt
  series.push({ ts: obs[i].ts, dt, avgTick })
}
const ticks = series.map((s) => s.avgTick)
console.log(`  intervals           ${series.length}`)
console.log(`  TWAP tick min/max   ${Math.min(...ticks).toFixed(1)} .. ${Math.max(...ticks).toFixed(1)}`)
console.log(`  TWAP tick span      ${(Math.max(...ticks) - Math.min(...ticks)).toFixed(1)} ticks`)
console.log(`  TWAP price min/max  ${Math.pow(1.0001, Math.min(...ticks)).toFixed(9)} .. ${Math.pow(1.0001, Math.max(...ticks)).toFixed(9)}`)
console.log(`  excursion           ${((Math.pow(1.0001, Math.max(...ticks)) / Math.pow(1.0001, Math.min(...ticks)) - 1) * 100).toFixed(4)}%`)
console.log('')

// convert to log returns and measure volatility
const TICK_LN = Math.log(1.0001)
const rets = []
const dts = []
for (let i = 1; i < series.length; i++) {
  const dtSec = series[i].ts - series[i - 1].ts
  if (dtSec <= 0) continue
  rets.push((series[i].avgTick - series[i - 1].avgTick) * TICK_LN)
  dts.push(dtSec / 86400)
}
const meanDt = dts.reduce((a, b) => a + b, 0) / dts.length
const mean = rets.reduce((a, b) => a + b, 0) / rets.length
const varr = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length
const sdSample = Math.sqrt(varr)
const sdDay = sdSample / Math.sqrt(meanDt)

console.log('=== MEASURED PEG VOLATILITY (this is the number) ===')
console.log('')
console.log(`  returns             ${rets.length}`)
console.log(`  mean interval       ${(meanDt * 24 * 60).toFixed(1)} minutes`)
console.log(`  drift per day       ${(mean / meanDt * 100).toFixed(5)}%   (should be ~+0.0082%/day for 3%/yr)`)
console.log(`  sd per sample       ${(sdSample * 100).toFixed(5)}%`)
console.log(`  sd per DAY          ${(sdDay * 100).toFixed(4)}%`)
console.log(`  sd per year         ${((sdDay * Math.sqrt(365)) * 100).toFixed(2)}%`)
console.log('')

// also: how far from the running mean does it wander (the economically relevant thing)
const prices = series.map((s) => Math.pow(1.0001, s.avgTick))
const maxDev = []
for (let i = 0; i < prices.length; i++) {
  const lo = Math.max(0, i - 100)
  const win = prices.slice(lo, i + 1)
  const m = win.reduce((a, b) => a + b, 0) / win.length
  maxDev.push(Math.abs(prices[i] / m - 1))
}
maxDev.sort((a, b) => a - b)
console.log('=== excursion from a 100-interval moving average ===')
console.log('')
for (const p of [0.5, 0.75, 0.9, 0.95, 0.99]) {
  console.log(`  p${(p * 100).toFixed(0).padStart(2)}  ${(maxDev[Math.floor(maxDev.length * p)] * 100).toFixed(4)}%`)
}
console.log('')

console.log('=== IMPLIED TIME IN RANGE for the 0.01% pool ===')
console.log('')
const LST_DRIFT_DAY = 0.03 / 365
function eExit(w) {
  const mu = LST_DRIFT_DAY
  const s2 = sdDay * sdDay
  if (s2 === 0) return w / mu
  const x = (mu * w) / s2
  return Math.abs(x) < 1e-9 ? (w * w) / s2 : (w / mu) * Math.tanh(x)
}
console.log('  band     E[t] days      TIR      re-centres/yr    gas $/yr')
console.log('  ' + '-'.repeat(62))
for (const w of [0.0001, 0.0002, 0.0005, 0.0009, 0.002, 0.003]) {
  const e = eExit(w)
  const t = e / (e + 0.5)
  console.log(`  ±${(w * 100).toFixed(2).padStart(4)}%  ${e.toFixed(4).padStart(11)}   ${(t * 100).toFixed(1).padStart(5)}%   ${(365 / e).toFixed(0).padStart(13)}   $${((365 / e) * 0.0216).toFixed(0).padStart(8)}`)
}
console.log('')

// final income for +-0.01% with the MEASURED TIR
const CAP = 700
const PX_BNB = 552.86
const SQRT = Math.sqrt
const RATE = 1.0388
function posValue(L, p, lo, hi) {
  if (p <= lo) return L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p
  if (p >= hi) return L * (SQRT(hi) - SQRT(lo))
  return L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi))
}
function ilAtEdge(w) {
  const lo = 1 - w
  const hi = 1 + w
  return 1 - posValue(1, lo, lo, hi) / ((1 - 1 / SQRT(hi)) * lo + (1 - SQRT(lo)))
}
const Lpool = 3.102e21
const capInToken1 = (CAP / PX_BNB) * 1e18

console.log('=== FINAL: ±0.01% on the 0.01% pool, with MEASURED peg noise ===')
console.log('')
const w = 0.0001
const Lmine = capInToken1 / posValue(1, RATE, RATE * (1 - w), RATE * (1 + w))
const share = Lmine / (Lpool + Lmine)
const e = eExit(w)
const t = e / (e + 0.5)
const grossDay = 1.41 * share * t
const ilDay = ((365 / e) * ilAtEdge(w) * CAP) / 365
const gasDay = ((365 / e) * 0.0216) / 365
const netDay = grossDay - ilDay - gasDay

console.log(`  peg sd/day (measured)   ${(sdDay * 100).toFixed(4)}%`)
console.log(`  my share of active L    ${(share * 100).toFixed(2)}%`)
console.log(`  E[time in band]         ${e.toFixed(4)} days = ${(e * 24 * 60).toFixed(0)} minutes`)
console.log(`  TIR                     ${(t * 100).toFixed(1)}%`)
console.log(`  re-centres per year     ${(365 / e).toFixed(0)}`)
console.log('')
console.log(`  gross fees              $${grossDay.toFixed(4)}/day`)
console.log(`  minus IL                $${ilDay.toFixed(4)}/day`)
console.log(`  minus gas               $${gasDay.toFixed(4)}/day`)
console.log(`  NET                     $${netDay.toFixed(4)}/day = $${(netDay * 30).toFixed(2)}/month = $${(netDay * 365).toFixed(0)}/year`)
console.log('')
console.log(`  the earlier CEILING assumed σ=0 and gave $0.7675/day = $23.02/month.`)
console.log(`  with the measured σ it is ${netDay >= 0 ? '$' + (netDay * 30).toFixed(2) + '/month' : 'NEGATIVE'}.`)
console.log('')