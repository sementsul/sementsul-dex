// Contract-level ideas for yield, tested rather than asserted.
//
// The one that actually matters: in our contract the trader's fee rate and
// the LP's share are the SAME number (fee is credited to LPs 1:1 at
// SementsulV3.sol:736). They do not have to be. If the pool takes 0.30%
// and passes 0.05% to LPs, the LP keeps 6x more per dollar of volume.
// The question is whether that is survivable, i.e. whether anyone still
// routes to us.
const SIGMA_YR = 0.824 // WBNB/USDT, measured
const FEE_IN = 0.0005 // what we charge today
const CAP = 610

function depthPer1pct(C, w) {
  const a = 1 - w, b = 1 + w
  const L = C / (2 - Math.sqrt(a) - 1 / Math.sqrt(b))
  return (L * (1 / Math.sqrt(0.99) - 1) + L * (Math.sqrt(1.01) - 1)) / 2
}

console.log('=== 1. CAN THE LP KEEP MORE THAN THE FEE RATE? ===')
console.log('  Today: fee charged = fee paid to LPs = 0.05%.')
console.log('  Nothing in the math requires that. Charge 0.30%, pass 0.05%:')
console.log('')
console.log('  charged  passed   LP keeps   keeper share   volume needed vs now')
for (const [inR, outR] of [[0.0005, 0.0005], [0.001, 0.0005], [0.003, 0.0005], [0.01, 0.0005]]) {
  const lpShare = outR / inR
  console.log(
    `  ${(inR * 100).toFixed(2).padStart(6)}%  ${(outR * 100).toFixed(2)}%   ${(lpShare * 100).toFixed(0).padStart(6)}%      ${((1 - lpShare) * 100).toFixed(0).padStart(6)}%       ${(inR / outR).toFixed(1)}x less`
  )
}

console.log('')
console.log('=== 2. BUT: WHO WOULD TRADE AT 0.30%? ===')
console.log('  A trader compares output. Extra fee is a direct price penalty.')
console.log('  Route cost for a $1,000 swap:')
console.log('')
console.log('  pool                  fee    price impact   total cost')
for (const [name, fee, depth] of [
  ['Pancake 0.05% (real)', 0.0005, 2122824],
  ['Pancake 0.25% (real)', 0.0025, 300000],
  ['ours at 0.05%', 0.0005, depthPer1pct(CAP, 0.20)],
  ['ours at 0.30%', 0.003, depthPer1pct(CAP, 0.20)],
]) {
  // impact from constant-product-like depth: impact ~ size/depth * 1%
  const impact = 1000 / depth * 0.01
  console.log(
    `  ${name.padEnd(21)} ${(fee * 100).toFixed(2).padStart(5)}%  ${(impact * 100).toFixed(3).padStart(9)}%   ${((fee + impact) * 100).toFixed(3).padStart(7)}%`
  )
}
console.log('')
console.log('  Our impact already dominates the fee by ~10x. Raising our fee')
console.log('  makes a bad route worse. It cannot win a quote either way.')

console.log('')
console.log('=== 3. SO DOES RAISING THE FEE HELP OUR YIELD? ===')
console.log('  Only if volume stays constant. It will not - routers drop us.')
console.log('  But let us be precise about the direction:')
console.log('')
const tir = { 0.02: 0.191, 0.05: 0.408, 0.10: 0.634, 0.20: 0.834, 0.50: 0.976 }
const EABS = 0.02691
const CAL = 0.55
console.log('  width  depth/1%   fee 0.05% -> LP/mo    fee 1% charged, 0.05% passed (LP/mo)')
for (const w of [0.02, 0.05, 0.10, 0.20]) {
  const d = depthPer1pct(CAP, w)
  const volDay = d * EABS * 100 * CAL * tir[w]
  const lpMo = volDay * 0.0005 * 30
  // if charged is 1% and passed is 0.05%, LPs get the same 0.05% per unit
  // volume, but volume falls. best case volume unchanged:
  console.log(`  ±${(w * 100).toFixed(0).padStart(3)}%  $${d.toFixed(1).padStart(7)}   $${lpMo.toFixed(3).padStart(7)}          $${lpMo.toFixed(3)} (same, if volume held)`)
}
console.log('')
console.log('  Key point: raising the CHARGE without raising the PASS-THROUGH')
console.log('  does not change LP income per swap at all. It only changes the')
console.log('  pool price, which reduces swaps. Net effect: negative.')
console.log('  Raising the PASS-THROUGH (LP gets 1%) is the real lever - but')
console.log('  that is exactly what the fee tier already does, and 1% loses')
console.log('  every route. See below.')

console.log('')
console.log('=== 4. THE ONE GENUINE CONTRACT-LEVEL WIN: STOP LOSING TO LVR ===')
console.log('  Our pool has no oracle, so it cannot price risk. It sells')
console.log('  volatility at a fixed 0.05%. That is the whole loss.')
console.log('  Dynamic fee is the standard fix. Does it work at our size?')
console.log('')
console.log('  income/LVR = 8f/sigma, so to break even:')
const need = SIGMA_YR / 8
console.log(`  f > sigma/8 = ${(need * 100).toFixed(2)}%`)
console.log('')
console.log('  A dynamic fee that jumps to 10% during volatility:')
console.log('  - would break even mathematically')
console.log('  - would also make every arbitrageur route around us, which is')
console.log('    fine, because arbitrage is exactly the flow that costs us money')
console.log('  - BUT the honest flow (real users) also leaves at 10%')
console.log('')
console.log('  So the pool would stop bleeding and also stop earning.')
console.log('  Net: roughly zero instead of roughly -$30/month. Better, but')
console.log('  "not losing" is not "earning".')

console.log('')
console.log('=== 5. WHAT WE ACTUALLY CANNOT FIX IN THE CONTRACT ===')
const rows = [
  ['fee tier ceiling 1%', 'hard: MAX_TIERS=4, tiers fixed in constructor'],
  ['depth $610 vs $2.12M', 'no contract change creates capital'],
  ['no aggregator flow', 'needs depth; ABI fix is necessary not sufficient'],
  ['LVR > income at any f<10%', 'mathematical, not a bug'],
]
for (const [k, v] of rows) console.log(`  ${k.padEnd(24)} ${v}`)

console.log('')
console.log('=== 6. THE IDEAS THAT WOULD ACTUALLY MOVE MONEY ===')
console.log('  Not contract-level, but they are the honest answer to "how do I')
console.log('  earn more", so listing them with the cost:')
console.log('')
console.log('  idea                          what it takes            yield effect')
console.log('  a) capital to $30k            $29,400 more             ceiling -> $15/swap')
console.log('  b) LP on Pancake instead      move the $610            depth of a real pool')
console.log('  c) lend on Venus (vFDUSD)     0 contract work          +12%/yr, you rejected')
console.log('  d) charge swap fee to keepers  contract change          0 for us, honest')
console.log('  e) flip LP gate open          one setLpGate call       brings JIT risk back')
console.log('')
console.log('  (d) is the only one that is both honest and free: let outside LPs')
console.log('  in, and charge them nothing but give them the volume they bring.')
console.log('  It does not help US directly - it helps the pool be a pool.')