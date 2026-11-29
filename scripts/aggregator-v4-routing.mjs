// Do 1inch / Odos / ParaSwap actually route to Uniswap v4 pools on BSC?
// Ask the aggregator APIs directly with a real quote and inspect the
// protocols they return.
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const AMT = '1000000000000000000' // 1 WBNB in wei

async function j(url, opts) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(30000) })
  const text = await r.text()
  try { return { ok: r.ok, status: r.status, body: JSON.parse(text) } }
  catch { return { ok: r.ok, status: r.status, body: text.slice(0, 300) } }
}

console.log('=== 1inch ===')
const oneInch = await j(
  `https://api.1inch.dev/swap/v6.0/56/quote?src=${WBNB}&dst=${USDT}&amount=${AMT}`,
  { headers: { accept: 'application/json' } }
)
console.log(`  status ${oneInch.status}`)
if (oneInch.body && typeof oneInch.body === 'object' && oneInch.body.protocols) {
  console.log(`  protocols: ${JSON.stringify(oneInch.body.protocols).slice(0, 600)}`)
} else {
  const s = JSON.stringify(oneInch.body)
  console.log(`  ${(s || '').slice(0, 200)}`)
  if (oneInch.status === 401) {
    console.log('  (401 = needs API key; that is not evidence either way)')
  }
}

console.log('')
console.log('=== Odos ===')
const odos = await j('https://api.odos.xyz/sor/quote/v2', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    chainId: 56,
    inputTokens: [{ tokenAddress: WBNB, amount: AMT }],
    outputTokens: [{ tokenAddress: USDT, proportion: 1 }],
    userAddr: '0x0000000000000000000000000000000000000001',
    slippageLimitPercent: 1,
    simple: false,
  }),
})
console.log(`  status ${odos.status}`)
if (odos.body && typeof odos.body === 'object' && odos.body.pathViz) {
  const names = new Set()
  for (const p of odos.body.pathViz) for (const s of p) names.add(s.name)
  console.log(`  protocols: ${[...names].join(', ')}`)
  console.log(`  outAmount: ${odos.body.outAmounts?.[0]}`)
} else {
  console.log(`  ${String(JSON.stringify(odos.body)).slice(0, 250)}`)
}

console.log('')
console.log('=== ParaSwap ===')
const ps = await j(
  `https://api.paraswap.io/prices/?srcToken=${WBNB}&destToken=${USDT}&amount=${AMT}&srcDecimals=18&destDecimals=18&side=SELL&network=56`
)
console.log(`  status ${ps.status}`)
if (ps.body && typeof ps.body === 'object' && ps.body.priceRoute) {
  const ex = new Set()
  const walk = (n) => {
    if (!n) return
    if (n.exchange) ex.add(n.exchange)
    ;(n.swaps || []).forEach(walk)
  }
  ;(ps.body.priceRoute.swaps || []).forEach(walk)
  console.log(`  exchanges: ${[...ex].join(', ')}`)
  console.log(`  destAmount: ${ps.body.priceRoute.destAmount}`)
} else {
  console.log(`  ${String(JSON.stringify(ps.body)).slice(0, 200)}`)
}