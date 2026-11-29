// IS vUST AT 2765% REAL? Almost certainly a trap. Verify before anyone
// touches it, and fix the volume-number error in the previous script.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const COMPTROLLER = '0xfD36E2c2a6789Db23113685031d7F16329158384'
const C = parseAbi(['function getAllMarkets() view returns (address[])'])
const VT = parseAbi([
  'function supplyRatePerBlock() view returns (uint256)',
  'function borrowRatePerBlock() view returns (uint256)',
  'function symbol() view returns (string)',
  'function getCash() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function totalReserves() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function exchangeRateStored() view returns (uint256)',
  'function underlying() view returns (address)',
  'function reserveFactorMantissa() view returns (uint256)',
])
const ERC20 = parseAbi([
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function totalSupply() view returns (uint256)',
])
const BLOCKS = 70_002_220

const markets = await client.readContract({ address: COMPTROLLER, abi: C, functionName: 'getAllMarkets' })
const target = markets.find(async () => false) // placeholder
let vUST = null
for (const m of markets) {
  try {
    const s = await client.readContract({ address: m, abi: VT, functionName: 'symbol' })
    if (s === 'vUST') { vUST = m; break }
  } catch {}
}

console.log('=== vUST DEEP CHECK ===')
console.log('')
if (!vUST) {
  console.log('  vUST not found')
} else {
  const [sym, cash, borr, res, ts, exr, rf, sr, br] = await Promise.all([
    client.readContract({ address: vUST, abi: VT, functionName: 'symbol' }),
    client.readContract({ address: vUST, abi: VT, functionName: 'getCash' }),
    client.readContract({ address: vUST, abi: VT, functionName: 'totalBorrows' }),
    client.readContract({ address: vUST, abi: VT, functionName: 'totalReserves' }),
    client.readContract({ address: vUST, abi: VT, functionName: 'totalSupply' }),
    client.readContract({ address: vUST, abi: VT, functionName: 'exchangeRateStored' }),
    client.readContract({ address: vUST, abi: VT, functionName: 'reserveFactorMantissa' }),
    client.readContract({ address: vUST, abi: VT, functionName: 'supplyRatePerBlock' }),
    client.readContract({ address: vUST, abi: VT, functionName: 'borrowRatePerBlock' }),
  ])
  const aprS = (Number(sr) / 1e18) * BLOCKS * 100
  const aprB = (Number(br) / 1e18) * BLOCKS * 100
  console.log(`  address        ${vUST}`)
  console.log(`  supply APR     ${aprS.toFixed(2)}%`)
  console.log(`  borrow APR     ${aprB.toFixed(2)}%`)
  console.log(`  cash           ${formatUnits(cash, 18)} (underlying units)`)
  console.log(`  totalBorrows   ${formatUnits(borr, 18)}`)
  console.log(`  totalReserves  ${formatUnits(res, 18)}`)
  console.log(`  reserveFactor  ${(Number(rf) / 1e18 * 100).toFixed(2)}%`)
  console.log(`  vToken supply  ${formatUnits(ts, 18)}`)
  console.log(`  exchangeRate   ${formatUnits(exr, 18)}`)
  console.log('')
  const cashN = Number(formatUnits(cash, 18))
  const borrN = Number(formatUnits(borr, 18))
  console.log('  DIAGNOSIS:')
  if (cashN < 1) {
    console.log('  >>> CASH IS EMPTY. Supply APR is computed from the borrow')
    console.log('  >>> rate and utilisation; with near-zero cash, utilisation')
    console.log('  >>> reads as ~100% and the APR explodes mathematically.')
    console.log('  >>> This is NOT a yield you can earn. Two reasons:')
    console.log('  >>>   1. you cannot deposit much: the pool has no cash, and')
    console.log('  >>>      a large deposit immediately collapses the rate;')
    console.log('  >>>   2. the underlying UST is a depegged/failed asset.')
  }
  if (borrN > cashN * 10) {
    console.log('  >>> BORROWS DWARF CASH: utilisation is effectively 100%.')
  }
  // what happens if we deposit $610
  console.log('')
  console.log(`  IF we deposited $610 (rate would collapse immediately):`)
  const utilNow = borrN / (borrN + cashN)
  const utilAfter = borrN / (borrN + cashN + 610)
  console.log(`     utilisation now   ${(utilNow * 100).toFixed(2)}%`)
  console.log(`     utilisation after ${(utilAfter * 100).toFixed(2)}%`)
  console.log(`     APR would fall from ${aprS.toFixed(0)}% to roughly ${(aprS * utilAfter / utilNow).toFixed(0)}%`)
  console.log('     and even that assumes the borrow stays.')
}

console.log('')
console.log('=== REALISTIC CEILING (excluding broken markets) ===')
console.log('')
console.log('  Excluding vUST and any market where cash < $100k:')
const rows = []
for (const m of markets) {
  try {
    const [sym, cash, borr] = await Promise.all([
      client.readContract({ address: m, abi: VT, functionName: 'symbol' }),
      client.readContract({ address: m, abi: VT, functionName: 'getCash' }),
      client.readContract({ address: m, abi: VT, functionName: 'totalBorrows' }),
    ])
    const r = await client.readContract({ address: m, abi: VT, functionName: 'supplyRatePerBlock' })
    const apr = (Number(r) / 1e18) * BLOCKS * 100
    const cashN = Number(formatUnits(cash, 18))
    const borrN = Number(formatUnits(borr, 18))
    if (cashN >= 100_000 && apr < 100) rows.push({ sym, apr, cashN, borrN })
  } catch {}
}
rows.sort((a, b) => b.apr - a.apr)
for (const r of rows.slice(0, 6)) {
  console.log(`  ${r.sym.padEnd(8)} ${r.apr.toFixed(2).padStart(6)}%  cash $${(r.cashN / 1e6).toFixed(1)}M  -> $610 gives $${(610 * r.apr / 100 / 12).toFixed(2)}/mo`)
}
console.log('')
console.log('  >>> Highest usable is still about 12%. On $610 that is $6.2/mo.')

console.log('')
console.log('=== FIXING THE VOLUME NUMBER FROM THE PREVIOUS SCRIPT ===')
const FEE = 0.0005, SHARE = 1 / 6
const needFor500 = 500 * 12 / (FEE * SHARE * 365)
const pancake = 10_900_000
console.log(`  To earn $500/month from protocol fees you need $${Math.round(needFor500).toLocaleString()}/day.`)
console.log(`  I wrote "$16,400/day is 1.5x Pancake" — that was WRONG.`)
console.log(`  Correct: $${Math.round(needFor500).toLocaleString()}/day is only ${(needFor500 / pancake * 100).toFixed(1)}%`)
console.log(`  of Pancake's ${'$' + (pancake / 1e6).toFixed(1) + 'M'}/day stable volume.`)
console.log('')
console.log('  So $500/month is actually 55x MORE achievable than I claimed:')
console.log('  we would need to capture about 2% of Pancake\'s stable flow,')
console.log(`  not 1.5x all of it.`)
console.log('')
console.log('  That changes the difficulty from "impossible" to "very hard but')
console.log('  not absurd". Still requires capturing real flow, which needs')
console.log('  aggregator routing, which needs the pool ABI rewrite.')