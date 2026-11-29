// FINAL DECISION TABLE. Live Venus rates + all options compared.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const VTOKENS = {
  vFDUSD: '0xC4eF4229FEc74Ccfe17B2bdeF7715fAC740BA0ba',
  vUSDT: '0xfD5840Cd36d94D7229439859C0112a4185BC0255',
  vUSDC: '0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8',
}
const V = parseAbi([
  'function supplyRatePerBlock() view returns (uint256)',
  'function exchangeRateStored() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function getCash() view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function underlying() view returns (address)',
])
const BLOCKS_PER_YEAR = 70_002_220

// live prices
const px = async (s) =>
  Number((await (await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${s}`)).json()).price)
const BNB = await px('BNBUSDT')
const BTC = await px('BTCUSDT')

console.log('=== LIVE PRICES ===')
console.log(`  BTC $${BTC.toFixed(0)}   BNB $${BNB.toFixed(2)}   ratio ${(BTC / BNB).toFixed(2)}`)

console.log('')
console.log('=== LIVE VENUS SUPPLY RATES ===')
const rates = {}
for (const [name, addr] of Object.entries(VTOKENS)) {
  try {
    const [r, cash, borr, dec] = await Promise.all([
      client.readContract({ address: addr, abi: V, functionName: 'supplyRatePerBlock' }),
      client.readContract({ address: addr, abi: V, functionName: 'getCash' }),
      client.readContract({ address: addr, abi: V, functionName: 'totalBorrows' }),
      client.readContract({ address: addr, abi: V, functionName: 'decimals' }),
    ])
    const apr = (Number(r) / 1e18) * BLOCKS_PER_YEAR * 100
    const util = (Number(borr) / (Number(cash) + Number(borr))) * 100
    rates[name] = apr
    // getCash() returns UNDERLYING units (18 decimals), not vToken units.
    // Dividing by vToken decimals() was the old bug and inflated cash by 1e10.
    const cashUsd = Number(formatUnits(cash, 18))
    console.log(`  ${name.padEnd(7)} ${apr.toFixed(2).padStart(6)}%   util ${util.toFixed(1)}%   cash $${(cashUsd / 1e6).toFixed(2)}M`)
  } catch (e) {
    console.log(`  ${name}: ${e.message.slice(0, 60)}`)
  }
}

const CAP = 610
console.log('')
console.log(`=== OPTION A: $${CAP} -> Venus vFDUSD ===`)
const aprFD = rates.vFDUSD || 13.04
const incVenus = CAP * aprFD / 100
console.log(`  rate ${aprFD.toFixed(2)}%`)
console.log(`  income: $${incVenus.toFixed(2)}/year   $${(incVenus / 12).toFixed(2)}/month`)
console.log(`  risk: smart contract + stable depeg (FDUSD worst close $0.9860)`)
console.log(`  work: 25 minutes`)

console.log('')
console.log(`=== OPTION B: $${CAP} -> our BTCB/WBNB pool ===`)
console.log('  income   $0.66/month (+/-10%) or $0.91 (+/-5%)')
console.log('  loss     $24.89/month (+/-10%) or $29.67 (+/-5%)')
console.log(`  NET      ${(-24.89).toFixed(2)}/month = ${(-24.89 * 12).toFixed(0)}/year`)
console.log(`  work: createPool + swap + initializePrice + mint, and gas top-up`)

console.log('')
console.log(`=== OPTION C: symbolic pool $30 + rest to Venus ===`)
const SYM = 30
const ilRate = 24.89 / CAP      // IL per dollar per month at +/-10%
const incRate = 0.66 / CAP      // income per dollar per month at +/-10%
const symIl = SYM * ilRate
const symInc = SYM * incRate
const venusRest = (CAP - SYM) * aprFD / 100 / 12
console.log(`  pool $${SYM} at +/-10%: income $${symInc.toFixed(3)}/mo, loss $${symIl.toFixed(2)}/mo, net $${(symInc - symIl).toFixed(2)}/mo`)
console.log(`  Venus $${CAP - SYM}: +$${venusRest.toFixed(2)}/mo`)
console.log(`  TOTAL: $${(symInc - symIl + venusRest).toFixed(2)}/mo  = $${((symInc - symIl + venusRest) * 12).toFixed(0)}/year`)
console.log(`  plus one-off gas: createPool $0.09 + swap ~$0.05`)

console.log('')
console.log('=== COMPARISON ===')
const A = incVenus / 12
const B = -24.89
const C = symInc - symIl + venusRest
console.log('  option                              per month    per year')
console.log(`  A  all $610 in vFDUSD               +$${A.toFixed(2).padStart(6)}    +$${(A * 12).toFixed(0)}`)
console.log(`  B  all $610 in our pool             ${B.toFixed(2).padStart(7)}    ${(B * 12).toFixed(0)}`)
console.log(`  C  $30 pool + rest in vFDUSD        +$${C.toFixed(2).padStart(6)}    +$${(C * 12).toFixed(0)}`)
console.log('')
console.log(`  A beats B by $${(A - B).toFixed(2)}/month = $${((A - B) * 12).toFixed(0)}/year`)
console.log(`  A beats C by $${(A - C).toFixed(2)}/month = $${((A - C) * 12).toFixed(0)}/year`)
console.log(`  C beats B by $${(C - B).toFixed(2)}/month = $${((C - B) * 12).toFixed(0)}/year`)

console.log('')
console.log('=== WHAT THE POOL WOULD NEED TO MATCH VENUS ===')
const needIncome = CAP * aprFD / 100
console.log(`  Venus gives $${needIncome.toFixed(0)}/year on $${CAP}`)
console.log(`  our pool at +/-10% gives $${(0.66 * 12).toFixed(2)}/year in fees`)
console.log(`  ratio: ${Math.round(needIncome / (0.66 * 12))}x short`)
console.log('')
console.log('  to match, income must rise to $' + needIncome.toFixed(0) + '/year:')
const volNeeded = needIncome / 0.0005 / 365
console.log(`     needed volume: $${Math.round(volNeeded).toLocaleString()}/day at 0.05% fee`)
console.log(`     our only measurement was $1,881/day for 16.6 hours, once`)
console.log(`     and that was a volatility spike, not a baseline`)

console.log('')
console.log('=== GAS SITUATION (blocks option B/C until fixed) ===')
const admin = await client.getBalance({ address: '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12' })
const adminBnb = Number(formatUnits(admin, 18))
console.log(`  admin BNB: ${adminBnb.toFixed(6)} (~$${(adminBnb * BNB).toFixed(2)})`)
// gas used: createPool ~3.5M, initializePrice ~50k, mint on BTCB/WBNB ~400k
// at 0.05 gwei => cost in BNB = gasUsed * 0.05e-9
const gasUnits = 3_500_000 + 50_000 + 400_000
const gasBnb = gasUnits * 0.05e-9
console.log(`  full sequence gas: ~${gasUnits.toLocaleString()} units x 0.05 gwei = ${gasBnb.toFixed(6)} BNB (~$${(gasBnb * BNB).toFixed(3)})`)
console.log(`  admin has ${adminBnb.toFixed(6)} BNB, needs ${gasBnb.toFixed(6)} BNB`)
console.log(`  margin: ${(adminBnb / gasBnb).toFixed(1)}x -- ${adminBnb > gasBnb * 5 ? 'enough' : 'TOO THIN, one failed tx could strand you'}`)
console.log('')
console.log('  RECOMMENDATION: top up admin to at least 0.005 BNB (~$2.7)')
console.log('  before starting, so a revert or a re-price does not leave')
console.log('  a half-created pool.')