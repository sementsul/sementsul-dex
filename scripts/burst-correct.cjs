// Correct the burst rate. Previous message divided $563 by 603.6 minutes,
// but that span includes a 9.5-hour gap before a $0.01 swap. The real
// cluster is 20 swaps in 11.7 minutes.
const clusterSwaps = 20
const clusterUsd = 563.38
const secs = (136055540 - 136053983) * 0.45
const mins = secs / 60
console.log('=== corrected burst rate ===')
console.log(`  cluster: ${clusterSwaps} swaps, $${clusterUsd.toFixed(2)}, ${mins.toFixed(2)} min (${secs.toFixed(0)}s)`)
console.log(`  rate: $${(clusterUsd/mins).toFixed(2)}/min = $${(clusterUsd/mins*60).toFixed(0)}/hour`)
console.log(`  if sustained 24h: $${(clusterUsd/mins*1440).toFixed(0)}/day`)
console.log('')
console.log('  but the 21st swap was next day for $0.01 - flow did NOT continue')
console.log('')
console.log('=== fees ACTUALLY earned during the burst ===')
for (const f of [0.0001, 0.0005, 0.0025]) {
  console.log(`  at ${(f*100).toFixed(2)}%: $${(clusterUsd*f).toFixed(2)} in total over 12 minutes`)
}
console.log('')
console.log('=== what that implies IF the burst repeated 24/7 ===')
const perDay = (clusterUsd/mins*1440)
for (const f of [0.0001, 0.0005, 0.0025]) {
  const yr = perDay * f * 365
  console.log(`  at ${(f*100).toFixed(2)}%: $${(perDay*f).toFixed(2)}/day = $${yr.toFixed(0)}/yr on $632 (${((yr/632)*100).toFixed(0)}%)`)
}
console.log('')
console.log('=== my previous error ===')
console.log('  I said $0.93/min. That divided by 603.6 min which includes the gap.')
console.log(`  Correct cluster rate is $${(clusterUsd/mins).toFixed(2)}/min - 52x higher.`)
console.log('  But the honest number for "what did I earn" is $0.28 total, not a rate.')
