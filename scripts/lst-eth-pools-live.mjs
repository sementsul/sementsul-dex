#!/usr/bin/env node
/**
 * Do the claimed pools exist, and how deep are they?
 * Read-only. No approvals, no transactions.
 */
import { createPublicClient, http, formatUnits, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 1 }) })
const V3F = '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865'
const V2F = '0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73'

const T = {
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  slisBNB: '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B',
  BNBx: '0x1bdd3Cf7F79cfB8EdbB955f20ad99211551BA275',
  ankrBNB: '0x52F24a5e03aee338Da5fd9Df68D2b6BABeab80DC',
  stkBNB: '0xc2E9d07F66A281B0dae4f48899f9639b2e0A32B0',
  ETH: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8',
  BTCB: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c',
  USDT: '0x55d398326f99059fF775485246999027B3197955',
}

const FEE = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const PAIR = parseAbi(['function getPair(address,address) view returns (address)'])
const POOL = parseAbi([
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)',
])
const ERC = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)'])

const PAIRS = [
  ['WBNB/slisBNB', T.WBNB, T.slisBNB],
  ['WBNB/BNBx', T.WBNB, T.BNBx],
  ['WBNB/ankrBNB', T.WBNB, T.ankrBNB],
  ['WBNB/stkBNB', T.WBNB, T.stkBNB],
  ['ETH/WBNB', T.ETH, T.WBNB],
  ['BTCB/ETH', T.BTCB, T.ETH],
]

const price = { WBNB: 558.8, ETH: null, BTCB: null }
const ethUsd = Number((await (await fetch('https://api.binance.com/api/v3/ticker/price?symbol=ETHUSDT')).json()).price)
const btcUsd = Number((await (await fetch('https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT')).json()).price)
const bnbUsd = Number((await (await fetch('https://api.binance.com/api/v3/ticker/price?symbol=BNBUSDT')).json()).price)
const USD = { [T.WBNB.toLowerCase()]: bnbUsd, [T.ETH.toLowerCase()]: ethUsd, [T.BTCB.toLowerCase()]: btcUsd, [T.USDT.toLowerCase()]: 1, [T.slisBNB.toLowerCase()]: bnbUsd, [T.BNBx.toLowerCase()]: bnbUsd, [T.ankrBNB.toLowerCase()]: bnbUsd, [T.stkBNB.toLowerCase()]: bnbUsd }
console.log(`live prices: BNB $${bnbUsd.toFixed(2)}, ETH $${ethUsd.toFixed(2)}, BTC $${btcUsd.toFixed(2)}`)
console.log('')

for (const [name, a, b] of PAIRS) {
  console.log(`--- ${name} ---`)
  let any = false
  for (const fee of [100, 500, 2500]) {
    let pool
    try {
      pool = await c.readContract({ address: V3F, abi: FEE, functionName: 'getPool', args: [a, b, fee] })
    } catch { continue }
    if (!pool || pool === '0x0000000000000000000000000000000000000000') continue
    any = true
    const [liq, t0, t1] = await Promise.all([
      c.readContract({ address: pool, abi: POOL, functionName: 'liquidity' }).catch(() => 0n),
      c.readContract({ address: pool, abi: POOL, functionName: 'token0' }).catch(() => null),
      c.readContract({ address: pool, abi: POOL, functionName: 'token1' }).catch(() => null),
    ])
    let tvl = 0
    let b0s = 0, b1s = 0
    if (t0 && t1) {
      const [bal0, bal1] = await Promise.all([
        c.readContract({ address: t0, abi: ERC, functionName: 'balanceOf', args: [pool] }).catch(() => 0n),
        c.readContract({ address: t1, abi: ERC, functionName: 'balanceOf', args: [pool] }).catch(() => 0n),
      ])
      const [d0, d1] = await Promise.all([
        c.readContract({ address: t0, abi: ERC, functionName: 'decimals' }).catch(() => 18),
        c.readContract({ address: t1, abi: ERC, functionName: 'decimals' }).catch(() => 18),
      ])
      b0s = Number(formatUnits(bal0, d0))
      b1s = Number(formatUnits(bal1, d1))
      tvl = b0s * (USD[t0.toLowerCase()] || 0) + b1s * (USD[t1.toLowerCase()] || 0)
    }
    console.log(`  V3 ${(fee / 10000).toFixed(2)}%  ${pool}`)
    console.log(`     L=${liq}  balances ${b0s.toFixed(4)} / ${b1s.toFixed(4)}  TVL $${tvl.toLocaleString('en-US', { maximumFractionDigits: 0 })}`)
  }
  let pair
  try {
    pair = await c.readContract({ address: V2F, abi: PAIR, functionName: 'getPair', args: [a, b] })
  } catch { pair = null }
  if (pair && pair !== '0x0000000000000000000000000000000000000000') {
    any = true
    console.log(`  V2 pair ${pair}`)
  }
  if (!any) console.log('  no pool found on Pancake')
  console.log('')
}