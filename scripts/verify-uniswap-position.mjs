#!/usr/bin/env node
/**
 * ПРОВЕРКА ПОЗИЦИИ В UNISWAP — ИСПРАВЛЕННАЯ.
 *
 * Прошлая версия считала amount0 через sqrtAt(-887220) с 10000^887220,
 * что даёт BigInteger на миллионы знаков и мусор при переводе в Number.
 * Для full range нижняя граница — это цена 3e-39, то есть НОЛЬ:
 *   amount0 = 0
 *   amount1 = L * sqrtPriceX96 / Q96
 * Плюс я забыл, что sqrtPriceX96 уже умножен на 2^96 — делить надо один раз.
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, http, parseAbi, formatUnits, formatEther } from 'viem'
import { bsc } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'

const RPC = 'https://bsc-rpc.publicnode.com'
const NPM = '0x7b8A01B39D58278b5DE7e48c8449c9f4F5170613'
const UNI_POOL = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const P_BNB = 561

const env = {}
for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/)
  if (m) env[m[1]] = m[2]
}
const me = privateKeyToAccount(env.BOT_PRIVATE_KEY).address
const pub = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })

const ERC = parseAbi(['function balanceOf(address) view returns (uint256)'])
const NPM_ABI = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function tokenOfOwnerByIndex(address,uint256) view returns (uint256)',
  'function positions(uint256) view returns (uint96 nonce,address operator,address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint128 liquidity,uint256 feeGrowthInside0LastX128,uint256 feeGrowthInside1LastX128,uint128 tokensOwed0,uint128 tokensOwed1)',
])
const POOL_ABI = parseAbi([
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function liquidity() view returns (uint128)',
])

const Q96 = 2n ** 96n
const nftCount = await pub.readContract({ address: NPM, abi: NPM_ABI, functionName: 'balanceOf', args: [me] })
const s0 = await pub.readContract({ address: UNI_POOL, abi: POOL_ABI, functionName: 'slot0' })
const poolLiq = await pub.readContract({ address: UNI_POOL, abi: POOL_ABI, functionName: 'liquidity' })
const sp = s0[0]
const price = Number(sp) ** 2 / 2 ** 192

console.log('=== ПОЗИЦИЯ В UNISWAP ===')
console.log('')
console.log('  кошелёк ' + me)
console.log('  NFT     ' + nftCount)
console.log('')

let posBtw = 0, posUsdt = 0
for (let i = 0n; i < nftCount; i++) {
  const id = await pub.readContract({ address: NPM, abi: NPM_ABI, functionName: 'tokenOfOwnerByIndex', args: [me, i] })
  const p = await pub.readContract({ address: NPM, abi: NPM_ABI, functionName: 'positions', args: [id] })
  const [, , t0, t1, fee, tl, tu, L, , , owed0, owed1] = p
  const fullRange = Number(tl) === -887220 && Number(tu) === 887220

  console.log('  tokenId ' + id)
  console.log('    пара        ' + (t0.toLowerCase() === BTW.toLowerCase() ? 'BTW/USDT' : 'USDT/BTW'))
  console.log('    комиссия    ' + (Number(fee) / 1e4).toFixed(2) + '%')
  console.log('    тики        ' + Number(tl) + ' .. ' + Number(tu) + (fullRange ? '   FULL RANGE' : ''))
  console.log('    liquidity   ' + L.toString())

  // Для full range (тики -887220..887220) формулы упрощаются:
  //   sqrtL -> 0 (цена 3e-39), sqrtU -> бесконечность
  //   amount1 = L * (sqrtP - sqrtL) / Q96  ->  L * sp / Q96
  //   amount0 = L * Q96 / sqrtP            ->  L * Q96 / sp
  // Вторая часть важна: в full range ЛЕЖАТ ОБА токена, и без неё
  // получается половина позиции, что и показала прошлая версия ($309 вместо $620).
  const a1 = (L * sp) / Q96                 // USDT
  const a0 = (L * Q96) / sp                 // BTW
  posUsdt = Number(formatUnits(a1, 18))
  posBtw = Number(formatUnits(a0, 18))
  console.log('    в позиции   ' + posBtw.toFixed(6) + ' BTW  +  ' + posUsdt.toFixed(2) + ' USDT')
  console.log('    стоимость   $' + (posBtw * price + posUsdt).toFixed(2))
  console.log('    накоплено   ' + formatUnits(owed0, 18) + ' BTW + ' + formatUnits(owed1, 18) + ' USDT')
  console.log('')
}

const b = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [me] })
const u = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [me] })
const n = await pub.getBalance({ address: me })
const wBtw = Number(formatUnits(b, 18))
const wUsdt = Number(formatUnits(u, 18))
const wBnb = Number(formatEther(n))

console.log('  --- КОШЕЛЁК ---')
console.log('    BTW   ' + wBtw.toFixed(6) + '   $' + (wBtw * price).toFixed(2))
console.log('    USDT  ' + wUsdt.toFixed(6))
console.log('    BNB   ' + wBnb.toFixed(8) + '   $' + (wBnb * P_BNB).toFixed(2))
console.log('')
// ВАЖНО: в позиции ЛЕЖАТ ОБА токена, поэтому стоимость считается как
// posBtw*price + posUsdt. Прошлая версия брала только posUsdt и показывала
// половину капитала ($309 вместо $620).
const posValue = posBtw * price + posUsdt
const walletValue = wBtw * price + wUsdt + wBnb * P_BNB

console.log('  --- ИТОГО ---')
console.log('    в позиции    $' + posValue.toFixed(2))
console.log('    на кошельке  $' + walletValue.toFixed(2))
console.log('    ВСЕГО        $' + (posValue + walletValue).toFixed(2))
console.log('')
console.log('  --- ПУЛ ---')
console.log('    цена         ' + price.toFixed(6))
console.log('    тик          ' + Number(s0[1]))
console.log('')
console.log('  Долю в комиссиях берём по TVL, а не по L: у концентрированных')
console.log('  позиций L несопоставим с full range, и сравнение по L врёт.')
console.log('')
const tvl = await fetch('https://api.geckoterminal.com/api/v2/networks/bsc/pools/' + UNI_POOL, { headers: { accept: 'application/json' } })
  .then((r) => r.json()).then((j) => Number(j.data.attributes.reserve_in_usd)).catch(() => 0)
if (tvl) {
  // Доля по СТОИМОСТИ позиции, а не по одному токену.
  const share = posValue / (tvl + posValue)
  console.log('    TVL пула     $' + tvl.toFixed(0))
  console.log('    наша доля    ' + (share * 100).toFixed(4) + '%')
  const daily = 760789 * 0.003 * share * 0.992
  console.log('    доход/день   $' + daily.toFixed(2))
  console.log('    доход/мес    $' + (daily * 30).toFixed(0))
}