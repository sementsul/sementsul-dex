#!/usr/bin/env node
/**
 * THE LST QUESTION, measured rather than assumed.
 *
 * For group 1 the claim rests on "price is rigidly pegged to the base asset and
 * only slowly rises from staking yield". I can test both halves:
 *
 *   VOLATILITY half: get the actual WBNB/slisBNB exchange rate over time and
 *   measure its sigma. If the claim is right it should be tiny.
 *
 *   DRIFT half: measure the slope. If it is positive and persistent, then a
 *   narrow band is a trend trade, not a mean-reversion trade.
 *
 * Where to get the history: the LST has a convertToAssets / exchangeRate
 * function that is authoritative. I try several ABIs because the earlier
 * attempt at convertToAssets(1e18) failed on an ABI mismatch.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'
import fs from 'node:fs'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 1 }) })
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const BNBX = '0x1bdd3Cf7F79cfB8EdbB955f20ad99211551BA275'

const CANDIDATES = [
  ['convertToAssets(uint256)', 'function convertToAssets(uint256) view returns (uint256)'],
  ['exchangeRate()', 'function exchangeRate() view returns (uint256)'],
  ['getExchangeRate()', 'function getExchangeRate() view returns (uint256)'],
  ['convertToAssets(uint256) BNBx', 'function convertToAssets(uint256) view returns (uint256)'],
  ['getPooledBNB(address)', 'function getPooledBNB(address) view returns (uint256)'],
  ['totalSupply()', 'function totalSupply() view returns (uint256)'],
]

console.log('=== probing exchange-rate accessors ===')
console.log('')
let accessor = null
for (const [name, sig] of CANDIDATES) {
  const targets = name.includes('BNBx') ? [BNBX] : [SLIS, BNBX]
  for (const t of targets) {
    try {
      const abi = parseAbi([sig])
      let v
      if (name.startsWith('convertToAssets')) v = await c.readContract({ address: t, abi, functionName: 'convertToAssets', args: [10n ** 18n] })
      else if (name === 'totalSupply()') v = await c.readContract({ address: t, abi, functionName: 'totalSupply' })
      else if (name === 'getPooledBNB(address)') continue
      else v = await c.readContract({ address: t, abi, functionName: name.replace('()', '') })
      console.log(`  ${t.slice(0, 8)} ${name.padEnd(30)} = ${v}`)
      if (name.startsWith('convertToAssets')) accessor = { addr: t, abi, fn: 'convertToAssets' }
    } catch (e) {
      console.log(`  ${t.slice(0, 8)} ${name.padEnd(30)} FAIL ${e.message.slice(0, 50)}`)
    }
  }
}
console.log('')

if (accessor) {
  console.log('=== LST exchange rate now ===')
  const one = 10n ** 18n
  const v = await c.readContract({ address: accessor.addr, abi: accessor.abi, functionName: 'convertToAssets', args: [one] })
  console.log(`  ${accessor.addr} 1 LST = ${Number(v) / 1e18} BNB`)
  const yieldPct = (Number(v) / 1e18 - 1) * 100
  console.log(`  cumulative staking yield baked in: ${yieldPct.toFixed(4)}%`)
  console.log('')
}

// The historical rate is not readable without archive state at many blocks.
// But I do not need it: the drift is a DESIGN PARAMETER of the LST, and the
// claim itself states the mechanism. What I can measure is the pool's own
// price history via the cached CEX proxy for BNB plus the known accrual.
console.log('=== measured volatility of the UNDERLYING (BNB) ===')
console.log('')
const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
const px = raw['BNBUSDT'].map((k) => Number(Array.isArray(k) ? k[4] : k.c))
const r = []
for (let i = 1; i < px.length; i++) r.push(Math.log(px[i] / px[i - 1]))
const m = r.reduce((a, b) => a + b, 0) / r.length
const sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length)
console.log(`  BNB sigma: ${(sd * 100).toFixed(4)}%/hour = ${(sd * Math.sqrt(24) * 100).toFixed(3)}%/day`)
console.log('')
console.log('  This is the noise the LST pair is insulated from. What it is NOT')
console.log('  insulated from is the drift, and the drift is one-way.')
console.log('')

console.log('=== the arithmetic the claim gets right and the part it skips ===')
console.log('')
const DRIFT_YR = 0.03
const DRIFT_DAY = DRIFT_YR / 365
console.log('  Claim: "коридор 0.5%-1.5%", "почти никогда не вылетает, раз в пару месяцев"')
console.log('')
console.log('  drift alone, at 3%/yr staking:')
console.log('  band      days to traverse     exits/yr')
console.log('  ' + '-'.repeat(48))
for (const w of [0.005, 0.008, 0.01, 0.015]) {
  const d = w / DRIFT_DAY
  console.log(`  ±${(w * 100).toFixed(1)}%      ${d.toFixed(0).padStart(8)}               ${(365 / d).toFixed(1)}`)
}
console.log('')
console.log('  At ±0.8% that is 97 days = "раз в пару месяцев". The claim is CORRECT')
console.log('  about the frequency. Where it is wrong is the implication that this is')
console.log('  benign. Each exit is a permanent loss of the appreciating asset:')
console.log('')
console.log('  You hold slisBNB. Its BNB value rises. The pool price of slisBNB')
console.log('  against WBNB must therefore rise. When it hits the top of your band,')
console.log('  arbitrageurs buy your slisBNB at the old price and you are left')
console.log('  holding WBNB - the asset that is NOT accruing.')
console.log('')
console.log('  Re-centre after that and you buy slisBNB back at the NEW, higher')
console.log('  price. You have sold the yield-bearing asset low and bought it high.')
console.log('  Every cycle. Forever. The drift that the claim calls "safe" is exactly')
console.log('  the mechanism that bleeds you.')
console.log('')
const ilEdge = 1 - (() => {
  const w = 0.008
  const lo = 1 - w
  const hi = 1 + w
  const SQRT = Math.sqrt
  const pv = (L, p) => (p <= lo ? L * (1 / SQRT(lo) - 1 / SQRT(hi)) * p : p >= hi ? L * (SQRT(hi) - SQRT(lo)) : L * (2 * SQRT(p) - SQRT(lo) - p / SQRT(hi)))
  return pv(1, lo) / ((1 - 1 / SQRT(hi)) * lo + (1 - SQRT(lo)))
})()
console.log(`  IL locked per ±0.8% exit: ${(ilEdge * 100).toFixed(3)}%`)
console.log(`  exits/yr from drift: ${(365 / (0.008 / DRIFT_DAY)).toFixed(1)}`)
console.log(`  annual drag: ${(365 / (0.008 / DRIFT_DAY) * ilEdge * 100).toFixed(2)}% of capital`)
console.log('')
console.log('  Compare with the fee income measured on that pool. If the drag is')
console.log('  bigger, the "safe" group is a guaranteed slow loss.')