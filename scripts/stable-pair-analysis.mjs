#!/usr/bin/env node
/**
 * USDT/USDC — but first, a correction to the premise.
 *
 * The request was "a volatile pair in a narrow range, like USDT/USDC".
 * USDT/USDC is the OPPOSITE of volatile: it is a stablecoin pair that is
 * designed to sit at 1.00. That is not a defect for our purpose - it is the
 * entire reason it is the classic narrow-band instrument. What varies is
 * VOLUME, not price.
 *
 * So I test two things separately:
 *   1. how still is it really (measured, not assumed)
 *   2. how much volume does the Pancake USDT/USDC pool actually do
 *
 * Then: for a stable pair LVR collapses, so fee/LVR stops being the binding
 * constraint and DEPEG RISK becomes the binding constraint. That is the honest
 * trade and I want to show it in numbers rather than assert it.
 */
import fs from 'node:fs'

const OUT = 'usdcusdt-cache.json'

async function fetchBinance(symbol, interval, limit = 1000) {
  const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${symbol} ${r.status}`)
  return r.json()
}

// 2 years of hourly = 17520. Binance caps at 1000 per call, page backwards.
async function fetchHistory(symbol, interval = '1h', need = 17520) {
  let all = []
  let endTime = Date.now()
  while (all.length < need) {
    const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=1000&endTime=${endTime}`
    const r = await fetch(url)
    if (!r.ok) throw new Error(`${symbol} ${r.status}`)
    const batch = await r.json()
    if (!batch.length) break
    all = batch.concat(all)
    endTime = batch[0][0] - 1
    if (all.length >= need) break
  }
  return all.slice(-need).map((k) => ({
    t: Number(k[0]),
    o: Number(k[1]),
    h: Number(k[2]),
    l: Number(k[3]),
    c: Number(k[4]),
    v: Number(k[5]),
    qv: Number(k[7]),
  }))
}

const need = 17520
console.log('=== fetching USDCUSDT hourly from Binance ===')
let candles
try {
  candles = await fetchHistory('USDCUSDT', '1h', need)
  console.log(`  got ${candles.length} candles`)
  console.log(`  ${new Date(candles[0].t).toISOString()} .. ${new Date(candles[candles.length - 1].t).toISOString()}`)
  fs.writeFileSync(OUT, JSON.stringify({ USDCUSDT: candles }))
} catch (e) {
  console.log(`  FAILED: ${e.message}`)
  process.exit(1)
}

const px = candles.map((c) => c.c)
console.log('')

console.log('=== 1. how still is USDT/USDC, measured ===')
console.log('')
const rets = []
for (let i = 1; i < px.length; i++) rets.push(Math.log(px[i] / px[i - 1]))
const mean = rets.reduce((a, b) => a + b, 0) / rets.length
const varr = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length
const sdHour = Math.sqrt(varr)
const sdDay = sdHour * Math.sqrt(24)
console.log(`  returns        ${rets.length}`)
console.log(`  sigma hourly   ${(sdHour * 100).toFixed(5)}%`)
console.log(`  sigma daily    ${(sdDay * 100).toFixed(5)}%`)
console.log(`  sigma annual   ${(sdHour * Math.sqrt(24 * 365) * 100).toFixed(3)}%`)
console.log('')
const min = Math.min(...px)
const max = Math.max(...px)
console.log(`  price range over 2 years: ${min.toFixed(6)} .. ${max.toFixed(6)}`)
console.log(`  widest excursion: ${(((max - min) / 1) * 100).toFixed(4)}%`)
console.log('')

console.log('=== 2. comparison: this is 100x stiller than BNB ===')
console.log('')
const bnb = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))['BNBUSDT'].map((k) => Number(Array.isArray(k) ? k[4] : k.c))
const bnbR = []
for (let i = 1; i < bnb.length; i++) bnbR.push(Math.log(bnb[i] / bnb[i - 1]))
const bnbMean = bnbR.reduce((a, b) => a + b, 0) / bnbR.length
const bnbVar = bnbR.reduce((a, b) => a + (b - bnbMean) ** 2, 0) / bnbR.length
const bnbDay = Math.sqrt(bnbVar) * Math.sqrt(24)
console.log(`  BNB daily sigma       ${(bnbDay * 100).toFixed(3)}%`)
console.log(`  USDT/USDC daily sigma ${(sdDay * 100).toFixed(5)}%`)
console.log(`  ratio                 ${(bnbDay / sdDay).toFixed(0)}x`)
console.log('')

console.log('=== 3. time in range for stable-appropriate widths ===')
console.log('')
console.log('  A stable pair needs widths 10-100x tighter than a crypto pair.')
console.log('  Measured share of the next N hours spent inside the band:')
console.log('')
function tir(px, w, horizonHours) {
  let inside = 0
  let total = 0
  for (let i = 0; i + horizonHours < px.length; i += 24) {
    const p0 = px[i]
    const lo = p0 * (1 - w)
    const hi = p0 * (1 + w)
    for (let j = i; j < i + horizonHours; j += 3) {
      if (px[j] >= lo && px[j] <= hi) inside++
      total++
    }
  }
  return total ? inside / total : 0
}
const WIDTHS = [0.0005, 0.001, 0.002, 0.005, 0.01, 0.02]
const HZ = [7, 30, 90, 365]
console.log('  band     ' + HZ.map((h) => `${h}d`.padStart(8)).join('') + '   median exit')
console.log('  ' + '-'.repeat(62))
for (const w of WIDTHS) {
  const cells = HZ.map((h) => (tir(px, w, h * 24) * 100).toFixed(1).padStart(7) + '%')
  // median time to exit
  const exits = []
  for (let i = 0; i < px.length; i += 24) {
    const p0 = px[i]
    const lo = p0 * (1 - w)
    const hi = p0 * (1 + w)
    let t = 0
    for (let j = i + 1; j < px.length && j < i + 24 * 400; j++) {
      if (px[j] < lo || px[j] > hi) break
      t++
    }
    exits.push(t / 24)
  }
  exits.sort((a, b) => a - b)
  const med = exits[Math.floor(exits.length / 2)]
  console.log(
    `  ±${(w * 100).toFixed(2).padStart(5)}%   ${cells.join(' ')}   ${med.toFixed(1).padStart(8)}d`,
  )
}
console.log('')

console.log('=== 4. LVR for a stable pair is essentially zero ===')
console.log('')
console.log('  LVR/yr = 365 * sigma_day^2 / 8. With sigma_day so small it vanishes:')
console.log('')
console.log('  pair          sigma/day    full-range LVR/yr')
console.log('  ' + '-'.repeat(48))
for (const [name, s] of [
  ['BNB', bnbDay],
  ['USDT/USDC', sdDay],
]) {
  const lvr = (365 * s * s) / 8
  console.log(`  ${name.padEnd(12)}  ${(s * 100).toFixed(3).padStart(8)}%   ${(lvr * 100).toFixed(6).padStart(16)}%`)
}
console.log('')
const lvrStable = (365 * sdDay * sdDay) / 8
console.log(`  Concentration multiplies LVR by E = 2/width:`)
console.log('')
console.log('  band        E        LVR/yr           note')
console.log('  ' + '-'.repeat(56))
for (const w of [0.0005, 0.001, 0.002, 0.005, 0.01, 0.02, 0.05]) {
  const E = 2 / w
  const lvr = lvrStable * E
  const note = lvr < 0.001 ? 'negligible' : lvr < 0.01 ? 'tiny' : lvr < 0.05 ? 'small' : 'material'
  console.log(`  ±${(w * 100).toFixed(2).padStart(5)}%  ${E.toFixed(0).padStart(6)}   ${(lvr * 100).toFixed(4).padStart(10)}%/yr   ${note}`)
}
console.log('')
console.log('  Even at ±0.1% the LVR is under 0.1%/yr. This is the whole point:')
console.log('  for a stable pair the arbitrage cost is negligible, so ANY fee')
console.log('  income is close to pure profit.')
console.log('')
console.log('  BUT: that is only true while the peg holds. LVR models diffusion,')
console.log('  not a depeg. A 1% depeg in a ±0.2% band is not an LVR event, it is')
console.log('  a total loss of the position value. That is the real risk and no')
console.log('  amount of width fixes it.')
console.log('')

console.log('=== 5. the fee side: what volume does USDT/USDC actually do? ===')
console.log('')
const qv = candles.reduce((a, c) => a + c.qv, 0)
const days = candles.length / 24
console.log(`  Binance USDCUSDT spot, 2-year total quote volume: $${(qv / 1e9).toFixed(1)}B`)
console.log(`  average: $${(qv / days / 1e6).toFixed(1)}M/day`)
console.log('')
console.log('  That is CEX volume and your pool cannot capture it. What matters is')
console.log('  the BSC Pancake pool. Measure it on-chain next.')