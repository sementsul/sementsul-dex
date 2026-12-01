#!/usr/bin/env node
/**
 * MEASURE the pools that actually exist for the three claimed groups.
 *
 * Discovery already established:
 *   WBNB/ankrBNB  NO POOL at any fee tier, no V2 pair  -> claim cannot be tested
 *   WBNB/stkBNB   NO POOL at any fee tier, no V2 pair  -> claim cannot be tested
 *   ETH/wstETH    EXISTS (0.01%, 0.05%)
 *   BTCB/WBTC     EXISTS (0.01%, 0.05%, 0.25%)
 *   WBNB/BNBx     EXISTS (0.05%, 0.25%)
 *   WBNB/slisBNB  EXISTS (0.01%, 0.05%, 0.25%)
 *   BTCB/ETH      EXISTS, ETH/WBNB EXISTS  (already measured, re-measured here
 *                 so all numbers in one window are comparable)
 *
 * 60-minute feeGrowthGlobal window, same method as the run that reproduced
 * the $1.04 BTCB/USDT figure correctly.
 */
import { createPublicClient, http, formatUnits, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 1 }) })
const POOL = parseAbi([
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
  'function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)',
])
const ERC = parseAbi(['function decimals() view returns (uint8)', 'function symbol() view returns (string)', 'function balanceOf(address) view returns (uint256)'])

const PX = {}
for (const s of ['BNBUSDT', 'ETHUSDT', 'BTCUSDT']) {
  const r = await (await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${s}`)).json()
  PX[s.replace('USDT', '')] = Number(r.price)
}
const usdOf = (sym) =>
  sym === 'WBNB' || sym === 'BNBx' || sym === 'slisBNB' || sym === 'ankrBNB' || sym === 'stkBNB'
    ? PX.BNB
    : sym === 'ETH' || sym === 'wstETH' || sym === 'weETH'
      ? PX.ETH
      : sym === 'BTCB' || sym === 'WBTC' || sym === 'LBTC' || sym === 'SolvBTC'
        ? PX.BTC
        : 1

const POOLS = [
  // group 1: liquid staking
  ['WBNB/slisBNB 0.01%', '0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F'],
  ['WBNB/slisBNB 0.05%', '0x9474e972F49605315763c296B122CBB998b615Cf'],
  ['WBNB/slisBNB 0.25%', '0x38a6D2bD9936D6B19e70Fa695B8Cf639A4E5c50A'],
  ['WBNB/BNBx 0.05%', '0x77B27c351B13Dc6a8A16Cc1d2E9D5e7F9873702E'],
  ['WBNB/BNBx 0.25%', '0x2eE3c6bb9EC414a1dA205B9D037248A4ada5b949'],
  ['ETH/wstETH 0.01%', '0x6CB5392B9CA52d7a0E6940e82d29087361360eC3'],
  ['ETH/wstETH 0.05%', '0xD7B6b8735c30eF029D45131eFb982fb3D0773c48'],
  // group 2: wrapped BTC
  ['BTCB/WBTC 0.01%', '0xd27517e1cE43A8E73DC1fdd532d836AdDDc9b842'],
  ['BTCB/WBTC 0.05%', '0x7972A5D0665A82bBe062B2A71c1352d48452c160'],
  ['BTCB/WBTC 0.25%', '0x595287122018D39f6614C5B468e588E95BE5b911'],
  // group 3: correlated majors
  ['BTCB/ETH 0.05%', '0x4BBA1018b967e59220b22Ca03f68821A3276c9a6'],
  ['ETH/WBNB 0.05%', '0xD0e226f674bBf064f54aB47F42473fF80DB98CBA'],
]

async function snap(addr) {
  const [g0, g1, liq, t0, t1, fee, slot0] = await Promise.all([
    c.readContract({ address: addr, abi: POOL, functionName: 'feeGrowthGlobal0X128' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'feeGrowthGlobal1X128' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'liquidity' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'token0' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'token1' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'fee' }),
    c.readContract({ address: addr, abi: POOL, functionName: 'slot0' }),
  ])
  const [d0, d1, s0, s1, b0, b1] = await Promise.all([
    c.readContract({ address: t0, abi: ERC, functionName: 'decimals' }),
    c.readContract({ address: t1, abi: ERC, functionName: 'decimals' }),
    c.readContract({ address: t0, abi: ERC, functionName: 'symbol' }),
    c.readContract({ address: t1, abi: ERC, functionName: 'symbol' }),
    c.readContract({ address: t0, abi: ERC, functionName: 'balanceOf', args: [addr] }),
    c.readContract({ address: t1, abi: ERC, functionName: 'balanceOf', args: [addr] }),
  ])
  const sqrtP = Number(slot0[0]) / 2 ** 96
  const rawPrice = sqrtP * sqrtP * 10 ** (d0 - d1)
  return {
    g0, g1, liq, t0, t1, fee, d0, d1, s0, s1, b0, b1, sqrtP, rawPrice,
    tvl: Number(formatUnits(b0, d0)) * usdOf(s0) + Number(formatUnits(b1, d1)) * usdOf(s1),
  }
}

const state = []
for (const [label, addr] of POOLS) {
  const s = await snap(addr)
  state.push({ label, addr, s })
  console.log(`${label.padEnd(20)} TVL $${s.tvl.toLocaleString('en-US', { maximumFractionDigits: 0 }).padStart(12)}  L=${Number(s.liq).toExponential(3)}  ${s.s0}/${s.s1}`)
}
console.log('')

const WINDOW = 60
const start = state.map((x) => ({ g0: x.s.g0, g1: x.s.g1 }))
const t0 = Date.now()
console.log(`sampling for ${WINDOW} minutes...`)
await new Promise((r) => setTimeout(r, WINDOW * 60 * 1000))
const elapsed = (Date.now() - t0) / 60000
console.log(`elapsed ${elapsed.toFixed(1)} min`)
console.log('')

const out = []
for (let i = 0; i < state.length; i++) {
  const st = state[i]
  const e = await snap(st.addr)
  const d0 = e.g0 - start[i].g0
  const d1 = e.g1 - start[i].g1
  const Lraw = Number(e.liq)
  const f0 = ((Number(d0) * Lraw) / 2 ** 128) / 10 ** e.d0
  const f1 = ((Number(d1) * Lraw) / 2 ** 128) / 10 ** e.d1
  const usd = f0 * usdOf(e.s0) + f1 * usdOf(e.s1)
  const perDay = (usd / elapsed) * 1440
  const feeRate = Number(e.fee) / 1e6
  out.push({ ...st, e, perDay, feeRate, volDay: feeRate > 0 ? perDay / feeRate : 0 })
}

console.log('=== MEASURED POOL ECONOMICS (60 minutes) ===')
console.log('')
console.log('  pool                  TVL        fees/day    volume/day   vol/TVL')
console.log('  ' + '-'.repeat(72))
for (const o of out) {
  console.log(
    `  ${o.label.padEnd(19)}  $${(o.e.tvl / 1e6).toFixed(2).padStart(6)}M   $${o.perDay.toFixed(0).padStart(9)}   $${(o.volDay / 1e6).toFixed(2).padStart(7)}M   ${(o.volDay / o.e.tvl).toFixed(2).padStart(5)}x`,
  )
}
console.log('')

// persist for the income stage
import fs from 'node:fs'
fs.writeFileSync(
  'claim-measure.json',
  JSON.stringify(
    out.map((o) => ({
      label: o.label,
      addr: o.addr,
      tvl: o.e.tvl,
      feesDay: o.perDay,
      volDay: o.volDay,
      feeRate: o.feeRate,
      L: Number(o.e.liq),
      rawPrice: o.e.rawPrice,
      d0: o.e.d0,
      d1: o.e.d1,
      s0: o.e.s0,
      s1: o.e.s1,
      usd0: usdOf(o.e.s0),
      usd1: usdOf(o.e.s1),
    })),
    null,
    2,
  ),
)
console.log('saved claim-measure.json')