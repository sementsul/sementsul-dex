// Reconstruct the price path during the burst from the CSV legs.
// Each swap gives us WBNB and USDT amounts, so implied price per swap.
const swaps = [
  [136053983,'IN',0.07395383,41.58,'buy'],
  [136054348,'IN',0.02692,15.12,'buy'],
  [136054372,'IN',0.05102176,28.65,'buy'],
  [136054382,'IN',0.059851007,33.59,'buy'],
  [136054512,'OUT',0.055984652,31.44,'sell'],
  [136054554,'OUT',0.038035994,21.37,'sell'],
  [136054555,'OUT',0.040972688,23.03,'sell'],
  [136054858,'IN',0.063386471,35.61,'buy'],
  [136054863,'IN',0.056873761,31.93,'buy'],
  [136054875,'IN',0.060128219,33.73,'buy'],
  [136054878,'IN',0.065000848,36.44,'buy'],
  [136054883,'IN',0.070388494,39.44,'buy'],
  [136054923,'OUT',0.040972688,22.96,'sell'],
  [136054924,'OUT',0.04097057,22.97,'sell'],
  [136054953,'IN',0.08384164,46.98,'buy'],
  [136054964,'IN',0.056540226,31.66,'buy'],
  [136055028,'OUT',0.03804775,21.29,'sell'],
  [136055253,'OUT',0.04097057,22.94,'sell'],
  [136055300,'IN',0.040275032,22.54,'buy'],
  [136055540,'IN',0.0006941,0.388433269,'buy'],
]
console.log('=== implied price per swap (USDT per WBNB) ===')
console.log('block      dir    wbnb        usdt       price      move vs first')
const first = swaps[0][3]/swaps[0][2]
let minP=1e9,maxP=0
for (const [blk,dir,wbnb,usdt,side] of swaps) {
  const p = usdt/wbnb
  minP=Math.min(minP,p); maxP=Math.max(maxP,p)
  console.log(`${blk}  ${side}  ${wbnb.toFixed(6).padStart(10)}  ${usdt.toFixed(2).padStart(9)}  ${p.toFixed(2).padStart(8)}  ${(((p/first)-1)*100).toFixed(3).padStart(8)}%`)
}
console.log('')
console.log(`price range: $${minP.toFixed(2)} .. $${maxP.toFixed(2)}  = ${(((maxP/minP)-1)*100).toFixed(3)}% spread`)
console.log('')
console.log('=== was it a round trip? net token flow ===')
let netBnb=0, netUsdt=0
for (const [,dir,wbnb,usdt,side] of swaps) {
  if (side==='buy') { netBnb += wbnb; netUsdt -= usdt }   // pool received BNB, paid USDT
  else { netBnb -= wbnb; netUsdt += usdt }                 // pool paid BNB, received USDT
}
console.log(`  pool net WBNB change: ${netBnb.toFixed(6)}`)
console.log(`  pool net USDT change: ${netUsdt.toFixed(2)}`)
console.log('')
console.log('=== implied band width from price path ===')
console.log(`  price stayed within ${(((maxP/minP)-1)*100).toFixed(2)}% - very tight`)
console.log('  a +-50% band would never have been tested by this flow')
