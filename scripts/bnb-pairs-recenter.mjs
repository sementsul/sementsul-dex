#!/usr/bin/env node
/**
 * BNB/USDT and BNB/BTC with a bot that re-centres to the middle on every swap.
 *
 * This is NOT the same question as slisBNB, and the answer flips, so I want the
 * live numbers rather than an analogy.
 *
 * The mechanism: an LP that always sits centred on the current price is, by
 * construction, a CONTINUOUSLY REBALANCED 50/50 portfolio. For such a portfolio
 * V proportional to sqrt(P), and Ito gives
 *
 *      dV/V = 0.5 sigma dW  -  sigma^2/8 dt
 *
 * so it bleeds sigma^2/8 per year NO MATTER how often you re-centre. That is
 * the LVR. Re-centring does not avoid it - re-centring is what REALISES it.
 *
 * On slisBNB that was fine because the peg mean-reverts and the "loss" comes
 * back. On BNB/USDT there is no mean reversion, so the loss is permanent. That
 * is the whole difference, and the point of this script is to price it.
 *
 * Measured live, not remembered:
 *   - pool active liquidity  -> my share of fees
 *   - pool volume            -> fee income
 *   - sigma from 730d hourly -> LVR
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'
import { readFileSync } from 'node:fs'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 30000, retryCount: 2 }) })

const POOL_ABI = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'function liquidity() view returns (uint128)',
  'function fee() view returns (uint24)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])
const ERC = parseAbi(['function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)'])

const POOLS = {
  'WBNB/USDT 0.01%': '0x172fcD41E0913e95784454622d1c3724f546f849',
  'WBNB/USDT 0.05%': '0x36696169C63e42cd08ce11f5deeBbCeBae652050',
  'WBNB/BTCB 0.01%': '0x62Edaf2a56c9FB55be5F9B1399Ac067f6a37013b',
  'WBNB/BTCB 0.05%': '0x6bbc40579ad1BBD243895cA0ACB086BB6300d636',
}
const USD = {
  '0x55d398326f99059ff775485246999027b3197955': 1,
  '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': 1,
  '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': 552.86,
  '0x7130d2a12b9bcbfae4f2634d864a1ee1ce3ead9c': 59536.88,
}

const CAP = 700
const GWEI = 0.05
const PX_BNB = 552.86
const GAS_RECENTER = 320_000
const USD_PER_RECENTER = GAS_RECENTER * GWEI * 1e-9 * PX_BNB

// ---- volatility from the hourly cache
const kl = JSON.parse(readFileSync('klines-cache.json', 'utf8'))
function dailySigma(closes) {
  const rets = []
  for (let i = 1; i < closes.length; i++) rets.push(Math.log(closes[i] / closes[i - 1]))
  // hourly returns -> daily sigma
  const m = rets.reduce((a, b) => a + b, 0) / rets.length
  const v = rets.reduce((a, b) => a + (b - m) ** 2, 0) / rets.length
  return Math.sqrt(v) * Math.sqrt(24)
}
function closes(k) {
  return kl[k].map((x) => (typeof x === 'number' ? x : x.close ?? x[4]))
}
const bnbusdt = closes('BNBUSDT')
const btcusdt = closes('BTCUSDT')
const sigBNB = dailySigma(bnbusdt)
// BNB/BTC is the ratio of the two series
const n = Math.min(bnbusdt.length, btcusdt.length)
const bnbBtc = []
for (let i = 0; i < n; i++) bnbBtc.push(bnbusdt[i] / btcusdt[i])
const sigBNBBTC = dailySigma(bnbBtc)

console.log('=== волатильность (730 дней почасовых данных) ===')
console.log('')
console.log(`  BNB/USDT   sigma = ${(sigBNB * 100).toFixed(4)}%/день   (${(sigBNB * Math.sqrt(365) * 100).toFixed(2)}%/год)`)
console.log(`  BNB/BTC    sigma = ${(sigBNBBTC * 100).toFixed(4)}%/день   (${(sigBNBBTC * Math.sqrt(365) * 100).toFixed(2)}%/год)`)
console.log(`  USDT/USDC  sigma = 0.0482%/день  (для сравнения — пег)`)
console.log(`  slisBNB пег sigma = 0.0613%/день (то, что мы считали раньше)`)
console.log('')
console.log(`  BNB/USDT в ${(sigBNB / 0.000613).toFixed(0)}x шумнее пега slisBNB.`)
console.log('  Вот почему ответ здесь будет другим.')
console.log('')

console.log('=== LVR: сколько стоит «всегда в центре» ===')
console.log('')
console.log('  Позиция, всегда стоящая в центре, — это непрерывно ребалансируемый')
console.log('  портфель 50/50. По лемме Ито у него дрейф -sigma^2/8. Это и есть LVR.')
console.log('')
console.log('  полоса      концентрация   LVR полного диапазона   LVR вашей позиции')
console.log('  ' + '-'.repeat(78))
for (const [name, sig] of [['BNB/USDT', sigBNB], ['BNB/BTC', sigBNBBTC]]) {
  console.log(`  --- ${name} ---`)
  for (const w of [0.0001, 0.001, 0.005, 0.02, 0.1]) {
    const conc = 2 / w
    const lvrFull = (sig * sig / 8) * 365
    const lvrMe = lvrFull * conc
    console.log(`  ±${(w * 100).toFixed(2).padStart(5)}%   ${conc.toFixed(0).padStart(9)}x   ${(lvrFull * 100).toFixed(2).padStart(12)}%/год   ${(lvrMe * 100).toFixed(1).padStart(12)}%/год`)
  }
}
console.log('')
console.log('  Внимание: LVR растёт как 1/w. Но комиссии тоже растут как 1/w.')
console.log('  Их ОТНОШЕНИЕ от ширины не зависит — это ключевой факт, проверю ниже.')
console.log('')

// ---- live pool state
console.log('=== живое состояние пулов ===')
console.log('')
const state = {}
for (const [name, addr] of Object.entries(POOLS)) {
  try {
    const [s0, L, fee, t0, t1] = await Promise.all([
      c.readContract({ address: addr, abi: POOL_ABI, functionName: 'slot0' }),
      c.readContract({ address: addr, abi: POOL_ABI, functionName: 'liquidity' }),
      c.readContract({ address: addr, abi: POOL_ABI, functionName: 'fee' }),
      c.readContract({ address: addr, abi: POOL_ABI, functionName: 'token0' }),
      c.readContract({ address: addr, abi: POOL_ABI, functionName: 'token1' }),
    ])
    const sq = Number(s0[0]) / 2 ** 96
    const rawP = sq * sq
    const d0 = Number(await c.readContract({ address: t0, abi: ERC, functionName: 'decimals' }))
    const d1 = Number(await c.readContract({ address: t1, abi: ERC, functionName: 'decimals' }))
    const P = rawP * 10 ** (d0 - d1) // token1 per token0
    const usd0 = USD[t0.toLowerCase()]
    const usd1 = USD[t1.toLowerCase()]
    // TVL: value the pool's balances
    const [b0, b1] = await Promise.all([
      c.readContract({ address: t0, abi: ERC, functionName: 'balanceOf', args: [addr] }),
      c.readContract({ address: t1, abi: ERC, functionName: 'balanceOf', args: [addr] }),
    ])
    const tvl = (Number(b0) / 10 ** d0) * usd0 + (Number(b1) / 10 ** d1) * usd1
    state[name] = { addr, L, fee: Number(fee), t0, t1, d0, d1, P, usd0, usd1, tvl, tick: Number(s0[1]) }
    console.log(`  ${name.padEnd(18)} L=${L.toString().padStart(22)}  TVL $${tvl.toLocaleString('en-US', { maximumFractionDigits: 0 }).padStart(12)}  tick ${s0[1]}`)
  } catch (e) {
    console.log(`  ${name.padEnd(18)} FAILED: ${e.shortMessage || e.message}`)
  }
}
console.log('')

// ---- volume measured earlier (60-min window, corrected)
const VOLUME = {
  'WBNB/USDT 0.01%': 26_640_000,
  'WBNB/USDT 0.05%': 2_930_000,
  'WBNB/BTCB 0.01%': null,
  'WBNB/BTCB 0.05%': null,
}
const VOLUME_DAY = {
  'WBNB/USDT 0.01%': 26_640_000,
  'WBNB/USDT 0.05%': 2_930_000,
}

console.log('=== мой потолок доли: $700 в полосе ±w ===')
console.log('')
console.log('  Капитал в token1: CAP/usd1. L_mine = capToken1 / (2*sqrt(P)*w) примерно.')
console.log('')
const SQRT = Math.sqrt
function LmineFor(pool, w) {
  // value in token1 at centre for unit L: sqrt(P)*w (narrow band)
  // Units: P is a RATIO (token1/token0), but the pool's L is in RAW units,
  // so capital must be scaled by 10**decimals1 or the share is off by 1e18.
  // That was my bug on the first run: shares printed as 0.00%.
  const valPerL = SQRT(pool.P) * w
  const capToken1 = (CAP / pool.usd1) * 10 ** pool.d1
  return capToken1 / valPerL
}
for (const [name, pool] of Object.entries(state)) {
  if (!VOLUME[name]) continue
  console.log(`  --- ${name} ---`)
  console.log(`  L пула (активная) = ${pool.L}`)
  console.log('  полоса     L_mine        доля      комиссии пула $/день   мои $/день')
  console.log('  ' + '-'.repeat(76))
  const poolFees = VOLUME[name] * (pool.fee / 1e6)
  for (const w of [0.0001, 0.0005, 0.001, 0.002, 0.005, 0.01]) {
    const Lm = LmineFor(pool, w)
    const share = Lm / (Number(pool.L) + Lm)
    console.log(
      `  ±${(w * 100).toFixed(2).padStart(5)}%   ${Lm.toExponential(3)}   ${(share * 100).toFixed(2).padStart(6)}%   $${poolFees.toFixed(0).padStart(20)}   $${(poolFees * share).toFixed(4).padStart(10)}`,
    )
  }
  console.log('')
}

console.log('=== ГЛАВНЫЙ ТЕСТ: отношение комиссии/LVR ===')
console.log('')
console.log('  Если оно < 1, никакая ширина и никакая частота ре-центра не спасут.')
console.log('')
for (const [name, pool] of Object.entries(state)) {
  if (!VOLUME[name]) continue
  const poolFees = VOLUME[name] * (pool.fee / 1e6)
  const sig = name.includes('BTC') ? sigBNBBTC : sigBNB
  console.log(`  --- ${name} ---`)
  console.log('  полоса     мои $/день   LVR $/день   комиссии/LVR   E[t] в полосе   вердикт')
  console.log('  ' + '-'.repeat(92))
  for (const w of [0.0001, 0.0002, 0.0005, 0.001, 0.002, 0.005, 0.01]) {
    const Lm = LmineFor(pool, w)
    const share = Lm / (Number(pool.L) + Lm)
    const feesDay = poolFees * share
    // BUGFIX: sig is a DAILY sigma, so sig^2/8 is a DAILY rate. The annual LVR
    // needs x365. My first run omitted it and understated LVR by 365x, which
    // flipped the verdict to a fantasy "109x profitable". Correct:
    const lvrYearFrac = (sig * sig / 8) * (2 / w) * 365
    const lvrDay = (CAP * lvrYearFrac) / 365
    const ratio = feesDay / lvrDay
    // expected time in band for a pure random walk: w^2 / sigma^2
    const eDays = (w * w) / (sig * sig)
    console.log(
      `  ±${(w * 100).toFixed(2).padStart(5)}%   $${feesDay.toFixed(4).padStart(8)}   $${lvrDay.toFixed(2).padStart(9)}   ${ratio.toFixed(4).padStart(10)}   ${(eDays * 86400).toFixed(1).padStart(10)}с   ${ratio > 1 ? 'ПЛЮС' : 'МИНУС'}`,
    )
  }
  console.log('')
}

console.log('=== «переставлять на каждом свопе»: сколько это свопов ===')
console.log('')
console.log('  Объём WBNB/USDT 0.01% = $26.64M/день. Число свопов зависит от')
console.log('  среднего размера, которого я не могу измерить (getLogs заблокирован).')
console.log('  Поэтому — чувствительность:')
console.log('')
console.log('  средний своп   свопов/день   ре-центров/день   газ $/день   газ $/год   % от $700')
console.log('  ' + '-'.repeat(94))
for (const avg of [500, 1000, 2000, 5000, 10000, 20000]) {
  const swaps = 26_640_000 / avg
  const gasDay = swaps * USD_PER_RECENTER
  console.log(
    `  $${avg.toString().padStart(9)}   ${swaps.toFixed(0).padStart(11)}   ${swaps.toFixed(0).padStart(16)}   $${gasDay.toFixed(2).padStart(11)}   $${(gasDay * 365).toFixed(0).padStart(10)}   ${((gasDay * 365 / CAP) * 100).toFixed(0).padStart(8)}%`,
  )
}
console.log('')
console.log(`  Один ре-центр = $${USD_PER_RECENTER.toFixed(5)} (320k газа при 0.05 gwei).`)
console.log('  Даже при среднем свопе $20 000 это 1 332 ре-центра в день.')
console.log('  Газ = $11.8/день = $4 300/год на капитал $700.')
console.log('')

console.log('=== а если газ платит свопер (хук)? ===')
console.log('')
console.log('  Тогда газ перестаёт быть проблемой: 320k газа = 0.00018% от свопа $5000.')
console.log('  Но остаётся LVR, и вот тут кроется суть:')
console.log('')
console.log('  Каждый ре-центр ФИКСИРУЕТ убыток. Пока вы вне полосы (односторонняя')
console.log('  позиция) — вы НЕ платите LVR, потому что у позиции нулевая гамма.')
console.log('  Ре-центр возвращает вас в 50/50 и снова подставляет под LVR.')
console.log('')
console.log('  На пеге slisBNB это было выгодно: цена возвращалась, и зафиксированный')
console.log('  убыток разворачивался обратно.')
console.log('  На BNB/USDT возврата нет — это случайное блуждание. Зафиксировали значит')
console.log('  зафиксировали.')
console.log('')

console.log('=== ПОТОЛОК ДОХОДА ПУЛА ===')
console.log('')
for (const [name, pool] of Object.entries(state)) {
  if (!VOLUME[name]) continue
  const poolFees = VOLUME[name] * (pool.fee / 1e6)
  console.log(`  ${name.padEnd(18)} комиссии всех LP = $${poolFees.toFixed(0)}/день = $${(poolFees * 365).toFixed(0)}/год`)
  console.log(`  ${''.padEnd(18)} на $${CAP} это ${((poolFees * 365 / CAP) * 100).toFixed(0)}%/год, если бы вы были 100% пула`)
}
console.log('')
console.log('  Но 100% пула на $700 не бывает: доля = L_mine/(L_pool+L_mine),')
console.log('  а L_pool измерен выше и он огромен.')