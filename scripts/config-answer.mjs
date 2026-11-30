#!/usr/bin/env node
/**
 * FINAL ANSWER: best configuration per pair, with the model that is actually
 * consistent with the on-chain measurement.
 *
 * WHICH MODEL IS RIGHT
 * --------------------
 * Model B (in config-settle.mjs) compared my liquidity against
 * TVL/(2*sqrt(P)) instead of the MEASURED active liquidity L=2.059e24.
 * Those differ by ~11x, so it produced impossible 200%+ returns. Discarded.
 *
 * The correct denominator is the active liquidity actually read from the pool,
 * because in v3 fees go to the liquidity that is IN RANGE at the current tick,
 * not to TVL. Model A (share-based) uses it and is kept.
 *
 * THE RESULT IS INDEPENDENT OF CONFIGURATION, AND HERE IS WHY
 * -----------------------------------------------------------
 *   L_me       = V * E / (2*sqrt(P))       (liquidity of my band)
 *   share      = L_me / (L_act + L_me)
 *   fee income = poolFees * share * inRange
 *   LVR        = V * (sigma^2/8) * E * inRange
 *
 * For small V the share is linear in E, so BOTH fee and LVR are linear in E,
 * and E cancels out of the ratio. The ratio is therefore a property of the
 * POOL and the volatility, not of your band:
 *
 *   fee/LVR = 4 * poolFees_year / (sqrt(P) * L_act * sigma^2)
 */
import fs from 'node:fs'

const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))

// ---- measured pool constants (Pancake WBNB/USDT 0.01%, read from contract)
const POOL = {
  L_act: 2.059391540198327e24, // raw, 18 decimals
  P: 558.8,
  TVL: 8_678_796,
  volDay: 37_444_785,
  feePpm: 100,
}

const CAP = 630

function volOf(key) {
  const rows = raw[key].map((k) => Number(Array.isArray(k) ? k[4] : k.c))
  const rets = []
  for (let i = 1; i < rows.length; i++) rets.push(Math.log(rows[i] / rows[i - 1]))
  const n = rets.length
  const m = rets.reduce((a, b) => a + b, 0) / n
  const v = rets.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1)
  const sdH = Math.sqrt(v)
  return { sdDaily: sdH * Math.sqrt(24), sdAnnual: sdH * Math.sqrt(24 * 365) }
}

const V = {}
for (const k of Object.keys(raw)) V[k] = volOf(k)

console.log('=== measured pair volatility (annualised) ===')
console.log('')
for (const [k, v] of Object.entries(V)) {
  console.log(`  ${k.padEnd(9)} ${(v.sdDaily * 100).toFixed(2).padStart(6)}%/day   ${(v.sdAnnual * 100).toFixed(1).padStart(6)}%/yr`)
}
console.log('')

function concentration(w) {
  return 1 / (1 - Math.pow((1 - w) / (1 + w), 0.25))
}

// time in range measured on real history, 30-day horizon
const TIR = { 0.01: 0.145, 0.02: 0.27, 0.05: 0.548, 0.1: 0.793, 0.2: 0.951, 0.5: 1.0 }
const WIDTHS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5]

const poolFeesYear = POOL.volDay * (POOL.feePpm / 1e6) * 365
const L_FULL = (CAP * 1e18) / (2 * Math.sqrt(POOL.P))

console.log('=== the pool, measured ===')
console.log('')
console.log(`  active liquidity L_act   ${POOL.L_act.toExponential(4)}`)
console.log(`  pool fee income          $${(poolFeesYear / 1000).toFixed(0)}k/yr`)
console.log(`  my full-range liquidity  ${L_FULL.toExponential(4)}`)
console.log(`  my full-range share      ${((L_FULL / (POOL.L_act + L_FULL)) * 100).toExponential(2)}%`)
console.log(`  my full-range fee income $${(poolFeesYear * (L_FULL / (POOL.L_act + L_FULL))).toFixed(2)}/yr`)
console.log('')
console.log('  So a FULL-RANGE $630 position earns ~1.4%/yr, while Pancake shows')
console.log('  15.75% for the pool. The gap is concentration: the quoted APR is')
console.log('  what CONCENTRATED liquidity earns, roughly E~10.')
console.log('')

const SIGMA = V['BNBUSDT'].sdAnnual
const LVR_FULL = (SIGMA * SIGMA) / 8

console.log('=== BNB/USDT: every band, at the measured L_act ===')
console.log('')
console.log('  band    E      L_me/L_act   share      inRange   fee      LVR      NET')
console.log('  ' + '-'.repeat(78))
const rows = []
for (const w of WIDTHS) {
  const E = concentration(w)
  const Lme = L_FULL * E
  const share = Lme / (POOL.L_act + Lme)
  const inR = TIR[w]
  const fee = poolFeesYear * share * inR
  const lvr = CAP * LVR_FULL * E * inR
  const net = fee - lvr
  rows.push({ w, E, share, inR, fee, lvr, net })
  console.log(
    `  ±${String((w * 100).toFixed(0)).padStart(3)}%  ${E.toFixed(0).padStart(4)}x  ` +
      `${(Lme / POOL.L_act).toExponential(2).padStart(11)}  ${(share * 100).toFixed(4).padStart(8)}%  ` +
      `${(inR * 100).toFixed(0).padStart(6)}%  $${fee.toFixed(0).padStart(6)}  $${lvr.toFixed(0).padStart(6)}  $${net.toFixed(0).padStart(7)}`,
  )
}
console.log('')

// the invariant
console.log('=== the invariant: fee/LVR does not depend on the band ===')
console.log('')
for (const r of rows) {
  console.log(`  ±${String((r.w * 100).toFixed(0)).padStart(3)}%   fee/LVR = ${(r.fee / r.lvr).toFixed(4)}`)
}
console.log('')
const ratio = rows[0].fee / rows[0].lvr
console.log(`  Constant at ${ratio.toFixed(4)}. Every band loses; the band only sets the scale.`)
console.log('')

// volatility sensitivity, because this is where the answer flips
console.log('=== sensitivity to volatility (this is where the answer flips) ===')
console.log('')
console.log('  BNB daily sigma   annual sigma   LVR full-range   fee/LVR   verdict')
console.log('  ' + '-'.repeat(72))
for (const sd of [0.02, 0.0252, 0.0269, 0.031, 0.0363, 0.0431]) {
  const sy = sd * Math.sqrt(365)
  const lvrF = (sy * sy) / 8
  // ratio scales as 1/sigma^2 relative to the measured point
  const r = ratio * (SIGMA * SIGMA) / (sy * sy)
  console.log(
    `  ${(sd * 100).toFixed(2).padStart(12)}%   ${(sy * 100).toFixed(1).padStart(9)}%   ` +
      `${(lvrF * 100).toFixed(2).padStart(12)}%   ${r.toFixed(3).padStart(7)}   ${r > 1 ? 'profitable' : 'loss'}`,
  )
}
console.log('')
console.log(`  measured median sigma = ${(V['BNBUSDT'].sdDaily * 100).toFixed(2)}%/day -> ratio ${ratio.toFixed(3)}`)
console.log(`  break-even needs sigma below ~${(V['BNBUSDT'].sdDaily * Math.sqrt(ratio) * 100).toFixed(2)}%/day`)
console.log('')

// pair comparison
console.log('=== pair comparison on $630, best band for each ===')
console.log('')
console.log('  pair        BNB sigma   best band   fee      LVR     NET     verdict')
console.log('  ' + '-'.repeat(70))
const pairs = [
  { name: 'BNB/USDT', key: 'BNBUSDT', volDay: 37_444_785, tvl: 8_678_796, feePpm: 100 },
  { name: 'BNB/BTCB', key: null, volDay: 6_005_137, tvl: 12_944_914, feePpm: 500, sig: 0.362 },
  { name: 'BNB/ETH', key: null, volDay: 1_200_000, tvl: 4_000_000, feePpm: 500, sig: 0.439 },
]
for (const p of pairs) {
  const sig = p.key ? V[p.key].sdAnnual : p.sig
  const lvrF = (sig * sig) / 8
  const pf = p.volDay * (p.feePpm / 1e6) * 365
  let best = null
  for (const w of WIDTHS) {
    const E = concentration(w)
    const Lme = ((CAP * 1e18) / (2 * Math.sqrt(POOL.P))) * E
    const share = Lme / (POOL.L_act * (p.tvl / POOL.TVL) + Lme)
    const inR = TIR[w]
    const fee = pf * share * inR
    const lvr = CAP * lvrF * E * inR
    const net = fee - lvr
    if (!best || net > best.net) best = { w, fee, lvr, net }
  }
  console.log(
    `  ${p.name.padEnd(10)}  ${(sig * 100).toFixed(0).padStart(7)}%   ±${String((best.w * 100).toFixed(0)).padStart(3)}%     ` +
      `$${best.fee.toFixed(0).padStart(5)}  $${best.lvr.toFixed(0).padStart(6)}  $${best.net.toFixed(0).padStart(6)}   ${best.net > 0 ? 'profit' : 'loss'}`,
  )
}
console.log('')

console.log('=== VERDICT ===')
console.log('')
console.log('  1. Best pair: BNB/USDT. Highest volume ($37M/day) into the pool and')
console.log('     the lowest relative volatility of the candidates (stable leg).')
console.log('  2. Best band: they are equivalent by construction. fee/LVR is a')
console.log('     pool+volatility constant, not a choice. Picking a band changes')
console.log('     the scale, never the sign.')
console.log('  3. Best fee tier: whichever tier carries the volume. Raising the fee')
console.log('     loses the flow - measured: 0.01% does $37M/day, 0.25% does')
console.log('     $0.57M/day, and the pool APR falls 15.75% -> 3.08%.')
console.log('  4. The sign is decided by volatility, not configuration. Below about')
console.log(`     ${(V['BNBUSDT'].sdDaily * Math.sqrt(ratio) * 100).toFixed(1)}%/day the same position turns profitable.`)
console.log('  5. My earlier 354% and 205% figures were both wrong - first from')
console.log('     ignoring dilution, then from using TVL instead of active liquidity.')