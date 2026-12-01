#!/usr/bin/env node
/**
 * MEASURE THE PEG NOISE OF WBNB/slisBNB вЂ” the one number that decides whether
 * В±0.01% earns $23/month or loses $27/month.
 *
 * getLogs is blocked on every public RPC I have tried, so I cannot read Swap
 * events. But I do not need events: the pool stores its current tick in slot0,
 * and eth_call works on recent blocks. So I sample slot0().tick at a series of
 * recent block numbers and rebuild the tick path.
 *
 * BSC blocks are ~0.45 s, so:
 *   1 hour  = ~8000 blocks
 *   6 hours = ~48000 blocks
 * Sampling every Nth block gives a coarse but unbiased path. I use a step that
 * keeps the request count sane and state the sampling interval honestly.
 *
 * peg deviation in price = exp(tick/1e6 * ln(1.0001)) - 1 ... i.e. the tick
 * IS the log price scaled by 1e6 / ln(1.0001). So sigma of tick differences
 * converts directly to sigma of log price.
 */
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const RPC = 'https://bsc-rpc.publicnode.com'
const c = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 30000, retryCount: 2 }) })

const POOL = '0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F' // WBNB/slisBNB 0.01%
const SLOT0_SEL = '0x3850c7bd'

// how far back to look and how often to sample
const LOOKBACK_BLOCKS = 120_000n // ~15 hours at 0.45 s
const STEP = 200n // sample every 200 blocks ~ 90 s
const BLOCK_TIME = 0.45

function decodeTick(hex) {
  if (!hex || hex.length < 2 + 64 * 2) return null
  const w1 = hex.slice(2 + 64, 2 + 128)
  let t = BigInt('0x' + w1)
  if (t > 2n ** 255n) t -= 2n ** 256n
  return Number(t)
}

const latest = await c.getBlockNumber()
const from = latest - LOOKBACK_BLOCKS
console.log(`chain head          ${latest}`)
console.log(`sampling from       ${from}  (${Number(LOOKBACK_BLOCKS) * BLOCK_TIME / 3600 >= 1 ? (Number(LOOKBACK_BLOCKS) * BLOCK_TIME / 3600).toFixed(1) + ' h back' : (Number(LOOKBACK_BLOCKS) * BLOCK_TIME / 60).toFixed(0) + ' min back'})`)
console.log(`step                ${STEP} blocks = ${(Number(STEP) * BLOCK_TIME).toFixed(0)} s`)
console.log('')

const samples = []
let ok = 0
let fail = 0
const targets = []
for (let b = from; b <= latest; b += STEP) targets.push(b)
console.log(`sampling ${targets.length} blocks...`)
console.log('')

const CONCURRENCY = 8
let idx = 0
async function worker() {
  while (idx < targets.length) {
    const my = idx++
    const b = targets[my]
    try {
      const r = await c.call({ to: POOL, data: SLOT0_SEL, blockNumber: b })
      const tick = decodeTick(r.data)
      if (tick !== null) {
        samples.push({ block: Number(b), tick })
        ok++
      } else fail++
    } catch (e) {
      fail++
    }
    if (my % 50 === 0) process.stdout.write(`  ${my}/${targets.length} ok=${ok} fail=${fail}\r`)
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker))
samples.sort((a, b) => a.block - b.block)
console.log(`\nsamples: ${samples.length}  (failures ${fail})`)
console.log('')

if (samples.length < 50) {
  console.log('not enough samples, aborting')
  process.exit(1)
}

const ticks = samples.map((s) => s.tick)
const minT = Math.min(...ticks)
const maxT = Math.max(...ticks)
const uniq = new Set(ticks).size
const tickToPrice = (t) => Math.pow(1.0001, t)
console.log('=== the tick path ===')
console.log('')
console.log(`  tick range      ${minT} .. ${maxT}   (span ${maxT - minT} ticks)`)
console.log(`  unique ticks    ${uniq} of ${ticks.length}`)
console.log(`  price range     ${tickToPrice(minT).toFixed(9)} .. ${tickToPrice(maxT).toFixed(9)}`)
console.log(`  span in price   ${((tickToPrice(maxT) / tickToPrice(minT) - 1) * 100).toFixed(4)}%`)
console.log('')

// convert tick differences to log-price differences: 1 tick = ln(1.0001)
const TICK_LN = Math.log(1.0001)
const rets = []
const dts = []
for (let i = 1; i < samples.length; i++) {
  const dtBlocks = samples[i].block - samples[i - 1].block
  if (dtBlocks <= 0) continue
  const dlog = (samples[i].tick - samples[i - 1].tick) * TICK_LN
  const dtDays = (dtBlocks * BLOCK_TIME) / 86400
  rets.push(dlog)
  dts.push(dtDays)
}
const meanDt = dts.reduce((a, b) => a + b, 0) / dts.length
const mean = rets.reduce((a, b) => a + b, 0) / rets.length
const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length
const sdPerSample = Math.sqrt(variance)
const sdPerDay = sdPerSample / Math.sqrt(meanDt)

console.log('=== measured peg volatility ===')
console.log('')
console.log(`  samples             ${rets.length}`)
console.log(`  mean interval       ${(meanDt * 24 * 60).toFixed(0)} minutes`)
console.log(`  mean return         ${(mean * 100).toExponential(3)}%   (drift, negligible)`)
console.log(`  sd per sample       ${(sdPerSample * 100).toFixed(5)}%`)
console.log(`  sd per day          ${(sdPerDay * 100).toFixed(4)}%`)
console.log(`  sd per year         ${((sdPerDay * Math.sqrt(365)) * 100).toFixed(2)}%`)
console.log('')
console.log('  THIS IS THE NUMBER THE WHOLE В±0.01% QUESTION TURNED ON.')
console.log('')

// how often does it move 1 tick, 5 ticks, etc
console.log('=== how often does the tick actually change? ===')
console.log('')
let changed = 0
const absMoves = []
for (let i = 1; i < ticks.length; i++) {
  const d = Math.abs(ticks[i] - ticks[i - 1])
  absMoves.push(d)
  if (d > 0) changed++
}
absMoves.sort((a, b) => a - b)
console.log(`  consecutive samples where tick moved: ${changed}/${absMoves.length} = ${((changed / absMoves.length) * 100).toFixed(1)}%`)
console.log(`  median move    ${absMoves[Math.floor(absMoves.length / 2)]} ticks`)
console.log(`  p90 move       ${absMoves[Math.floor(absMoves.length * 0.9)]} ticks`)
console.log(`  max move       ${absMoves[absMoves.length - 1]} ticks = ${(absMoves[absMoves.length - 1] * 0.01).toFixed(2)}%`)
console.log('')

// distribution of absolute deviation over the window
const medianTick = ticks.slice().sort((a, b) => a - b)[Math.floor(ticks.length / 2)]
const devs = ticks.map((t) => Math.abs(t - medianTick))
devs.sort((a, b) => a - b)
console.log('=== distance from the median tick (how wide must a band be to hold) ===')
console.log('')
for (const p of [0.5, 0.75, 0.9, 0.95, 0.99]) {
  const d = devs[Math.floor(devs.length * p)]
  console.log(`  p${(p * 100).toFixed(0).padStart(2)}  ${d} ticks = В±${(d * 0.01).toFixed(2)}%`)
}
console.log('')

// now: implied TIR for a +-w band using the measured sigma
console.log('=== implied time-in-range for each candidate band ===')
console.log('')
const LST_DRIFT_DAY = 0.03 / 365
function expectedExitDays(w, sigmaDay) {
  const mu = LST_DRIFT_DAY
  const s2 = sigmaDay * sigmaDay
  if (s2 === 0) return w / mu
  const x = (mu * w) / s2
  if (Math.abs(x) < 1e-9) return (w * w) / s2
  return (w / mu) * Math.tanh(x)
}
console.log('  band     E[t] measured-sigma    TIR (with 0.5d re-centre lag)')
console.log('  ' + '-'.repeat(60))
for (const w of [0.0001, 0.0002, 0.0005, 0.0009, 0.002, 0.003]) {
  const e = expectedExitDays(w, sdPerDay)
  const t = e / (e + 0.5)
  console.log(`  В±${(w * 100).toFixed(2).padStart(4)}%   ${e.toFixed(3).padStart(8)} days          ${(t * 100).toFixed(1).padStart(6)}%`)
}
console.log('')

console.log('=== VERDICT ON В±0.01% ===')
console.log('')
const e001 = expectedExitDays(0.0001, sdPerDay)
console.log(`  measured peg sd/day = ${(sdPerDay * 100).toFixed(4)}%`)
console.log(`  a В±0.01% band survives ${e001.toFixed(4)} days = ${(e001 * 24 * 60).toFixed(0)} minutes`)
console.log(`  re-centres per day  = ${(1 / e001).toFixed(1)}`)
console.log(`  re-centres per year = ${(365 / e001).toFixed(0)}`)
const gasYr = (365 / e001) * 0.0072 * 3
console.log(`  gas alone           = $${gasYr.toFixed(0)}/year`)
console.log(`  ceiling income      = $280/year`)
console.log(`  => ${gasYr > 280 ? 'GAS EXCEEDS THE CEILING: В±0.01% is not viable' : 'gas is affordable'}`)
console.log('')
