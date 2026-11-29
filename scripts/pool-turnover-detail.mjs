// ДЕТАЛЬ: два пула ETH/WBNB имеют радикально разный оборот.
// TVL $10.8M -> объём $2.5M (23% оборот)
// TVL $0.83M -> объём $1.44M (174% оборот!)
//
// Второй в 7 раз эффективнее по обороту на доллар TVL. Проверяю,
// чем они отличаются (тир комиссии) и что это значит для нас.
const DEX = 'https://api.dexscreener.com/latest/dex'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const ETH = '0x2170Ed0880ac9A755fd29B2688956BD959F933F8'
const BTCB = '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c'

async function detail(name, addr) {
  const r = await fetch(`${DEX}/tokens/${addr}`)
  const j = await r.json()
  const pairs = (j.pairs || []).filter((p) => p.chainId === 'bsc')
  const withWbnb = pairs.filter((p) => {
    const l = [p.baseToken?.address?.toLowerCase(), p.quoteToken?.address?.toLowerCase()]
    return l.includes(addr.toLowerCase()) && l.includes(WBNB.toLowerCase())
  })
  withWbnb.sort((a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0))

  console.log(`=== ${name}/WBNB ===`)
  console.log('')
  console.log('  DEX           комиссия   TVL          объём24ч     оборот/TVL   APR')
  for (const p of withWbnb) {
    const tvl = p.liquidity?.usd || 0
    const vol = p.volume?.h24 || 0
    const fee = p.feeBps !== undefined ? p.feeBps / 10000 : null
    const turnover = tvl > 0 ? vol / tvl : 0
    const apr = fee !== null && tvl > 0 ? (vol * fee * 365) / tvl : null
    console.log(
      `  ${String(p.dexId).padEnd(12)}  ${fee !== null ? (fee * 100).toFixed(2) + '%' : '  н/д'}     $${Math.round(tvl).toLocaleString().padStart(11)}  $${Math.round(vol).toLocaleString().padStart(11)}   ${(turnover * 100).toFixed(0).padStart(5)}%     ${apr !== null ? (apr * 100).toFixed(0) + '%' : 'н/д'}`
    )
  }
  console.log('')
}

await detail('ETH', ETH)
await new Promise((r) => setTimeout(r, 300))
await detail('BTCB', BTCB)
await new Promise((r) => setTimeout(r, 300))

console.log('=== ВЫВОД ===')
console.log('')
console.log('  Оборот/TVL показывает, сколько раз за сутки прокручивается')
console.log('  весь капитал пула. Это ключевая метрика для LP:')
console.log('     APR ≈ оборот/TVL × комиссия × 365')
console.log('')
console.log('  Пул с БОЛЬШИМ оборотом на доллар TVL даёт больше на вложенное.')
console.log('  Но у нас всё равно доля 700/TVL — микроскопическая.')
console.log('')
console.log('  Для НАШЕГО пула оборот/TVL зависит от того,')
console.log('  сколько трейдеров придёт. Сейчас — ноль.')