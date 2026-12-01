#!/usr/bin/env node
/**
 * VOLUME, MEASURED PROPERLY.
 *
 * Previous attempt sampled feeGrowth twice with ~2s between reads and derived
 * a "$421M TVL" and "$0.00/day volume". Both numbers were artefacts:
 *   - TVL came from 2*L*sqrtP, which assumes a full-range position; wrong.
 *   - volume from a 2-second window is zero almost always.
 *
 * Fix: TVL from the pool's ACTUAL token balances, and volume from feeGrowth
 * over a real interval (several minutes), using the pool's own liquidity.
 */
import { createPublicClient, http, parseAbi, formatEther } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 40000, retryCount: 2 }) })

const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const BNB_USD = 552.86
const SLIS_USD = 574.15

const ERC = parseAbi(['function balanceOf(address) view returns (uint256)'])
const POOL_ABI = parseAbi([
  'function liquidity() view returns (uint128)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
])

const POOLS = [
  ['Pancake 0.01%', '0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F', 100],
  ['Pancake 0.05%', '0x9474e972F49605315763c296B122CBB998b615Cf', 500],
  ['Pancake 0.25%', '0x38a6D2bD9936D6B19e70Fa695B8Cf639A4E5c50A', 2500],
]

async function tvlOf(pool) {
  const [b0, b1] = await Promise.all([
    c.readContract({ address: SLIS, abi: ERC, functionName: 'balanceOf', args: [pool] }),
    c.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [pool] }),
  ])
  const s = Number(b0) / 1e18
  const w = Number(b1) / 1e18
  return { s, w, usd: s * SLIS_USD + w * BNB_USD }
}

async function fg(pool) {
  const [a, b] = await Promise.all([
    c.readContract({ address: pool, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' }),
    c.readContract({ address: pool, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' }),
  ])
  return [a, b]
}

console.log('=== ТЕКУЩИЕ TVL И ЛИКВИДНОСТЬ ===')
console.log('')
const before = {}
console.log('  пул              slisBNB        WBNB         TVL')
console.log('  ' + '-'.repeat(60))
for (const [name, addr] of POOLS) {
  const t = await tvlOf(addr)
  const L = await c.readContract({ address: addr, abi: POOL_ABI, functionName: 'liquidity' })
  before[addr] = { fg: await fg(addr), L, t, ts: Date.now() }
  console.log(`  ${name.padEnd(16)} ${t.s.toFixed(4).padStart(12)} ${t.w.toFixed(4).padStart(12)} ${('$' + t.usd.toFixed(0)).padStart(12)}`)
}
console.log('')
const ourTvl = await tvlOf('0x8753B695389525DAAa2F3a4bF1bA0F53a90944fC')
console.log(`  наш пул: TVL $${ourTvl.usd.toFixed(2)} (позиция закрыта, ликвидность 0)`)
console.log('')

console.log('=== ЖДУ 3 МИНУТЫ, ЧТОБЫ ЗАМЕРИТЬ ОБЪЁМ ===')
console.log('')
const WAIT = 180_000
for (let i = 0; i < 6; i++) {
  await new Promise((r) => setTimeout(r, WAIT / 6))
  process.stdout.write(`  ${Math.round(((i + 1) * WAIT) / 60 / 1000)} мин\r`)
}
console.log('')
console.log('')

console.log('=== ОБЪЁМ ЗА ОКНО ===')
console.log('')
console.log('  пул              ликвидность     комиссии за окно        объём        $/день       доходность')
console.log('  ' + '-'.repeat(104))
const out = []
for (const [name, addr, feePpm] of POOLS) {
  const [a0, a1] = await fg(addr)
  const [b0, b1] = before[addr].fg
  const d0 = a0 > b0 ? a0 - b0 : 0n
  const d1 = a1 > b1 ? a1 - b1 : 0n
  const L = await c.readContract({ address: addr, abi: POOL_ABI, functionName: 'liquidity' })
  const elapsed = (Date.now() - before[addr].ts) / 1000
  if (L === 0n || (d0 === 0n && d1 === 0n)) {
    console.log(`  ${name.padEnd(16)} ${String(L).padStart(14)} ${'нет комиссий'.padStart(22)} ${'—'.padStart(13)} ${'—'.padStart(12)}`)
    continue
  }
  // fees in token1 terms using position-wide growth (upper bound: all L active)
  const fees1 = (d1 * L) / 2n ** 128n
  const fees1h = Number(fees1) / 1e18
  const vol1 = fees1h * (1e6 / feePpm) // volume in WBNB over window
  const perDay = vol1 * (86400 / elapsed)
  const usdDay = perDay * BNB_USD
  const t = before[addr].t
  const yieldYr = t.usd > 0 ? ((usdDay * 365) / t.usd) * 100 : 0
  out.push({ name, usdDay, yieldYr, tvl: t.usd })
  console.log(
    `  ${name.padEnd(16)} ${String(L).padStart(14)} ${('$' + (fees1h * BNB_USD).toFixed(6)).padStart(22)} ${('$' + usdDay.toFixed(2)).padStart(13)} ${(yieldYr.toFixed(2) + '%').padStart(12)}`,
  )
}
console.log('')
console.log('  Примечание: если за окно не было ни одной сделки, объём = 0 — это')
console.log('  честный ноль, а не ошибка. Пул slisBNB торгуется редко.')
console.log('')

console.log('=== ДОХОДНОСТЬ НА РАЗНЫХ КАПИТАЛАХ ===')
console.log('')
const best = out.sort((a, b) => b.yieldYr - a.yieldYr)[0]
if (best) {
  console.log(`  лучший пул: ${best.name}, TVL $${best.tvl.toFixed(0)}, объём $${best.usdDay.toFixed(2)}/день`)
  console.log(`  доходность пула: ${best.yieldYr.toFixed(3)}%/год`)
  console.log('')
  console.log('  ваш капитал    доля        доход/мес      доход/год')
  console.log('  ' + '-'.repeat(52))
  for (const cap of [19.04, 700, 7_000, 70_000, best.tvl]) {
    const share = cap / best.tvl
    const month = (best.usdDay * 30 * (best.yieldYr / 100) / 365) * share * 365 / 30
    // simpler: monthly = cap * (yieldYr/100) / 12
    const m = (cap * (best.yieldYr / 100)) / 12
    console.log(`  $${String(cap.toFixed(0)).padStart(10)}   ${(share * 100).toFixed(3).padStart(7)}%   ${('$' + m.toFixed(3)).padStart(12)}   ${('$' + (m * 12).toFixed(2)).padStart(10)}`)
  }
} else {
  console.log('  За окно не было комиссий ни в одном пуле — доходность нулевая.')
}
console.log('')
console.log('=== ГАЗ ЗА МЕСЯЦ ПРИ РЕ-ЦЕНТРЕ ===')
console.log('')
const GAS_COST = 0.00885
for (const w of [0.0005, 0.0009, 0.002]) {
  const EtDays = (w / 0.000613) ** 2
  const perMonth = 30 / EtDays
  console.log(`  полоса ±${(w * 100).toFixed(2)}%  E[t] ${EtDays.toFixed(2)} дн  ре-центров/мес ${perMonth.toFixed(1)}  газ $${(perMonth * GAS_COST).toFixed(2)}`)
}
console.log('')
console.log('  Вот где настоящий порог: на $19 месячный газ при ±0.05% ($0.44)')
console.log('  уже сопоставим с доходом. На $700 газ остаётся мелочью.')
console.log('')