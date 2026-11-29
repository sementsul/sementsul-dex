import { createPublicClient, http, toFunctionSelector, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const MC = '0x556B9306565093C855AEA9AE92A594704c2Cd59e'
const CAKE = '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82'

const ERC20 = [
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'totalSupply', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
]

const cakePx = parseFloat((await (await fetch('https://api.binance.com/api/v3/ticker/price?symbol=CAKEUSDT')).json()).price)
const bnbPx = parseFloat((await (await fetch('https://api.binance.com/api/v3/ticker/price?symbol=BNBUSDT')).json()).price)

console.log('=== cross-check the emission figure independently ===')
console.log('')
const mcBal = await client.readContract({ address: CAKE, abi: ERC20, functionName: 'balanceOf', args: [MC] })
const supply = await client.readContract({ address: CAKE, abi: ERC20, functionName: 'totalSupply' })
console.log(`  CAKE price        : $${cakePx.toFixed(3)}`)
console.log(`  CAKE totalSupply  : ${(Number(supply) / 1e18 / 1e6).toFixed(1)}M`)
console.log(`  CAKE held by MCv3 : ${(Number(mcBal) / 1e18).toFixed(0)}`)
console.log('')

const PER_DAY = 3049.4
console.log(`  my computed emission: ${PER_DAY.toFixed(0)} CAKE/day`)
console.log(`  runway from MC balance alone: ${(Number(mcBal) / 1e18 / PER_DAY).toFixed(1)} days`)
console.log('  (Pancake tops this up periodically, so runway is not a cap - but a')
console.log('   balance far below one day of emissions would mean my figure is too')
console.log('   high, and a balance of years would mean it is too low.)')
console.log('')

// annual emission as share of supply - a smell test
const annualPct = (PER_DAY * 365) / (Number(supply) / 1e18) * 100
console.log(`  annual emission as share of supply: ${annualPct.toFixed(2)}%`)
console.log('  Pancake has been deflationary since 2023, so a small figure is right.')
console.log('')

// ---------------------------------------------------------------- per $700

console.log('=== what $700 earns from MasterChef V3 alone ===')
console.log('')
console.log('  Emission is split by allocPoint, then by your share of STAKED liquidity.')
console.log('  Staked TVL is not fully observable from RPC, so I give the range.')
console.log('')

const POOLS = {
  'BTCB/WBNB 0.05% (pid 55)': { alloc: 1929, tvlUsd: 20934071, stakedHint: 0.79 },
  'WBNB/USDT 0.05% (pid 5)': { alloc: 1607, tvlUsd: 4245656, stakedHint: null },
}
const TOTAL_ALLOC = 9981
const TOTAL_CAKE_DAY = PER_DAY
const CAP = 700

for (const [name, p] of Object.entries(POOLS)) {
  const cakeDay = TOTAL_CAKE_DAY * (p.alloc / TOTAL_ALLOC)
  const usdYr = cakeDay * cakePx * 365
  console.log(`  ${name}`)
  console.log(`    pool emission: ${cakeDay.toFixed(0)} CAKE/day = $${(cakeDay * cakePx).toFixed(0)}/day`)
  if (p.stakedHint) {
    const stakedTvl = p.tvlUsd * p.stakedHint
    const apr = (usdYr / stakedTvl) * 100
    const perYr = (CAP * apr) / 100
    console.log(`    staked TVL ~$${(stakedTvl / 1e6).toFixed(2)}M (${(p.stakedHint * 100).toFixed(0)}% of pool)`)
    console.log(`    APR for a depositor: ${apr.toFixed(2)}%`)
    console.log(`    on $${CAP}: $${(perYr / 365).toFixed(3)}/day, $${(perYr / 12).toFixed(2)}/month, $${perYr.toFixed(2)}/year`)
    p.apr = apr
  } else {
    // unknown staked share: show the full band
    for (const frac of [1, 0.5, 0.25]) {
      const stakedTvl = p.tvlUsd * frac
      const apr = (usdYr / stakedTvl) * 100
      const perYr = (CAP * apr) / 100
      console.log(`    if ${(frac * 100).toFixed(0).padStart(3)}% staked -> APR ${apr.toFixed(2).padStart(5)}% -> $${(perYr / 12).toFixed(2).padStart(5)}/month`)
    }
    p.aprBand = [1, 0.5, 0.25].map((f) => (usdYr / (p.tvlUsd * f)) * 100)
  }
  console.log('')
}

// ---------------------------------------------------------------- costs

console.log('=== the costs that eat it ===')
console.log('')
const gasRebal = 300000
const gasUsd = (gasRebal * 0.05e-9) * bnbPx
console.log(`  one rebalance (remove + add + restake): ~${gasRebal.toLocaleString()} gas = $${gasUsd.toFixed(4)}`)
console.log('')
console.log('  how often you must rebalance a +/-5% range:')
const SIG = { 'BTCB/WBNB': 0.03122, 'WBNB/USDT': 0.04311 }
for (const [pair, s] of Object.entries(SIG)) {
  const tau = (0.05 / s) ** 2
  const perYear = 365 / tau
  const cost = perYear * gasUsd
  console.log(`    ${pair.padEnd(11)} every ${tau.toFixed(1)} days = ${perYear.toFixed(0)}/yr -> $${cost.toFixed(2)}/yr in gas`)
}
console.log('')
console.log('  Plus the IL realised at each rebalance, which is not gas and is much')
console.log('  larger: leaving a +/-5% range means the position is 100% the asset')
console.log('  that moved against you, and re-entering buys it back at the new price.')
console.log('')

console.log('=== is there income at all? ===')
console.log('')
const aprBtc = (TOTAL_CAKE_DAY * (1929 / TOTAL_ALLOC) * cakePx * 365) / (20934071 * 0.79) * 100
const perMoBtc = (CAP * aprBtc) / 100 / 12
console.log(`  YES, but small and positive-only on paper:`)
console.log(`    MasterChef V3 on BTCB/WBNB: ${aprBtc.toFixed(2)}% APR = $${perMoBtc.toFixed(2)}/month on $${CAP}`)
console.log('')
console.log(`  That is $${(perMoBtc / 30).toFixed(3)} per day, and one rebalance costs`)
console.log(`  $${gasUsd.toFixed(4)} of gas - about ${(gasUsd / (perMoBtc / 30)).toFixed(1)}x a day of emission.`)
console.log('')
const rebalYr = 365 / ((0.05 / 0.03122) ** 2)
const gasYr = rebalYr * gasUsd
const incomeYr = (CAP * aprBtc) / 100
console.log(`  gas per year on rebalancing: $${gasYr.toFixed(2)}`)
console.log(`  farm income per year       : $${incomeYr.toFixed(2)}`)
console.log(`  gas as share of income     : ${((gasYr / incomeYr) * 100).toFixed(1)}%`)
console.log('')
if (incomeYr > gasYr) {
  console.log(`  -> farm income still exceeds rebalance GAS by $${(incomeYr - gasYr).toFixed(2)}/yr,`)
  console.log('     but that is before IL, which is far larger.')
} else {
  console.log('  -> farm income does NOT cover rebalance gas. Net negative before IL.')
}
console.log('')
console.log('  And this ignores IL entirely. In a +/-5% range on a pair with')
console.log('  sigma_day 3.12%, leaving the range costs several percent of the')
console.log('  position - orders of magnitude more than the 2% the farm pays.')
console.log('')

// ---------------------------------------------------------------- IL at exit

console.log('=== how much does ONE exit from the +/-5% range cost? ===')
console.log('')
// Value of a concentrated position spanning [lo,hi] relative to holding the
// same initial value, when price reaches the edge. Centre price = 1.
function ilAtEdge(lo, hi, edge) {
  const sqA = Math.sqrt(lo)
  const sqB = Math.sqrt(hi)
  const L = 1 / (2 - sqA - 1 / sqB)
  let vPos
  if (edge <= lo) vPos = L * (1 / sqA - 1 / sqB) * edge
  else if (edge >= hi) vPos = L * (sqB - sqA)
  else {
    const sq = Math.sqrt(edge)
    vPos = L * (2 * sq - sqA - edge / sqB)
  }
  const vHodl = 0.5 * (1 + edge)
  return (vPos / vHodl - 1) * 100
}
for (const [label, lo, hi] of [['+/-5%', 0.95, 1.05], ['+/-10%', 0.90, 1.10]]) {
  console.log(`  ${label.padEnd(6)} at -edge: ${ilAtEdge(lo, hi, lo).toFixed(2)}%   at +edge: ${ilAtEdge(lo, hi, hi).toFixed(2)}%   (vs HODL)`)
}
console.log('')
const il5 = Math.abs(ilAtEdge(0.95, 1.05, 1.05))
console.log(`  One exit from +/-5% costs ~${il5.toFixed(2)}% of the position.`)
console.log(`  That is ${(il5 / aprBtc).toFixed(1)} YEARS of farm rewards lost in a single exit.`)
console.log(`  With ~${rebalYr.toFixed(0)} exits per year, the IL dominates completely.`)
console.log('')
console.log('=== so: is there income? ===')
console.log('')
console.log(`  On paper, yes: ${aprBtc.toFixed(2)}%/yr = $${perMoBtc.toFixed(2)}/month on $${CAP}.`)
console.log(`  In practice, one exit costs ~${il5.toFixed(1)}% versus HODL, which is ${(il5 / aprBtc).toFixed(1)} years`)
console.log('  of farm rewards. The rewards are real and JIT-proof; they are also')
console.log('  far too small to pay for the risk the position actually carries.')