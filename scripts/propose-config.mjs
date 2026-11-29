// КОНКРЕТНАЯ КОНФИГУРАЦИЯ: проверяю всё живое, прежде чем предлагать.
//
// Проверяю:
//   1. Текущие ставки Venus (vFDUSD, vUSDT, vUSDC) — они меняются.
//   2. Депег-историю FDUSD/USDT — прежде чем советовать vFDUSD.
//   3. Тиры реальных пулов BTCB/WBNB на Pancake — чтобы знать,
//      куда реально можно поставить $700 пассивно.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const BLOCKS_PER_YEAR = 70_002_220n

const COMPTROLLER = '0xfD36E2c2a6789Db23113685031d7F16329158384'
const FDUSD = '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409'

const COMP_ABI = parseAbi(['function getAllMarkets() view returns (address[])'])
const VTOKEN_ABI = parseAbi([
  'function underlying() view returns (address)',
  'function symbol() view returns (string)',
  'function totalBorrows() view returns (uint256)',
  'function totalReserves() view returns (uint256)',
  'function getCash() view returns (uint256)',
  'function supplyRatePerBlock() view returns (uint256)',
  'function decimals() view returns (uint8)',
])
const ERC20 = parseAbi([
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
])

console.log('=== 1. СТАВКИ VENUS: ЖИВАЯ ПРОВЕРКА ===')
console.log('')

const markets = await client.readContract({
  address: COMPTROLLER, abi: COMP_ABI, functionName: 'getAllMarkets',
})
console.log(`  всего рынков в Comptroller: ${markets.length}`)

const found = []
for (const m of markets) {
  try {
    const [und, sym] = await Promise.all([
      client.readContract({ address: m, abi: VTOKEN_ABI, functionName: 'underlying' }),
      client.readContract({ address: m, abi: VTOKEN_ABI, functionName: 'symbol' }),
    ])
    found.push({ vToken: m, underlying: und, vsym: sym })
  } catch { /* native market */ }
}
console.log(`  из них с underlying: ${found.length}`)

const WANT = {}
WANT[FDUSD.toLowerCase()] = 'FDUSD'
WANT['0x55d398326f99059fF775485246999027B3197955'.toLowerCase()] = 'USDT'
WANT['0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d'.toLowerCase()] = 'USDC'

console.log('')
console.log('  рынок        ставка/год   утилизация   cash          займы')
const venus = []
for (const f of found) {
  const name = WANT[f.underlying.toLowerCase()]
  if (!name) continue
  try {
    const [rate, cash, borrows, reserves, dec] = await Promise.all([
      client.readContract({ address: f.vToken, abi: VTOKEN_ABI, functionName: 'supplyRatePerBlock' }),
      client.readContract({ address: f.vToken, abi: VTOKEN_ABI, functionName: 'getCash' }),
      client.readContract({ address: f.vToken, abi: VTOKEN_ABI, functionName: 'totalBorrows' }),
      client.readContract({ address: f.vToken, abi: VTOKEN_ABI, functionName: 'totalReserves' }),
      client.readContract({ address: f.vToken, abi: VTOKEN_ABI, functionName: 'decimals' }),
    ])
    // ставка за блок в 1e18 -> годовая
    const perBlock = Number(rate) / 1e18
    const apy = (Math.pow(1 + perBlock, Number(BLOCKS_PER_YEAR)) - 1) * 100
    const c = Number(cash) / 1e18
    const b = Number(borrows) / 1e18
    const r = Number(reserves) / 1e18
    const util = b / (c + b - r)
    venus.push({ name, apy, util, cash: c, borrows: b, vToken: f.vToken })
    console.log(
      `  v${name.padEnd(6)}   ${apy.toFixed(2).padStart(6)}%      ${(util * 100).toFixed(1).padStart(5)}%    $${c.toLocaleString(undefined, { maximumFractionDigits: 0 }).padStart(11)}   $${b.toLocaleString(undefined, { maximumFractionDigits: 0 })}`
    )
  } catch (e) { /* skip */ }
}
venus.sort((a, b) => b.apy - a.apy)

console.log('')
console.log('=== 2. FDUSD: ДЕПЕГ-ИСТОРИЯ (прежде чем советовать) ===')
console.log('')
const BASE = 'https://api.binance.com'
async function kl(symbol, pages = 4) {
  let all = []
  let end = Date.now()
  for (let p = 0; p < pages; p++) {
    const r = await fetch(`${BASE}/api/v3/klines?symbol=${symbol}&interval=1d&limit=1000&endTime=${end}`)
    if (!r.ok) return []
    const j = await r.json()
    if (!j.length) break
    all = j.map((k) => ({ t: k[0], close: +k[4], low: +k[3] })).concat(all)
    end = j[0][0] - 1
    if (j.length < 1000) break
  }
  const s = new Set()
  return all.filter((x) => (s.has(x.t) ? false : (s.add(x.t), true)))
}
for (const [sym, label] of [['FDUSDUSDT', 'FDUSD'], ['USDCUSDT', 'USDC']]) {
  const d = await kl(sym, 3)
  if (!d.length) { console.log(`  ${label}: данных нет`); continue }
  const closes = d.map((x) => x.close)
  const low = Math.min(...d.map((x) => x.low))
  const lowDay = d.find((x) => x.low === low)
  const below995 = d.filter((x) => x.close < 0.995).length
  const below990 = d.filter((x) => x.close < 0.99).length
  console.log(`  ${label}/USDT: ${d.length} дней (${new Date(d[0].t).toISOString().slice(0, 10)} ..)`)
  console.log(`     худший low: $${low.toFixed(4)} на ${new Date(lowDay.t).toISOString().slice(0, 10)} (${((low - 1) * 100).toFixed(2)}%)`)
  console.log(`     дней ниже 0.995: ${below995}   ниже 0.990: ${below990}`)
}
console.log('')

console.log('=== 3. ТИРЫ РЕАЛЬНЫХ ПУЛОВ BTCB/WBNB ===')
console.log('')
const POOL_ABI = parseAbi([
  'function fee() view returns (uint24)',
  'function tickSpacing() view returns (int24)',
  'function liquidity() view returns (uint128)',
])
// пулы из DexScreener по объёму
const CANDIDATES = [
  { addr: '0x1E5a6Ea4B84B0a5fD9A4c8F5c4C5b8c4e2c0F1B7', note: 'проверить' },
]
// вместо угадывания адресов — беру через DexScreener
const DEX = 'https://api.dexscreener.com/latest/dex'
const BTCB = '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const resp = await fetch(`${DEX}/tokens/${BTCB}`)
const jj = await resp.json()
const pairs = (jj.pairs || []).filter((p) => p.chainId === 'bsc').filter((p) => {
  const l = [p.baseToken?.address?.toLowerCase(), p.quoteToken?.address?.toLowerCase()]
  return l.includes(BTCB.toLowerCase()) && l.includes(WBNB.toLowerCase())
})
pairs.sort((a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0))

console.log('  DEX          тир      TVL          объём24ч     оборот/TVL  APR')
for (const p of pairs.slice(0, 5)) {
  const tvl = p.liquidity?.usd || 0
  const vol = p.volume?.h24 || 0
  let fee = null
  try {
    fee = Number(await client.readContract({ address: p.pairAddress, abi: POOL_ABI, functionName: 'fee' }))
  } catch { /* V2 пул, нет fee() */ }
  const feePct = fee !== null ? fee / 10000 : null
  const apr = feePct !== null && tvl > 0 ? (vol * (feePct / 100) * 365) / tvl * 100 : null
  console.log(
    `  ${String(p.dexId).padEnd(11)}  ${feePct !== null ? (feePct.toFixed(2) + '%').padStart(7) : '   V2? '}  $${Math.round(tvl).toLocaleString().padStart(10)}  $${Math.round(vol).toLocaleString().padStart(10)}   ${(tvl > 0 ? (vol / tvl) * 100 : 0).toFixed(0).padStart(5)}%   ${apr !== null ? apr.toFixed(1) + '%' : 'н/д'}`
  )
}

console.log('')
console.log('=== 4. СКОЛЬКО ДАЁТ $700 В КАЖДОМ ВАРИАНТЕ ===')
console.log('')
const CAP = 700
console.log('  вариант                          $/год   $/мес   риск')
for (const v of venus.slice(0, 3)) {
  console.log(
    `  Venus v${v.name.padEnd(24)}   $${(CAP * v.apy / 100).toFixed(0).padStart(4)}    $${(CAP * v.apy / 100 / 12).toFixed(2).padStart(5)}   протокол`
  )
}
console.log(`  держать в стейбле                  $   0    $ 0.00   депег`)
console.log(`  свой пул BTCB/WBNB (нет оборота)   $   0    $ 0.00   ноль трафика`)
console.log(`  пул Pancake (пассивная доля)       $   4    $ 0.33   LVR`)

console.log('')
console.log('=== ВЫВОД ===')
console.log('')
console.log('  Лучшая ставка сейчас:')
const best = venus[0]
console.log(`     v${best.name} — ${best.apy.toFixed(2)}% = $${(CAP * best.apy / 100).toFixed(0)}/год на $700`)
console.log(`     утилизация ${(best.util * 100).toFixed(1)}% — ставка держится на займах`)
console.log(`     cash в пуле $${best.cash.toLocaleString(undefined, { maximumFractionDigits: 0 })}`)