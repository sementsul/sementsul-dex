const CAP = 632
const P = 560.5
const sqrtP = Math.sqrt(P)
function posValue(L,p,lo,hi){ if(p<=lo) return L*(1/Math.sqrt(lo)-1/Math.sqrt(hi))*p; if(p>=hi) return L*(Math.sqrt(hi)-Math.sqrt(lo)); return L*(2*Math.sqrt(p)-Math.sqrt(lo)-p/Math.sqrt(hi)) }
function myL(w){ const lo=P*(1-w), hi=P*(1+w); return CAP/posValue(1,P,lo,hi) }
function impact(L,usd,fee){ const x=usd*(1-fee); return Math.pow(1+x/(L*sqrtP),2)-1 }

console.log('=== does +-50% break the pool for the trades it actually got? ===')
console.log('')
console.log(`  capital $${CAP}, real average swap was $26.83, price path moved 0.48%`)
console.log('')
console.log('  band    my L      impact on $26.83   impact on $100   verdict')
console.log('  ' + '-'.repeat(70))
for (const w of [0.005,0.01,0.02,0.05,0.1,0.5]) {
  const L=myL(w)
  const i27=impact(L,26.83,0.0001)*100
  const i100=impact(L,100,0.0001)*100
  let v='serves real flow'
  if(i27>1) v='too shallow'
  if(i27>3) v='BADLY broken'
  console.log(`  ±${String((w*100).toFixed(1)).padStart(4)}%  ${L.toExponential(2).padStart(9)}  ${i27.toFixed(3).padStart(15)}%  ${i100.toFixed(3).padStart(13)}%   ${v}`)
}
console.log('')
console.log('=== the +-50% penalty in plain terms ===')
const L1=myL(0.01), L50=myL(0.5)
console.log(`  depth at +-1%:  ${L1.toExponential(3)}`)
console.log(`  depth at +-50%: ${L50.toExponential(3)}`)
console.log(`  ratio: ${(L1/L50).toFixed(0)}x less depth at +-50%`)
console.log('')
console.log(`  on the REAL average trade of $26.83:`)
console.log(`    +-1%  costs the trader ${(impact(L1,26.83,0.0001)*100).toFixed(4)}%`)
console.log(`    +-50% costs the trader ${(impact(L50,26.83,0.0001)*100).toFixed(2)}%`)
console.log('')
console.log('=== income reality check at 0.01% ===')
console.log(`  the burst earned $${(563.38*0.0001).toFixed(2)} at 0.01% over 12 min`)
console.log(`  at 0.05% it earned $${(563.38*0.0005).toFixed(2)}`)
console.log('')
console.log('  to make $10/month at 0.01% you need $${(120/0.0001/365).toFixed(0)}/day of volume')
console.log(`  that is ${(120/0.0001/365/563.38).toFixed(1)}x the entire burst, EVERY day`)
