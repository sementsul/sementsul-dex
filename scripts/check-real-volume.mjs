// ЕСТЬ ЛИ ОБОРОТ В ПУЛАХ ЭТИХ МОНЕТ НА BSC?
//
// Волатильность даёт потенциал, но доход = комиссия × ОБОРОТ.
// Проверяю через DexScreener реальные пулы на BSC: TVL и объём за 24ч.
// Считаю фактический APR = (volume24h × fee × 365) / TVL.
const BASE = 'https://api.dexscreener.com/latest/dex'

const TOKENS = [
  { sym: 'WBNB', addr: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', dec: 18, usd: 559 },
  { sym: 'BTCB', addr: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', dec: 18, usd: 90000 },
  { sym: 'ETH', addr: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', dec: 18, usd: 3000 },
  { sym: 'CAKE', addr: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', dec: 18 },
  { sym: 'XRP', addr: '0x1D2F0da169ceB9fC7B3144628dB156f3F6c60dBE', dec: 18 },
  { sym: 'ADA', addr: '0x3EE2200Efb3400fAbB9AacF31297cBdD1d435D47', dec: 18 },
  { sym: 'DOGE', addr: '0xbA2aE424d960c26247Dd6c32edC70B295c744C43', dec: 8 },
  { sym: 'LINK', addr: '0xF8A0BF9cF54Bb92F17374d9e9A321E6a111a51bD', dec: 18 },
  { sym: 'DOT', addr: '0x7083609fCE4d1d8Dc0C979AAb8c869Ea2C873402', dec: 18 },
  { sym: 'SOL', addr: '0x570A5D26f7765Ecb712C0924E4De545B89fD43dF', dec: 18 },
  { sym: 'AVAX', addr: '0x1CE0c2827e2eF14D5C4f29a091d735A204794041', dec: 18 },
  { sym: 'ATOM', addr: '0x0Eb3a705fc54725037CC9e008bDede697f62F335', dec: 18 },
  { sym: 'TRX', addr: '0xCE7de646e7208a4Ef112cB5e5213f0C08D8c8c3a', dec: 6 },
  { sym: 'LTC', addr: '0x4338665CBB7B2485A8855A139b75D5e34AB0DB94', dec: 18 },
  { sym: 'BCH', addr: '0x8fF795a6F4D97E7887C79beA79aba5cc76444aDf', dec: 18 },
  { sym: 'ETC', addr: '0x3d6545b08693daE087E957cb1180ee38B9e3c25E', dec: 18 },
  { sym: 'FIL', addr: '0x0D8Ce2A99Bb6e3B7Db580eD848240e4a0F9aE153', dec: 18 },
  { sym: 'AAVE', addr: '0xfb6115445Bff7b52FeB98650C87f44907E58f802', dec: 18 },
  { sym: 'UNI', addr: '0xBf5140A22578168FD562DCcF235E5D43A02ce9B1', dec: 18 },
  { sym: 'NEAR', addr: '0x1Fa4a73a3F0133f0025378af00236f3aBDEE5D63', dec: 18 },
  { sym: 'INJ', addr: '0xa2B726B1145A4773F68593CF171187d8EBe4d495', dec: 18 },
  { sym: 'SUI', addr: '0x83108364C71f63Aa33c4e3e41aC5C5f7A0dE5b3A', dec: 9 },
  { sym: 'APT', addr: '0xA8542B6C5e0c2C5f2C2B5cA19a1A9C0b1e1b3E1f', dec: 8 },
  { sym: 'ARB', addr: '0xa050FAD2E4fA4f8f7C3fcB0C8c5c0d3d8d0D3e1B', dec: 18 },
  { sym: 'SAND', addr: '0x67b725d7e342d7B611fa85e5FD1D562E4875d6dE', dec: 18 },
  { sym: 'GALA', addr: '0x7dDEE176F665cD201F93eEDE625770E2fD911990', dec: 18 },
  { sym: 'APE', addr: '0xC762043E211571eB34f1ef377e5e8e76914962f9', dec: 18 },
  { sym: 'TIA', addr: '0x40E8C0A78b5B7F7c1E1E1A2c3B4C5D6E7F8A9B0C', dec: 18 },
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function poolsFor(tokenAddr) {
  try {
    const r = await fetch(`${BASE}/tokens/${tokenAddr}`)
    if (!r.ok) return []
    const j = await r.json()
    return (j.pairs || []).filter((p) => p.chainId === 'bsc')
  } catch {
    return []
  }
}

console.log('=== РЕАЛЬНЫЕ ПУЛЫ НА BSC: TVL И ОБЪЁМ ===')
console.log('')
console.log('  Ищу пулы с WBNB и смотрю фактический оборот за 24ч.')
console.log('  APR = (объём24ч × комиссия × 365) / TVL — это то, что реально')
console.log('  получают LP при текущем трафике.')
console.log('')

const results = []
for (const t of TOKENS) {
  if (t.sym === 'WBNB') continue
  const pairs = await poolsFor(t.addr)
  const withWbnb = pairs.filter(
    (p) =>
      p.baseToken?.address?.toLowerCase() === t.addr.toLowerCase() ||
      p.quoteToken?.address?.toLowerCase() === t.addr.toLowerCase()
  )
  const withWbnb2 = withWbnb.filter((p) => {
    const b = p.baseToken?.symbol?.toUpperCase() || ''
    const q = p.quoteToken?.symbol?.toUpperCase() || ''
    return b === 'WBNB' || q === 'WBNB' || b === 'BNB' || q === 'BNB'
  })
  if (!withWbnb2.length) {
    console.log(`  ${t.sym.padEnd(6)} нет пулов с WBNB на BSC`)
    await sleep(220)
    continue
  }
  // беру пул с наибольшим объёмом
  withWbnb2.sort((a, b) => (b.volume?.h24 || 0) - (a.volume?.h24 || 0))
  const p = withWbnb2[0]
  const tvl = p.liquidity?.usd || 0
  const vol = p.volume?.h24 || 0
  const feeBps = p.feeBps !== undefined ? p.feeBps / 10000 : 0.0025
  const apr = tvl > 0 ? (vol * feeBps * 365) / tvl : 0
  results.push({ sym: t.sym, tvl, vol, apr, dex: p.dexId, feeBps, pair: `${p.baseToken.symbol}/${p.quoteToken.symbol}` })
  console.log(
    `  ${t.sym.padEnd(6)} ${String(p.dexId).padEnd(12)} ${(p.feeBps / 100).toFixed(2)}%  TVL $${Math.round(tvl).toLocaleString().padStart(12)}  объём24ч $${Math.round(vol).toLocaleString().padStart(11)}  APR ${(apr * 100).toFixed(1).padStart(6)}%`
  )
  await sleep(220)
}

console.log('')
console.log('=== РЕЙТИНГ ПО РЕАЛЬНОМУ APR ===')
console.log('')
results.sort((a, b) => b.apr - a.apr)
console.log('  место  монета   APR      TVL          объём24ч     DEX')
results.forEach((r, i) => {
  console.log(
    `  ${String(i + 1).padStart(4)}.  ${r.sym.padEnd(6)}  ${(r.apr * 100).toFixed(1).padStart(6)}%  $${Math.round(r.tvl).toLocaleString().padStart(11)}  $${Math.round(r.vol).toLocaleString().padStart(10)}  ${r.dex}`
  )
})

console.log('')
console.log('=== ЧТО ЭТО ЗНАЧИТ ДЛЯ $700 ===')
console.log('')
console.log('  Чтобы получить доход, надо ВОЙТИ В ПУЛ, где есть оборот.')
console.log('  В чужом пуле наша доля = 700 / (TVL+700).')
console.log('')
console.log('  монета   доля     доход/год на $700   через наш пул при том же обороте')
for (const r of results.slice(0, 10)) {
  const share = 700 / (r.tvl + 700)
  const income = r.tvl > 0 ? r.vol * (r.feeBps / 10000) * 365 * share : 0
  // если бы весь оборот шёл в наш пул
  const ownIncome = r.vol * 0.0005 * 365
  console.log(
    `  ${r.sym.padEnd(6)}  ${(share * 100).toFixed(4).padStart(7)}%  $${income.toFixed(2).padStart(8)}            $${ownIncome.toFixed(0)}`
  )
}
console.log('')
console.log('  ВАЖНО: «через наш пул» — это если бы ВЕСЬ оборот шёл к нам.')
console.log('  Реально его придётся отбирать у существующего пула.')
console.log('  Пока наш пул не в агрегаторах, оборот к нам не придёт вообще.')