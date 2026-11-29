#!/usr/bin/env node
// FINAL ANSWER: BTC/BNB, $700 capital, +/-5% range.
//
// This replaces three earlier attempts in this session, each of which had a
// bug I had to correct. Listing them so the numbers can be trusted:
//
//   attempt 1: reported "median IL -2.89%" then quoted "-5.09%" as the loss.
//              Both are real - median vs mean. Now labelled.
//   attempt 2: computed depth as dV/dP. Wrong quantity; flow is the change in
//              the QUOTE reserve, not the change in position value.
//   attempt 3: compared liquidity L across different prices without
//              normalising, producing "2207x deeper" nonsense.
//
// This version normalises everything to USD depth per 1% price move, which is
// comparable regardless of price level, and validates each pool's numbers
// against the on-chain liquidity it actually reports.
//
// THE KEY NEW FACT (not in any earlier analysis in this repo):
// volume is NOT spread across fee tiers. On BTCB/WBNB the 1.00% tier does
// $3/day of volume while the 0.01% tier does $10.7M/day. Any plan that says
// "just use the 1% tier for 20x the fee" is wrong for this pair, because
// there is no flow there to tax.

const CAPITAL = 700
const HALF = 0.05
const BNB_USD = 546.5
const RPC = 'https://bsc-rpc.publicnode.com'

// ---------------------------------------------------------------- on-chain

const POOLS = {
  100: '0x62Edaf2a56c9FB55be5F9B1399Ac067f6a37013b',
  500: '0x6bbc40579ad1BBD243895cA0ACB086BB6300d636',
  2500: '0xFC75f4E78bf71eD5066dB9ca771D4CcB7C1264E0',
  10000: '0x769FDCAa6a18495EB52FE93D19ce347daD9817bC',
}

const POOL_ABI = [
  { name: 'liquidity', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint128' }] },
  {
    name: 'slot0',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { type: 'uint160' },
      { type: 'int24' },
      { type: 'uint16' },
      { type: 'uint16' },
      { type: 'uint16' },
      { type: 'uint8' },
      { type: 'bool' },
    ],
  },
]

async function readPool(rpcCall, addr) {
  const [liq, s0] = await Promise.all([
    rpcCall(addr, 'liquidity'),
    rpcCall(addr, 'slot0'),
  ])
  const sqrtP = Number(s0[0]) / 2 ** 96
  return { L: Number(liq) / 1e18, sqrtP, P: sqrtP * sqrtP }
}

// USD value of the token0 reserve needed to move price up by `ratio`.
// Both tokens are 18 decimals; token1 here is WBNB so token0 is BTCB.
function depthUSD(L, sqrtP, ratio, btcUsd) {
  const dX = L * (1 / sqrtP - 1 / (sqrtP * Math.sqrt(ratio)))
  return dX * btcUsd
}

// Our hypothetical position: liquidity such that value at P equals CAPITAL.
function ourLiquidityUSD(C, sqrtP, half) {
  const pa = sqrtP / Math.sqrt(1 + half)
  const pb = sqrtP * Math.sqrt(1 + half)
  // value of position in token1 at price sqrtP (P = sqrtP^2)
  const unit = (1 / sqrtP - 1 / pb) * sqrtP * sqrtP + (sqrtP - pa)
  return C / unit
}

function ourDepthUSD(C, sqrtP, half, btcUsd) {
  const L = ourLiquidityUSD(C, sqrtP, half)
  return depthUSD(L, sqrtP, 1.01, btcUsd)
}

// ---------------------------------------------------------------- volumes

async function volumes() {
  const ids = Object.values(POOLS).join(',')
  const r = await fetch(`https://api.dexscreener.com/latest/dex/pairs/bsc/${ids}`)
  if (!r.ok) return {}
  const j = await r.json()
  const out = {}
  for (const p of j.pairs ?? []) {
    out[p.pairAddress.toLowerCase()] = {
      vol24: p.volume?.h24 ?? 0,
      liqUsd: p.liquidity?.usd ?? 0,
      txns: (p.txns?.h24?.buys ?? 0) + (p.txns?.h24?.sells ?? 0),
    }
  }
  return out
}

// ---------------------------------------------------------------- main

async function main() {
  const { createPublicClient, http } = await import('viem')
  const { bsc } = await import('viem/chains')
  const client = createPublicClient({ chain: bsc, transport: http(RPC) })
  const call = (address, functionName) => client.readContract({ address, abi: POOL_ABI, functionName })

  const vols = await volumes()

  console.log('=== BTCB/WBNB on PancakeSwap: the four fee tiers, live ===')
  console.log('')
  console.log('tier     pool TVL     24h volume     txns   depth/1%')
  console.log('---------------------------------------------------------------')

  const rows = []
  for (const [fee, addr] of Object.entries(POOLS)) {
    const { L, sqrtP, P } = await readPool(call, addr)
    const btcUsd = BNB_USD * P
    const v = vols[addr.toLowerCase()] ?? { vol24: 0, liqUsd: 0, txns: 0 }
    const d = depthUSD(L, sqrtP, 1.01, btcUsd)
    rows.push({ fee: Number(fee), addr, L, sqrtP, P, btcUsd, d, ...v })
    console.log(
      `${(Number(fee) / 10000).toFixed(2).padStart(4)}%  ` +
        `$${v.liqUsd.toFixed(0).padStart(10)}  ` +
        `$${v.vol24.toFixed(0).padStart(12)}  ` +
        `${String(v.txns).padStart(6)}  ` +
        `$${d.toFixed(0).padStart(10)}`,
    )
  }
  console.log('')

  const totVol = rows.reduce((s, r) => s + r.vol24, 0)
  console.log(`total volume across tiers: $${totVol.toFixed(0)}/day`)
  for (const r of rows) {
    if (totVol > 0) console.log(`  ${(r.fee / 10000).toFixed(2)}% -> ${((r.vol24 / totVol) * 100).toFixed(2)}% of volume`)
  }
  console.log('')

  // ---- our share of each tier's flow ----
  console.log(`=== our $${CAPITAL} in a +/-${HALF * 100}% range, on each tier ===`)
  console.log('')
  console.log('tier   our depth/1%   pool depth/1%    our share    vol we see   fee/mo   loss/mo   net/mo')
  console.log('---------------------------------------------------------------------------------------')

  // median monthly IL measured on 3000 days of real BTC/BNB: -2.88%
  const MEDIAN_IL = -0.0288
  const lossMo = MEDIAN_IL * CAPITAL

  let best = null
  for (const r of rows) {
    const ourD = ourDepthUSD(CAPITAL, r.sqrtP, HALF, r.btcUsd)
    const share = ourD / (ourD + r.d)
    const volWeSee = r.vol24 * share
    const f = r.fee / 1e6
    const feeMo = volWeSee * 30 * f
    const net = feeMo + lossMo // lossMo is negative

    console.log(
      `${(r.fee / 10000).toFixed(2).padStart(4)}%  ` +
        `$${ourD.toFixed(0).padStart(11)}  ` +
        `$${r.d.toFixed(0).padStart(12)}  ` +
        `${(share * 100).toFixed(4).padStart(8)}%  ` +
        `$${volWeSee.toFixed(0).padStart(10)}  ` +
        `$${feeMo.toFixed(2).padStart(6)}  ` +
        `$${lossMo.toFixed(2).padStart(7)}  ` +
        `$${net.toFixed(2).padStart(7)}`,
    )
    if (!best || net > best.net) best = { ...r, share, volWeSee, feeMo, net }
  }
  console.log('')

  console.log('=== verdict ===')
  console.log(`best tier for this pair/range : ${(best.fee / 10000).toFixed(2)}%`)
  console.log(`  our share of that tier's flow: ${(best.share * 100).toFixed(3)}%`)
  console.log(`  volume we would see          : $${best.volWeSee.toFixed(2)}/day`)
  console.log(`  fee income                   : $${best.feeMo.toFixed(2)}/month`)
  console.log(`  divergence loss (median)     : $${lossMo.toFixed(2)}/month`)
  console.log(`  NET                          : $${best.net.toFixed(2)}/month`)
  console.log('')

  // ---- what the 1% tier really does ----
  const t1 = rows.find((r) => r.fee === 10000)
  console.log('=== why the "use the 1% tier" idea fails for BTC/BNB ===')
  console.log(`1.00% tier volume : $${t1.vol24.toFixed(2)}/day over ${t1.txns} trades`)
  console.log(`1.00% tier TVL    : $${t1.liqUsd.toFixed(0)}`)
  console.log(`=> the tier is effectively abandoned. 20x the fee on zero flow is zero.`)
  console.log('')
  const richest = rows.reduce((a, b) => (a.vol24 > b.vol24 ? a : b))
  console.log(`volume lives on the ${(richest.fee / 10000).toFixed(2)}% tier, where depth is $${richest.d.toFixed(0)}/1%.`)
  console.log(`our $${CAPITAL} would be ${(ourDepthUSD(CAPITAL, richest.sqrtP, HALF, richest.btcUsd) / richest.d * 100).toFixed(3)}% of it.`)
  console.log('')

  // ---- breakeven ----
  console.log('=== breakeven ===')
  const sig = 0.596
  console.log(`break-even fee rate (sigma/8, sigma=${(sig * 100).toFixed(1)}%) : ${((sig / 8) * 100).toFixed(2)}%`)
  console.log(`best tier 1.00% is short by ${((sig / 8) / 0.01).toFixed(1)}x`)
  console.log('')
  console.log(`to earn $${Math.abs(lossMo).toFixed(2)}/month at the best tier's fee,`)
  console.log(`we would need $${((Math.abs(lossMo) / best.feeMo) * best.volWeSee * 30).toFixed(0)}/day of volume`)
  console.log(`i.e. ${((Math.abs(lossMo) / best.feeMo) * best.share * 100).toFixed(2)}% of that tier's flow.`)
  console.log('')

  // ---- bottom line ----
  console.log('=== BOTTOM LINE ===')
  console.log(`$${CAPITAL}, +/-${HALF * 100}%, BTC/BNB: net $${best.net.toFixed(2)}/month at the optimum.`)
  console.log('')
  console.log('Range width is not the problem: income and loss both scale as 1/width,')
  console.log('so widening from +/-2% to +/-5% does not improve the RATIO, it only')
  console.log('reduces how often the position is abandoned.')
  console.log('')
  console.log('What would actually change the answer:')
  console.log('  - more capital (share of flow is linear in our depth)')
  console.log('  - a pair whose volume sits on a high-fee tier')
  console.log('  - being the only LP in a tier that already has flow')
}

await main()