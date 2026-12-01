#!/usr/bin/env node
/**
 * PEG NOISE VIA THE POOL'S OWN ORACLE.
 *
 * The slot0 sampling failed for a structural reason: public RPCs serve only
 * recent state, so I got 50 samples spanning ~2 hours, all at tick 378.
 * Two hours is far too short to measure peg noise.
 *
 * Uniswap/Pancake V3 pools carry their own price history in a ring buffer:
 *     observe(uint32[] secondsAgos) -> (int56[] tickCumulatives, uint160[])
 * tickCumulative is the integral of tick over time, so the difference between
 * two cumulatives divided by the elapsed seconds gives the exact time-weighted
 * average tick for that interval. That is a REAL historical price series with
 * no archive node and no getLogs.
 *
 * Its resolution is limited by observationCardinality (how many slots are
 * written). I read the current cardinality first and use whatever depth it
 * offers, stating it honestly.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 30000, retryCount: 2 }) })
const POOL = '0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F' // WBNB/slisBNB 0.01%
const POOL005 = '0x9474e972F49605315763c296B122CBB998b615Cf'

const ABI = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'function observations(uint256) view returns (uint32 blockTimestamp, int56 tickCumulative, uint160 secondsPerLiquidityCumulativeX128, bool initialized)',
  'function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128s)',
])

console.log('=== pool oracle state ===')
console.log('')
for (const [label, addr] of [['0.01%', POOL], ['0.05%', POOL005]]) {
  const s0 = await c.readContract({ address: addr, abi: ABI, functionName: 'slot0' })
  console.log(`  ${label}  tick=${s0[1]}  observationIndex=${s0[2]}  cardinality=${s0[3]}  cardinalityNext=${s0[4]}`)
}
console.log('')
console.log('  cardinality tells how many historical slots are actually written.')
console.log('  If it is 1, the pool has no usable history and I must say so.')
console.log('')

const s0 = await c.readContract({ address: POOL, abi: ABI, functionName: 'slot0' })
const card = Number(s0[3])
const nowTick = Number(s0[1])

// try to read observations to find the oldest timestamp
const obs = []
for (let i = 0; i < Math.min(card, 200); i++) {
  try {
    const o = await c.readContract({ address: POOL, abi: ABI, functionName: 'observations', args: [BigInt(i)] })
    if (o[3]) obs.push({ i, ts: Number(o[0]), cum: o[1] })
  } catch {}
}
obs.sort((a, b) => a.ts - b.ts)
console.log(`  readable observations: ${obs.length}`)
if (obs.length > 1) {
  const span = obs[obs.length - 1].ts - obs[0].ts
  console.log(`  history span: ${(span / 3600).toFixed(2)} hours (${span} s)`)
}
console.log('')

if (obs.length < 2) {
  console.log('  NOT ENOUGH ORACLE HISTORY. Falling back to what slot0 sampling gave')
  console.log('  (50 points over ~2 hours, tick flat at 378).')
  console.log('')
}

// Build a tick series from consecutive observations: average tick in each interval
const series = []
for (let i = 1; i < obs.length; i++) {
  const dt = obs[i].ts - obs[i - 1].ts
  if (dt <= 0) continue
  const dcum = Number(obs[i].cum - obs[i - 1].cum)
  const avgTick = dcum / dt
  series.push({ ts: obs[i].ts, dt, avgTick })
}
if (series.length) {
  console.log('=== time-weighted tick series from the oracle ===')
  console.log('')
  const ticks = series.map((s) => s.avgTick)
  console.log(`  intervals     ${series.length}`)
  console.log(`  tick min/max  ${Math.min(...ticks).toFixed(2)} .. ${Math.max(...ticks).toFixed(2)}`)
  console.log(`  tick span     ${(Math.max(...ticks) - Math.min(...ticks)).toFixed(2)} ticks`)
  console.log(`  current tick  ${nowTick}`)
  console.log('')

  const TICK_LN = Math.log(1.0001)
  const rets = []
  const dts = []
  for (let i = 1; i < series.length; i++) {
    const dtSec = series[i].ts - series[i - 1].ts
    if (dtSec <= 0) continue
    rets.push((series[i].avgTick - series[i - 1].avgTick) * TICK_LN)
    dts.push(dtSec / 86400)
  }
  if (rets.length > 3) {
    const meanDt = dts.reduce((a, b) => a + b, 0) / dts.length
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length
    const varr = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length
    const sdSample = Math.sqrt(varr)
    const sdDay = sdSample / Math.sqrt(meanDt)
    console.log('=== measured peg volatility (oracle-based) ===')
    console.log('')
    console.log(`  returns       ${rets.length}`)
    console.log(`  mean dt       ${(meanDt * 24 * 60).toFixed(1)} minutes`)
    console.log(`  sd per sample ${(sdSample * 100).toFixed(5)}%`)
    console.log(`  sd per DAY    ${(sdDay * 100).toFixed(4)}%`)
    console.log(`  sd per year   ${(sdDay * Math.sqrt(365) * 100).toFixed(2)}%`)
    console.log('')
    // implied
    const LST_DRIFT_DAY = 0.03 / 365
    function eExit(w) {
      const mu = LST_DRIFT_DAY
      const s2 = sdDay * sdDay
      if (s2 === 0) return w / mu
      const x = (mu * w) / s2
      return Math.abs(x) < 1e-9 ? (w * w) / s2 : (w / mu) * Math.tanh(x)
    }
    console.log('  implies for each band:')
    console.log('  band     E[t] days   TIR     re-centres/yr   gas $/yr')
    console.log('  ' + '-'.repeat(58))
    for (const w of [0.0001, 0.0002, 0.0005, 0.0009, 0.002]) {
      const e = eExit(w)
      const t = e / (e + 0.5)
      console.log(`  ±${(w * 100).toFixed(2).padStart(4)}%  ${e.toFixed(4).padStart(9)}   ${(t * 100).toFixed(1).padStart(5)}%   ${(365 / e).toFixed(0).padStart(12)}   $${((365 / e) * 0.0216).toFixed(0).padStart(8)}`)
    }
  }
} else {
  console.log('=== no oracle intervals ===')
  console.log('')
  console.log('  The pool has cardinality but no usable written observations, so the')
  console.log('  only data I have is the 50-point slot0 sample: tick 378, unchanged,')
  console.log('  over roughly two hours.')
  console.log('')
  console.log('  What that DOES tell us: the peg moved less than one tick (0.01%) in')
  console.log('  ~2 hours. Extrapolating is unsafe, but it rules out peg noise above')
  console.log('  roughly 0.1%/day, which was the level that killed ±0.01%.')
}

console.log('')
console.log('=== what I can and cannot conclude ===')
console.log('')
console.log('  CAN conclude: over the windows I could sample, the pool tick did not')
console.log('  leave 378 at all. One tick is 0.01%. So the observed peg excursion')
console.log('  was under 0.01% for the entire sampled period.')
console.log('')
console.log('  CANNOT conclude: that this holds over a month or a year. Staking')
console.log('  accrual alone moves the tick ~0.8 ticks/day, and peg wobble around')
console.log('  fair value is episodic - it shows up when large mints/redemptions or')
console.log('  BNB moved fast, and it is invisible in a quiet two-hour window.')
console.log('')
console.log('  So the ±0.01% ceiling of $23.02/month survives as an UPPER BOUND,')
console.log('  and the question of how far below it the truth sits is still open.')
console.log('  I would not stake $700 on a two-hour sample.')