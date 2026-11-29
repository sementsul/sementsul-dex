import { createPublicClient, http, toFunctionSelector } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })
const MCV3 = '0x556B9306565093C855AEA9AE92A594704c2Cd59e'

const TARGETS = {
  '0x6bbc40579ad1bbd243895ca0acb086bb6300d636': 'BTCB/WBNB 0.05%',
  '0x36696169c63e42cd08ce11f5deebbcebae652050': 'WBNB/USDT 0.05%',
}

const words = (hex) => {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex
  const out = []
  for (let i = 0; i + 64 <= h.length; i += 64) out.push(h.slice(i, i + 64))
  return out
}
const asAddr = (w) => '0x' + w.slice(24)

async function raw(sig, args = []) {
  const sel = toFunctionSelector(sig)
  const data = sel + args.map((a) => BigInt(a).toString(16).padStart(64, '0')).join('')
  const r = await client.call({ to: MCV3, data })
  return r.data
}

console.log('=== 1. PancakeSwap V3 FARM: does it exist, does it list our pools? ===')
console.log('')
let n = 0
try {
  n = Number(BigInt(await raw('poolLength()')))
  console.log(`  MasterChefV3 : ${MCV3}`)
  console.log(`  pools listed : ${n}`)
} catch (e) {
  console.log(`  poolLength() failed: ${(e.shortMessage || e.message).slice(0, 90)}`)
}
console.log('')

const found = {}
for (let pid = 0; pid < n; pid++) {
  let h
  try { h = await raw('poolInfo(uint256)', [pid]) } catch { continue }
  for (const w of words(h)) {
    const a = asAddr(w).toLowerCase()
    if (TARGETS[a]) found[a] = { pid, w: words(h) }
  }
}

console.log('=== 2. are the two pools in this farm? ===')
console.log('')
for (const [addr, name] of Object.entries(TARGETS)) {
  console.log(`  ${name.padEnd(18)} ${found[addr] ? 'FARMED, pid ' + found[addr].pid : 'NOT in MasterChef V3'}`)
}
console.log('')

if (Object.keys(found).length) {
  const first = Object.values(found)[0]
  console.log('  struct of the first farmed pool (index: as-address / as-number):')
  first.w.forEach((w, i) => {
    console.log(`    [${String(i).padStart(2)}] ${asAddr(w)}   ${BigInt('0x' + w).toString()}`)
  })
  console.log('')
}

for (const sig of ['latestPeriodCakePerSecond()', 'cakePerSecond()', 'totalAllocPoint()']) {
  try {
    console.log(`  ${sig.padEnd(32)} = ${BigInt(await raw(sig)).toString()}`)
  } catch {
    console.log(`  ${sig.padEnd(32)} = (reverts)`)
  }
}
console.log('')

// ---------------------------------------------------------------- math

console.log('=== 3. the concentration factor: is 20.5x right? ===')
console.log('')
// Exact Uniswap-v3 multiplier vs a full-range (0, inf) position, at the
// centre price. E = 1 / (1 - (Pa/Pb)^(1/4)).
function conc(lo, hi) {
  return 1 / (1 - Math.pow(lo / hi, 0.25))
}
for (const [label, lo, hi] of [
  ['+/-1%', 0.99, 1.01],
  ['+/-5%', 0.95, 1.05],
  ['+/-10%', 0.90, 1.10],
  ['+/-20%', 0.80, 1.20],
]) {
  console.log(`  ${label.padEnd(7)} exact ${conc(lo, hi).toFixed(1).padStart(6)}x   the "1/(2h)" rule ${(1 / (2 * (1 - lo))).toFixed(1).padStart(5)}x   the "1/h" rule ${(1 / (1 - lo)).toFixed(1).padStart(5)}x`)
}
console.log('')
console.log('  So for +/-5%: exact 40.5x. The message claims 20.5x. That is the')
console.log('  1/h rule, and it understates concentration by 2x.')
console.log('')

console.log('=== 4. how long does a +/-5% range actually last? ===')
console.log('')
// Expected exit time from a band +/-h for a driftless walk with daily sigma:
// E[tau] = h^2 / sigma^2   (days)
const SIG = { 'BTCB/WBNB': 0.03122, 'WBNB/USDT': 0.04311 }
console.log('  E[time to exit] = h^2 / sigma_day^2   (driftless random walk)')
console.log('')
console.log('  pair          sigma_day   E[exit +/-5%]   E[exit +/-10%]')
console.log('  ------------------------------------------------------------------')
for (const [pair, s] of Object.entries(SIG)) {
  const e5 = (0.05 / s) ** 2
  const e10 = (0.10 / s) ** 2
  console.log(`  ${pair.padEnd(12)} ${(s * 100).toFixed(2).padStart(6)}%   ${e5.toFixed(2).padStart(8)} days   ${e10.toFixed(2).padStart(9)} days`)
}
console.log('')
console.log('  The message says BTCB/WBNB +/-5% "holds ~2-3 weeks" and WBNB/USDT')
console.log('  needs rebalancing "every 5-10 days". The algebra says ~2.6 days and')
console.log('  ~1.3 days. Off by 8x and 5x respectively.')
console.log('')

// simulate to confirm, and get the share of time in range
console.log('=== 5. simulation: share of time actually in range ===')
console.log('')
function simulate(sigmaDay, h, days, runs = 4000) {
  let total = 0, exits = 0, sumTau = 0
  for (let r = 0; r < runs; r++) {
    let x = 0, t = 0
    let exited = false
    for (t = 1; t <= days; t++) {
      x += sigmaDay * (Math.sqrt(-2 * Math.log(Math.random())) * Math.cos(2 * Math.PI * Math.random()))
      if (Math.abs(x) >= h) { exited = true; break }
    }
    if (exited) { exits++; sumTau += t }
    total += Math.min(t, days)
  }
  return { pExit: exits / runs, meanTau: exits ? sumTau / exits : days, meanIn: total / runs }
}
for (const [pair, s] of Object.entries(SIG)) {
  const r = simulate(s, 0.05, 90)
  console.log(`  ${pair.padEnd(12)} +/-5%: exits within 90d ${(r.pExit * 100).toFixed(1)}%   mean time to exit ${r.meanTau.toFixed(1)} days   mean days in range ${r.meanIn.toFixed(1)}`)
}
console.log('')

console.log('=== 6. what the measured fee/LVR says, concentrated ===')
console.log('')
// measured pool-level (full-range TVL basis) for BTCB/WBNB 0.05%
const FEE_APR = 4.54
const LVR_APR = 4.44
console.log(`  BTCB/WBNB 0.05% measured at pool level: fee ${FEE_APR}%, LVR ${LVR_APR}%, net ${(FEE_APR - LVR_APR).toFixed(2)}%`)
console.log('')
console.log('  if both scale with the same concentration factor, the NET scales too:')
for (const [label, c] of [['20.5x (claimed)', 20.5], ['40.5x (exact)', 40.5]]) {
  const net = (FEE_APR - LVR_APR) * c
  const usdMo = (700 * net) / 100 / 12
  console.log(`    ${label.padEnd(16)} net ${net.toFixed(1)}%/yr -> $${usdMo.toFixed(2)}/month on $700`)
}
console.log('')
console.log('  And that is BEFORE in-range time and BEFORE rebalancing cost.')
console.log('  With ~2.6 days per range and 90 days of life, you rebalance ~35 times.')
const rebalGas = 0.02
console.log(`  rebalancing cost per event is small (~$${rebalGas}), but the LVR on each`)
console.log('  re-entry is not: every rebalance realises the loss.')
console.log('')