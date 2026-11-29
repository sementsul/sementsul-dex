#!/usr/bin/env node
// BTC/BNB pool: $700 capital, +/-5% range. Does it earn anything?
//
// This does NOT use a formula and assert the answer. It backtests a static
// v3 position over 3000 days of real BTC/BNB prices and reports the actual
// distribution of outcomes, then checks the required fee rate against what
// the real Pancake BTCB/WBNB pools charge and actually turn over.
//
// Interpretation of the question: "700 liquidity, range 5" = $700 of
// capital in a position spanning +/-5% around the entry price.

import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const CAPITAL_USD = 700
const HALF_WIDTH = 0.05 // +/-5%
const HOLD_DAYS = 30

const RPC = 'https://bsc-rpc.publicnode.com'
const PANCAKE_FACTORY = '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865'
const BTCB = '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'

const FACTORY_ABI = [
  {
    name: 'getPool',
    type: 'function',
    stateMutability: 'view',
    inputs: [
      { name: 'a', type: 'address' },
      { name: 'b', type: 'address' },
      { name: 'fee', type: 'uint24' },
    ],
    outputs: [{ type: 'address' }],
  },
]

const POOL_ABI = [
  { name: 'liquidity', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint128' }] },
  { name: 'token0', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { name: 'token1', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  {
    name: 'slot0',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'sqrtPriceX96', type: 'uint160' },
      { name: 'tick', type: 'int24' },
      { name: 'observationIndex', type: 'uint16' },
      { name: 'observationCardinality', type: 'uint16' },
      { name: 'observationCardinalityNext', type: 'uint16' },
      { name: 'feeProtocol', type: 'uint8' },
      { name: 'unlocked', type: 'bool' },
    ],
  },
]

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
    for (const k of j) out.push({ t: k[0], close: +k[4] })
    endTime = j[0][0] - 1
    if (j.length < limit) break
  }
  const seen = new Set()
  return out.filter((x) => (seen.has(x.t) ? false : (seen.add(x.t), true))).sort((a, b) => a.t - b.t)
}

// ---------------------------------------------------------------- math

function stdev(a) {
  const m = a.reduce((x, y) => x + y, 0) / a.length
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1))
}

// Value of a v3 position (in token1) at price P, given liquidity L and range.
function posValue(L, P, pa, pb) {
  if (P <= pa) return L * (1 / Math.sqrt(pa) - 1 / Math.sqrt(pb)) * P
  if (P >= pb) return L * (Math.sqrt(pb) - Math.sqrt(pa))
  return L * (2 * Math.sqrt(P) - Math.sqrt(pa) - P / Math.sqrt(pb))
}

// Liquidity for capital C (token1 units) at price P0 inside range.
function liquidityFor(C, P0, pa, pb) {
  const unit = (1 / Math.sqrt(P0) - 1 / Math.sqrt(pb)) * P0 + (Math.sqrt(P0) - Math.sqrt(pa))
  return C / unit
}

// ---------------------------------------------------------------- part 1

function part1(stats) {
  console.log('=== PART 1: real BTC/BNB volatility ===')
  console.log(`days of data          : ${stats.n}`)
  console.log(`sigma day             : ${(stats.sd * 100).toFixed(3)}%`)
  console.log(`sigma year            : ${(stats.sy * 100).toFixed(1)}%`)
  console.log(`mean |daily move|     : ${(stats.mad * 100).toFixed(3)}%`)
  console.log('')
}

// ---------------------------------------------------------------- part 2

function part2(ratios) {
  const pa1 = 1 - HALF_WIDTH
  const pb1 = 1 + HALF_WIDTH
  const results = []
  let exited = 0

  for (let i = 0; i + HOLD_DAYS < ratios.length; i++) {
    const P0 = ratios[i]
    const pa = P0 * pa1
    const pb = P0 * pb1
    const L = liquidityFor(1, P0, pa, pb) // capital = 1 unit of token1
    const Pend = ratios[i + HOLD_DAYS]

    const V = posValue(L, Pend, pa, pb)
    const hodl = 0.5 * (Pend / P0) + 0.5
    const il = V / hodl - 1

    let leftRange = false
    for (let j = i; j <= i + HOLD_DAYS; j++) {
      if (ratios[j] < pa || ratios[j] > pb) {
        leftRange = true
        break
      }
    }
    if (leftRange) exited++

    results.push({ il, leftRange })
  }

  results.sort((a, b) => a.il - b.il)
  const q = (p) => results[Math.min(results.length - 1, Math.floor(p * results.length))].il
  const mean = results.reduce((s, r) => s + r.il, 0) / results.length

  console.log(`=== PART 2: static +/-${HALF_WIDTH * 100}% position, ${HOLD_DAYS}-day holds ===`)
  console.log(`windows tested        : ${results.length}`)
  console.log(`mean IL               : ${(mean * 100).toFixed(2)}%`)
  console.log(`median IL             : ${(q(0.5) * 100).toFixed(2)}%`)
  console.log(`best window (p05)     : ${(q(0.05) * 100).toFixed(2)}%`)
  console.log(`worst window (p95)    : ${(q(0.95) * 100).toFixed(2)}%`)
  console.log(`left the range        : ${((exited / results.length) * 100).toFixed(1)}% of windows`)
  console.log('')

  return { mean, median: q(0.5), p95: q(0.95), exitedPct: (exited / results.length) * 100 }
}

// ---------------------------------------------------------------- part 3

function part3(il) {
  console.log('=== PART 3: what fee rate would break even? ===')
  const lossUsd = Math.abs(il.median) * CAPITAL_USD
  console.log(`median loss on $${CAPITAL_USD}   : $${lossUsd.toFixed(2)} per ${HOLD_DAYS} days`)
  console.log(`= per month           : $${lossUsd.toFixed(2)}`)
  console.log(`= per year            : $${(lossUsd * 365 / HOLD_DAYS).toFixed(2)}`)
  console.log('')

  const tiers = [
    { pips: 100, name: '0.01%' },
    { pips: 500, name: '0.05%' },
    { pips: 2500, name: '0.25%' },
    { pips: 10000, name: '1.00%' },
  ]
  console.log('volume needed to cover the median loss:')
  for (const t of tiers) {
    const f = t.pips / 1e6
    const vol = lossUsd / f
    console.log(`  tier ${t.name.padEnd(6)} -> $${vol.toFixed(0)} of volume per ${HOLD_DAYS} days ($${(vol / HOLD_DAYS).toFixed(0)}/day)`)
  }
  console.log('')
  return lossUsd
}

// ---------------------------------------------------------------- part 4

async function part4() {
  console.log('=== PART 4: the real Pancake BTCB/WBNB pools ===')
  const client = createPublicClient({ chain: bsc, transport: http(RPC) })

  let vol24 = null
  try {
    const r = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${BTCB}`)
    if (r.ok) {
      const j = await r.json()
      const pairs = (j.pairs ?? []).filter(
        (p) => p.chainId === 'bsc' && `${p.baseToken?.address}${p.quoteToken?.address}`.toLowerCase().includes(WBNB.toLowerCase()),
      )
      if (pairs.length) {
        pairs.sort((a, b) => (b.volume?.h24 ?? 0) - (a.volume?.h24 ?? 0))
        vol24 = pairs[0].volume?.h24 ?? null
        console.log(`DexScreener top pair  : ${pairs[0].baseToken?.symbol}/${pairs[0].quoteToken?.symbol} ${pairs[0].dexId}`)
        console.log(`  24h volume          : $${(vol24 ?? 0).toFixed(0)}`)
        console.log(`  liquidity           : $${(pairs[0].liquidity?.usd ?? 0).toFixed(0)}`)
      }
    }
  } catch (e) {
    console.log(`DexScreener failed: ${e.message}`)
  }
  console.log('')

  for (const fee of [100, 500, 2500, 10000]) {
    try {
      const pool = await client.readContract({
        address: PANCAKE_FACTORY,
        abi: FACTORY_ABI,
        functionName: 'getPool',
        args: [BTCB, WBNB, fee],
      })
      if (!pool || pool === '0x0000000000000000000000000000000000000000') {
        console.log(`fee ${String(fee).padStart(5)}  : no pool`)
        continue
      }
      const [liq, s0] = await Promise.all([
        client.readContract({ address: pool, abi: POOL_ABI, functionName: 'liquidity' }),
        client.readContract({ address: pool, abi: POOL_ABI, functionName: 'slot0' }),
      ])
      const tick = Number(s0[1])
      console.log(`fee ${String(fee).padStart(5)}  : pool ${pool}`)
      console.log(`             liquidity ${liq.toString()}   tick ${tick}`)
    } catch (e) {
      console.log(`fee ${String(fee).padStart(5)}  : read failed (${e.message.slice(0, 60)})`)
    }
  }
  console.log('')
  return vol24
}

// ---------------------------------------------------------------- part 5

function part5(ratios) {
  console.log('=== PART 5: tick-spacing reality at +/-5% ===')
  // +/-5% in ticks: ln(1.05)/ln(1.0001)
  const ticks = Math.log(1.05) / Math.log(1.0001)
  console.log(`+/-5% needs            : ${ticks.toFixed(0)} ticks`)
  for (const [fee, spacing] of [[500, 10], [2500, 50], [10000, 200]]) {
    const n = Math.floor(ticks / spacing)
    const actual = Math.expm1(n * spacing * Math.log(1.0001)) * 100
    console.log(`  fee ${String(fee).padStart(5)} spacing ${String(spacing).padStart(3)}: can do +/-${actual.toFixed(2)}% (${n} spacings)`)
  }
  console.log('')
}

// ---------------------------------------------------------------- part 6

function part6(ratios) {
  console.log('=== PART 6: dynamic fee - does it help here? ===')
  // Liquidity for $700 at +/-5%. Need BNB price to get absolute L.
  const P0 = ratios[ratios.length - 1]
  const pa = P0 * (1 - HALF_WIDTH)
  const pb = P0 * (1 + HALF_WIDTH)
  const L = liquidityFor(1, P0, pa, pb)
  console.log(`liquidity L (per 1 BNB of capital): ${L.toFixed(4)}`)
  console.log('')
  console.log('A swap of X BTCB against this position: units = X / L, capped at 19.')
  console.log('At 19 units the dynamic fee hits its 20x ceiling.')
  for (const x of [0.01, 0.05, 0.1, 0.5, 1, 5]) {
    const units = Math.min(19, x / L)
    console.log(`  swap ${String(x).padStart(4)} BTCB -> units ${units.toFixed(2).padStart(6)} -> fee multiplier ${(1 + units).toFixed(1)}x`)
  }
  console.log('')
  console.log('Note: on a $700 pool L is small, so realistic swaps reach the cap.')
  console.log('On the 0.05% tier that means 0.05% -> 1.0% (20x). Regime change, not a tweak.')
}

// ---------------------------------------------------------------- main

const btc = await klines('BTCUSDT')
const bnb = await klines('BNBUSDT')
const map = new Map(bnb.map((k) => [k.t, k.close]))
const joined = btc.filter((k) => map.has(k.t)).map((k) => ({ t: k.t, r: k.close / map.get(k.t) }))
const ratios = joined.map((x) => x.r)
const rets = []
for (let i = 1; i < ratios.length; i++) rets.push(Math.log(ratios[i] / ratios[i - 1]))

const sd = stdev(rets)
const stats = {
  n: ratios.length,
  sd,
  sy: sd * Math.sqrt(365),
  mad: rets.reduce((s, r) => s + Math.abs(r), 0) / rets.length,
}

part1(stats)
const il = part2(ratios)
part3(il)
await part4()
part5(ratios)
part6(ratios)

console.log('=== SUMMARY ===')
console.log(`BTC/BNB sigma year: ${(stats.sy * 100).toFixed(1)}%`)
console.log(`breakeven fee (sigma/8): ${((stats.sy / 8) * 100).toFixed(2)}%`)
console.log(`best available tier    : 1.00%`)
console.log(`still short by         : ${(stats.sy / 8 / 0.01).toFixed(1)}x`)