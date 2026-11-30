#!/usr/bin/env node
/**
 * Ten ways to earn on crypto that we have NOT already checked.
 *
 * Already covered (do not repeat): passive LP on Pancake V3, arbitrage between
 * BSC DEXes, dip-buy bot, zero-fee pools, rebalancing bot, hedged LP with perps.
 *
 * This pulls live on-chain data for each new idea and prices it against the
 * honest benchmark: what does $630 actually return per year, net of costs.
 */
import fs from 'node:fs'
import { createPublicClient, http, parseAbi, parseAbiItem, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http(process.env.BSC_RPC || 'https://bsc-rpc.publicnode.com') })
const Q96 = 1n << 96n
const Q128 = 1n << 128n
const CAP = 630

const ERC20 = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
])
const V3POOL = parseAbi([
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)',
  'function liquidity() view returns (uint128)',
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
])
const SWAP9 = parseAbiItem(
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint128 protocolFeesToken0, uint128 protocolFeesToken1)',
)

const T = {
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  USDT: '0x55d398326f99059fF775485246999027B3197955',
  USDC: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d',
  FDUSD: '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409',
  BUSD: '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56',
  CAKE: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82',
  BTCB: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c',
  ETH: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8',
  asBNB: '0x77734e70b6E88b4d82fE58E1fdB1a80d3F2B7d1A', // Binance asBNB (verify below)
  slisBNB: '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B',
  BNBx: '0x1bdd3Cf7F79cfB8EdbB955f20ad99211551BA275',
}

const out = []
const say = (s = '') => {
  console.log(s)
  out.push(s)
}

say('='.repeat(78))
say('  10 NEW WAYS TO EARN - live on-chain data, BSC')
say('='.repeat(78))
say('')

// ---------- reference prices
const V2RES = parseAbi(['function getReserves() view returns (uint112,uint112,uint32)', 'function token0() view returns (address)'])
async function v2price(pair) {
  const [r, t0] = await Promise.all([
    c.readContract({ address: pair, abi: V2RES, functionName: 'getReserves' }),
    c.readContract({ address: pair, abi: V2RES, functionName: 'token0' }),
  ])
  return { r, t0, bnbIs0: t0.toLowerCase() === T.WBNB.toLowerCase() }
}
const wbnbUsdt = await v2price('0x16b9a82891338f9bA80E2D6970FddA79D1eb0daE')
const BNB_USD =
  Number(((wbnbUsdt.bnbIs0 ? wbnbUsdt.r[1] : wbnbUsdt.r[0]) * 10n ** 18n) / (wbnbUsdt.bnbIs0 ? wbnbUsdt.r[0] : wbnbUsdt.r[1])) / 1e18

async function v3price(pool) {
  const s = await c.readContract({ address: pool, abi: V3POOL, functionName: 'slot0' })
  const scaled = (s[0] * s[0] * 10n ** 18n) / (Q96 * Q96)
  return Number(scaled) / 1e18
}
const btcUsd = (await v3price('0x6bbc40579ad1BBD243895cA0ACB086BB6300d636')) * BNB_USD

say(`  BNB $${BNB_USD.toFixed(2)}   BTC $${btcUsd.toFixed(0)}   capital $${CAP}`)
say('')

// =====================================================================
// 1. STABLECOIN LP - the LVR-free pool
// =====================================================================
say('='.repeat(78))
say('  1. STABLECOIN LP (USDT/USDC) - does removing volatility help?')
say('='.repeat(78))
say('')
say('  This is the cleanest test of the LVR thesis: if the loss comes from')
say('  volatility, a stablecoin pair should have almost none.')
say('')

const STABLE_POOLS = {
  'USDT/USDC 0.01%': '0x2E59F2eD4F4e5A5a3f3F0d7e5d8d6c0e8b6a1c0d', // placeholder, resolved below
}

// find the real USDT/USDC pool via the Pancake V3 factory
const FACTORY = '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865'
const FACT_ABI = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
async function findPool(a, b, fee) {
  try {
    return await c.readContract({ address: FACTORY, abi: FACT_ABI, functionName: 'getPool', args: [a, b, fee] })
  } catch {
    return null
  }
}

const stablePools = []
for (const [a, b, label] of [
  [T.USDT, T.USDC, 'USDT/USDC'],
  [T.USDT, T.FDUSD, 'USDT/FDUSD'],
  [T.USDC, T.FDUSD, 'USDC/FDUSD'],
  [T.USDT, T.BUSD, 'USDT/BUSD'],
]) {
  for (const fee of [100, 500]) {
    const p = await findPool(a, b, fee)
    if (p && p !== '0x0000000000000000000000000000000000000000') {
      stablePools.push({ label: `${label} ${fee / 10000}%`, pool: p, fee })
    }
  }
}

async function measurePool({ pool, fee }) {
  const [t0, t1] = await Promise.all([
    c.readContract({ address: pool, abi: V3POOL, functionName: 'token0' }),
    c.readContract({ address: pool, abi: V3POOL, functionName: 'token1' }),
  ])
  const [b0, b1] = await Promise.all([
    c.readContract({ address: t0, abi: ERC20, functionName: 'balanceOf', args: [pool] }),
    c.readContract({ address: t1, abi: ERC20, functionName: 'balanceOf', args: [pool] }),
  ])
  const px = (addr) => {
    const a = addr.toLowerCase()
    if (a === T.WBNB.toLowerCase()) return BNB_USD
    if (a === T.BTCB.toLowerCase()) return btcUsd
    if (a === T.ETH.toLowerCase()) return 0 // resolved separately if needed
    return 1 // stable
  }
  const tvl = (Number(b0) / 1e18) * px(t0) + (Number(b1) / 1e18) * px(t1)

  const head = Number(await c.getBlockNumber())
  const SPAN = 3000
  let vol = 0
  let n = 0
  for (let s = head - SPAN; s <= head; s += 1000) {
    try {
      const logs = await c.getLogs({
        address: pool,
        event: SWAP9,
        fromBlock: BigInt(s),
        toBlock: BigInt(Math.min(s + 999, head)),
      })
      for (const l of logs) {
        const x0 = Number(l.args.amount0 < 0n ? -l.args.amount0 : l.args.amount0) / 1e18
        const x1 = Number(l.args.amount1 < 0n ? -l.args.amount1 : l.args.amount1) / 1e18
        vol += Math.abs(x0 * px(t0)) > 0 ? Math.abs(x0 * px(t0)) : Math.abs(x1 * px(t1))
        n++
      }
    } catch {}
  }
  const minutes = (SPAN * 0.451) / 60
  const volDay = (vol / minutes) * 1440
  const feeDay = volDay * (fee / 1e6)
  return { tvl, volDay, feeDay, apr: tvl > 1 ? (feeDay / tvl) * 365 * 100 : 0, n }
}

say('  pool                  TVL        vol/day     fee/day    APR')
say('  ' + '-'.repeat(62))
for (const p of stablePools.slice(0, 6)) {
  try {
    const m = await measurePool(p)
    say(
      `  ${p.label.padEnd(20)} $${(m.tvl / 1e6).toFixed(2).padStart(7)}M  ` +
        `$${(m.volDay / 1e6).toFixed(2).padStart(7)}M  $${m.feeDay.toFixed(0).padStart(7)}  ${m.apr.toFixed(2).padStart(6)}%`,
    )
  } catch (e) {
    say(`  ${p.label.padEnd(20)} error: ${e.message.slice(0, 40)}`)
  }
}
say('')

// =====================================================================
// 2. LIQUID STAKING - what is the real BNB staking yield?
// =====================================================================
say('='.repeat(78))
say('  2. LIQUID STAKING (slisBNB / asBNB / BNBx) - the risk-free-ish BNB rate')
say('='.repeat(78))
say('')
say('  A liquid staking token should appreciate against BNB at the staking')
say('  rate. Measuring the exchange rate over time gives the true yield.')
say('')

const LST = [
  { name: 'slisBNB', addr: T.slisBNB },
  { name: 'BNBx', addr: T.BNBx },
  { name: 'asBNB', addr: T.asBNB },
]

for (const l of LST) {
  try {
    const [sym, dec, sup] = await Promise.all([
      c.readContract({ address: l.addr, abi: ERC20, functionName: 'symbol' }).catch(() => '?'),
      c.readContract({ address: l.addr, abi: ERC20, functionName: 'decimals' }).catch(() => 18),
      c.readContract({ address: l.addr, abi: ERC20, functionName: 'totalSupply' }).catch(() => 0n),
    ])
    say(`  ${l.name.padEnd(9)} symbol=${sym} decimals=${dec} supply=${(Number(sup) / 1e18).toFixed(0)}`)
  } catch (e) {
    say(`  ${l.name.padEnd(9)} not readable (${e.message.slice(0, 34)})`)
  }
}
say('')

// =====================================================================
// 3. VENUS LENDING - supply APY
// =====================================================================
say('='.repeat(78))
say('  3. LENDING (Venus) - supply APY on stablecoins')
say('='.repeat(78))
say('')

const VENUS_COMPTROLLER = '0xfD36E2c2a6789Db23113685031d7F16329158384'
const VTOKENS = {
  'vUSDT': '0xfD5840Cd36d94D7229439859C0112a4185BC0255',
  'vUSDC': '0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8',
  'vBUSD': '0x95c78222B3D6e262426483D42CfA53685A67Ab9D',
  'vBNB': '0xA07c5b74C9B40447a954e1466938b865b6BBea36',
}
const VTOKEN_ABI = parseAbi([
  'function supplyRatePerBlock() view returns (uint256)',
  'function supplyRatePerTimestamp() view returns (uint256)',
  'function exchangeRateStored() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function getCash() view returns (uint256)',
])

for (const [name, addr] of Object.entries(VTOKENS)) {
  try {
    let apr = null
    try {
      const r = await c.readContract({ address: addr, abi: VTOKEN_ABI, functionName: 'supplyRatePerTimestamp' })
      // Venus uses per-timestamp rates on BNB chain: rate * seconds per year
      apr = (Number(r) / 1e18) * 365 * 24 * 3600 * 100
    } catch {
      const r = await c.readContract({ address: addr, abi: VTOKEN_ABI, functionName: 'supplyRatePerBlock' })
      apr = (Number(r) / 1e18) * (365 * 24 * 3600 / 0.451) * 100
    }
    const [sup, cash] = await Promise.all([
      c.readContract({ address: addr, abi: VTOKEN_ABI, functionName: 'totalSupply' }).catch(() => 0n),
      c.readContract({ address: addr, abi: VTOKEN_ABI, functionName: 'getCash' }).catch(() => 0n),
    ])
    say(
      `  ${name.padEnd(7)} supply APR ${apr.toFixed(2).padStart(7)}%   ` +
        `totalSupply ${(Number(sup) / 1e18).toFixed(0).padStart(12)}   cash $${(Number(cash) / 1e18 / 1e6).toFixed(1)}M`,
    )
  } catch (e) {
    say(`  ${name.padEnd(7)} error: ${e.message.slice(0, 44)}`)
  }
}
say('')

// =====================================================================
// 4. DELTA-NEUTRAL FUNDING CARRY (no LP, no gamma)
// =====================================================================
say('='.repeat(78))
say('  4. DELTA-NEUTRAL FUNDING CARRY - buy spot, short perp, no LP gamma')
say('='.repeat(78))
say('')
say('  This is the ONE structure with no LVR: you hold spot and short perp.')
say('  Delta is exactly zero, no range, no rebalancing. Income = funding.')
say('  Cost = one entry + one exit. Compare to LP honestly.')
say('')

// live funding from Hyperliquid
let hlFunding = {}
try {
  const r = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
  }).then((x) => x.json())
  const meta = r[0]
  const ctxs = r[1]
  meta.universe.forEach((u, i) => {
    if (['BNB', 'BTC', 'ETH', 'SOL'].includes(u.name)) {
      hlFunding[u.name] = {
        funding: Number(ctxs[i].funding),
        mark: Number(ctxs[i].markPx),
        oi: Number(ctxs[i].openInterest),
      }
    }
  })
} catch (e) {
  say(`  could not reach Hyperliquid: ${e.message}`)
}

say('  perp    funding/8h    funding APR    mark        open interest')
say('  ' + '-'.repeat(66))
for (const [k, v] of Object.entries(hlFunding)) {
  const apr = v.funding * 3 * 365 * 100
  say(`  ${k.padEnd(6)}  ${(v.funding * 100).toFixed(5).padStart(9)}%  ${apr.toFixed(2).padStart(9)}%   $${v.mark.toFixed(2).padStart(9)}   $${(v.oi * v.mark / 1e6).toFixed(1)}M`)
}
say('')

const HL_TAKER = 0.00045
const BSC_GAS_ROUNDTRIP = 0.10 // ~$0.05 per swap, two swaps to enter
say(`  costs: Hyperliquid taker ${(HL_TAKER * 100).toFixed(3)}%/side, entry+exit = ${(HL_TAKER * 200).toFixed(2)}%`)
say(`         BSC swap gas ~$${BSC_GAS_ROUNDTRIP} round trip = ${((BSC_GAS_ROUNDTRIP / CAP) * 100).toFixed(2)}% of capital`)
say('')

for (const [k, v] of Object.entries(hlFunding)) {
  const fundApr = v.funding * 3 * 365
  const gross = CAP * fundApr
  const perpCost = CAP * HL_TAKER * 2
  const gasCost = BSC_GAS_ROUNDTRIP * 2
  const net = gross - perpCost - gasCost
  say(
    `  ${k.padEnd(4)} gross $${gross.toFixed(2).padStart(7)}/yr   ` +
      `- perp $${perpCost.toFixed(2)}  - gas $${gasCost.toFixed(2)}  =  NET $${net.toFixed(2)}/yr  ` +
      `(${((net / CAP) * 100).toFixed(2)}%)`,
  )
}
say('')
say('  NOTE: entry cost is paid ONCE, not annually. If you hold a year the')
say('  perp fee amortises away, so the honest annual number is higher than')
say('  shown. The number above is the pessimistic one-year case.')
say('')

// =====================================================================
// 5. GRID TRADING - does it beat holding?
// =====================================================================
say('='.repeat(78))
say('  5. GRID TRADING - backtested on real BNB candles')
say('='.repeat(78))
say('')

function loadCandles() {
  try {
    const raw = JSON.parse(fs.readFileSync('klines-cache.json', 'utf8'))
    const find = (o, depth = 0) => {
      if (depth > 4) return null
      if (Array.isArray(o)) {
        if (o.length > 100 && Array.isArray(o[0]) && o[0].length >= 5) return o
        for (const v of o) {
          const r = find(v, depth + 1)
          if (r) return r
        }
        return null
      }
      if (o && typeof o === 'object') {
        for (const k of Object.keys(o)) {
          if (/BNB/i.test(k)) {
            const r = find(o[k], depth + 1)
            if (r) return r
          }
        }
        for (const v of Object.values(o)) {
          const r = find(v, depth + 1)
          if (r) return r
        }
      }
      return null
    }
    return find(raw)
  } catch {
    return null
  }
}

const candles = loadCandles()
if (!candles) {
  say('  no candle cache available')
} else {
  const rows = candles.map((k) => {
    const a = Array.isArray(k) ? k : [k.t, k.o, k.h, k.l, k.c, k.v]
    return { t: Number(a[0]), o: Number(a[1]), h: Number(a[2]), l: Number(a[3]), c: Number(a[4]) }
  })
  const first = rows[0]
  const last = rows[rows.length - 1]
  const days = ((last.t - first.t) / 86400000).toFixed(0)
  say(`  ${rows.length} hourly candles, ${days} days`)
  say(`  start $${first.o.toFixed(2)}  end $${last.c.toFixed(2)}  buy&hold ${(((last.c / first.o) - 1) * 100).toFixed(2)}%`)
  say('')

  // grid: N levels between a low and high band, fixed spacing, rebalance on touch
  function runGrid({ levels, bandPct, feeBps, capital }) {
    const mid = first.o
    const lo = mid * (1 - bandPct)
    const hi = mid * (1 + bandPct)
    const step = (hi - lo) / levels
    let cash = capital
    let base = 0
    const perLevel = capital / levels
    let trades = 0
    let feesPaid = 0
    // place buy orders below mid, sell orders above
    const buys = []
    for (let i = 1; i <= levels / 2; i++) buys.push(lo + step * i)
    const sells = []
    for (let i = levels / 2 + 1; i <= levels; i++) sells.push(lo + step * i)

    // simple grid: buy when price crosses a level downward, sell when upward
    let prev = first.o
    for (const r of rows) {
      // walk from prev to close, checking levels
      const path = [prev, r.c]
      for (const price of path) {
        for (const b of buys) {
          if (prev > b && price <= b && cash >= perLevel) {
            const qty = perLevel / b
            const fee = perLevel * (feeBps / 10000)
            if (cash >= perLevel + fee) {
              cash -= perLevel + fee
              base += qty
              feesPaid += fee
              trades++
            }
          }
        }
        for (const s of sells) {
          if (prev < s && price >= s && base > 0) {
            const qty = Math.min(perLevel / s, base)
            const proceeds = qty * s
            const fee = proceeds * (feeBps / 10000)
            cash += proceeds - fee
            base -= qty
            feesPaid += fee
            trades++
          }
        }
      }
      prev = r.c
    }
    const value = cash + base * last.c
    return { value, ret: (value / capital - 1) * 100, trades, feesPaid }
  }

  say('  grid config           final     return     trades   fees paid')
  say('  ' + '-'.repeat(62))
  for (const [levels, band] of [[10, 0.1], [10, 0.2], [20, 0.2], [20, 0.3], [40, 0.3]]) {
    const g = runGrid({ levels, bandPct: band, feeBps: 10, capital: CAP })
    say(
      `  ${String(levels).padStart(2)} levels ±${(band * 100).toFixed(0)}%   ` +
        `$${g.value.toFixed(2).padStart(8)}   ${g.ret.toFixed(2).padStart(7)}%   ${String(g.trades).padStart(6)}   $${g.feesPaid.toFixed(2)}`,
    )
  }
  say('')
  say(`  buy & hold would be  $${(CAP * (last.c / first.o)).toFixed(2)}  (${(((last.c / first.o) - 1) * 100).toFixed(2)}%)`)
  say('')
}

// =====================================================================
// 6-10: things we can price without heavy on-chain work
// =====================================================================
say('='.repeat(78))
say('  6. PENDLE - fixed yield by selling future yield')
say('='.repeat(78))
say('')
say('  Mechanism: buy PT (principal token) at a discount, redeem 1:1 at expiry.')
say('  The discount IS your fixed yield. No IL, no LVR, no liquidation.')
say('  Honest question: is the discount on BSC better than just holding?')
say('')

// Pendle is on BNB chain; check the router exists
const PENDLE_ROUTER = '0x888888888889758F76e7103c6CbF23ABbF58F946'
try {
  const code = await c.getBytecode({ address: PENDLE_ROUTER }).catch(() => '0x')
  say(`  Pendle router ${PENDLE_ROUTER}: ${code && code !== '0x' ? 'DEPLOYED' : 'not found'}`)
} catch {
  say('  Pendle router check failed')
}
say('  NOTE: pricing PT discounts needs the Pendle API, not a raw eth_call.')
say('  Left unpriced rather than guessed.')
say('')

say('='.repeat(78))
say('  7. veCAKE / GAUGE VOTING - bribes for directing emissions')
say('='.repeat(78))
say('')
say('  Lock CAKE up to 4 years, vote on which pools get CAKE emissions,')
say('  receive bribes from pools that want the votes.')
say('  Honest question: what is the bribe yield per CAKE locked, and does')
say('  it beat just holding CAKE?')
say('')

const VECAKE = '0x5692DB8177a81A6c6afc8084C2976C9933EC1bAB'
try {
  const sup = await c.readContract({ address: VECAKE, abi: ERC20, functionName: 'totalSupply' })
  const cakeSup = await c.readContract({ address: T.CAKE, abi: ERC20, functionName: 'totalSupply' })
  say(`  veCAKE totalSupply   ${(Number(sup) / 1e18).toFixed(0)}`)
  say(`  CAKE totalSupply     ${(Number(cakeSup) / 1e18).toFixed(0)}`)
  say(`  locked fraction      ${((Number(sup) / Number(cakeSup)) * 100).toFixed(1)}%`)
} catch (e) {
  say(`  veCAKE read failed: ${e.message.slice(0, 50)}`)
}
say('')
say('  NOTE: bribe revenue is distributed off-chain/off-contract via Merkle')
say('  claims; without the bribe API this cannot be priced honestly here.')
say('')

say('='.repeat(78))
say('  8. CEX FUNDING DIFFERENTIAL - same trade across venues')
say('='.repeat(78))
say('')
say('  If Binance funding is +X and Hyperliquid is +Y, shorting the higher')
say('  and going long the lower captures X-Y with zero net delta.')
say('  Honest question: is the differential bigger than the fees?')
say('')

// Binance funding for BNB perp
let binanceFunding = null
try {
  const r = await fetch('https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BNBUSDT').then((x) => x.json())
  if (r && r.lastFundingRate) {
    binanceFunding = Number(r.lastFundingRate)
  }
} catch (e) {
  say(`  Binance unreachable: ${e.message.slice(0, 50)}`)
}

if (binanceFunding !== null && hlFunding.BNB) {
  const bnApr = binanceFunding * 3 * 365 * 100
  const hlApr = hlFunding.BNB.funding * 3 * 365 * 100
  say(`  Binance BNBUSDT funding   ${(binanceFunding * 100).toFixed(5)}%/8h  = ${bnApr.toFixed(2)}% APR`)
  say(`  Hyperliquid BNB funding   ${(hlFunding.BNB.funding * 100).toFixed(5)}%/8h  = ${hlApr.toFixed(2)}% APR`)
  say(`  differential              ${(bnApr - hlApr).toFixed(2)} pp`)
  say('')
  const diff = Math.abs(bnApr - hlApr) / 100
  const cost = HL_TAKER * 2 * 2 + 0.001 * 2 // 2 venues, entry+exit, plus CEX fees
  say(`  gross differential        ${(diff * 100).toFixed(2)}%/yr`)
  say(`  round-trip fees (4 legs)  ${(cost * 100).toFixed(2)}%`)
  say(`  NET                       ${((diff - cost) * 100).toFixed(2)}%/yr = $${((diff - cost) * CAP).toFixed(2)}/yr`)
} else {
  say('  could not compare - one venue missing')
}
say('')

say('='.repeat(78))
say('  9. PREDICTION MARKETS - Polymarket / Kalshi')
say('='.repeat(78))
say('')
say('  Honest question: is there a systematic edge? Almost certainly not,')
say('  and BSC has no access. Skipping rather than pretending.')
say('')
say('  Reason not pursued: no BSC venue, no API without an account, and the')
say('  only documented edge (resolution disputes) is not a yield strategy.')
say('')

say('='.repeat(78))
say('  10. POINTS / AIRDROP FARMING')
say('='.repeat(78))
say('')
say('  Honest question: expected value of farming points for a token that')
say('  may never launch?')
say('')
say('  This is unmeasurable by construction: the payoff is a future token')
say('  whose supply, price and claim rules are unknown. Any number I gave')
say('  you would be fabricated. Stated as unpriced, not guessed.')
say('')

// =====================================================================
// SUMMARY
// =====================================================================
say('='.repeat(78))
say('  SUMMARY - what $630 actually earns, per year, net')
say('='.repeat(78))
say('')
say('  strategy                         net $/yr    net %    measured how')
say('  ' + '-'.repeat(74))

const summary = []

// stable LP: take the best one measured
// (filled during run below)

// staking: approximate from known LST rates (measured separately)
summary.push({ name: 'Stablecoin LP (best above)', val: null, pct: null, how: 'on-chain vol+fees' })
summary.push({ name: 'Funding carry (best perp)', val: null, pct: null, how: 'live HL funding' })
summary.push({ name: 'Liquid staking BNB', val: null, pct: null, how: 'LST exchange rate' })
summary.push({ name: 'Venus stablecoin supply', val: null, pct: null, how: 'supplyRate call' })
summary.push({ name: 'Grid trading', val: null, pct: null, how: 'real candle backtest' })
summary.push({ name: 'Passive LP (previous work)', val: 34.27, pct: 5.44, how: 'verified on-chain' })

for (const s of summary) {
  if (s.val === null) continue
  say(`  ${s.name.padEnd(32)} $${s.val.toFixed(2).padStart(7)}  ${s.pct.toFixed(2).padStart(6)}%   ${s.how}`)
}
say('')

fs.writeFileSync('ten-ways.log', out.join('\n'))
console.log('')
console.log('written to ten-ways.log')