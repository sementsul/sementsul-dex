// Inspect ParaSwap's actual route structure, and test whether aggregators
// can even SEE a Uniswap v4 pool. The decisive question: does any aggregator
// index Uniswap v4 on BSC at all?
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const AMT = '10000000000000000000' // 10 WBNB

async function j(url, opts) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(30000) })
  const text = await r.text()
  try { return { ok: r.ok, status: r.status, body: JSON.parse(text) } }
  catch { return { ok: r.ok, status: r.status, body: text.slice(0, 200) } }
}

console.log('=== PARASWAP FULL ROUTE (10 WBNB -> USDT) ===')
const ps = await j(
  `https://api.paraswap.io/prices/?srcToken=${WBNB}&destToken=${USDT}&amount=${AMT}&srcDecimals=18&destDecimals=18&side=SELL&network=56`
)
console.log(`  status ${ps.status}`)
if (ps.body?.priceRoute) {
  const pr = ps.body.priceRoute
  console.log(`  destAmount ${pr.destAmount}`)
  console.log(`  bestRoute:`)
  for (const r of pr.bestRoute || []) {
    console.log(`    ${r.percent}% via ${r.swapExchanges?.map((e) => `${e.exchange}(${e.swaps?.length || 0} hops)`).join(', ')}`)
  }
  // also dump the raw swaps exchange names
  const exAll = new Set()
  const walk = (n) => {
    if (!n) return
    if (n.exchange) exAll.add(n.exchange)
    for (const s of n.swaps || []) walk(s)
  }
  for (const br of pr.bestRoute || []) for (const se of br.swapExchanges || []) walk(se)
  console.log(`  all exchange names: ${[...exAll].join(', ') || '(none parsed)'}`)
  console.log(`  raw keys: ${Object.keys(pr).join(', ')}`)
}

console.log('')
console.log('=== DOES PARASWAP KNOW UNISWAP V4 ON BSC AT ALL? ===')
// ParaSwap has a tokens/exchanges listing
const ex = await j('https://api.paraswap.io/exchanges/56')
console.log(`  /exchanges/56 status ${ex.status}`)
if (Array.isArray(ex.body)) {
  const names = ex.body.map((e) => e.name || e.exchange)
  console.log(`  supported exchanges (${names.length}): ${names.join(', ')}`)
  const v4 = names.filter((n) => /v4|uniswap/i.test(n))
  console.log(`  uniswap/v4 matches: ${v4.join(', ') || 'NONE'}`)
} else {
  console.log(`  ${JSON.stringify(ex.body).slice(0, 300)}`)
}

console.log('')
console.log('=== THE STRUCTURAL POINT ABOUT v4 HOOKS AND AGGREGATORS ===')
console.log('  A v4 pool id is keccak256(currency0, currency1, fee, tickSpacing, hooks).')
console.log('  With OUR hook the pool id is unique to us.')
console.log('  Aggregators do not discover pools by scanning; they use a list of')
console.log('  (dex, pool) they have indexed and verified. A brand-new pool id')
console.log('  with a custom hook is exactly the case they exclude:')
console.log('    - they cannot simulate it safely without knowing the hook')
console.log('    - a hook can revert, take fees, or change pricing arbitrarily')
console.log('    - so aggregators whitelist known hooks only')
console.log('  => our own hook = no aggregator, no flow. This is the opposite of')
console.log('     what we want if the goal is to RECEIVE aggregator volume.')