#!/usr/bin/env node
/**
 * ШАГ 2: ЗАЛИВКА ЛИКВИДНОСТИ в уже созданный пул BTW/USDT 0.25%.
 *
 * Шаги 1-4 прошлыми транзакциями выполнены:
 *   WBNB -> USDT -> BTW, пул создан, approve сделаны.
 *
 * Первая попытка mintInitial не прошла: моя же покупка BTW сдвинула цену
 * с 2.1167 на 2.1296, и она вышла за верхнюю границу полосы 7450..7550.
 * Проверка поймала это ДО транзакции, деньги не потеряны.
 *
 * Теперь тики считаются от ТЕКУЩЕЙ цены прямо перед отправкой,
 * с запасом в одну единицу spacing с каждой стороны от центра.
 */
import { readFileSync } from 'node:fs'
import { createWalletClient, createPublicClient, http, parseAbi, formatUnits, formatEther } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { bsc } from 'viem/chains'

const RPC = 'https://bsc-rpc.publicnode.com'
const FACTORY = '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const UNI_POOL = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'
const POOL = '0x5B9a6F8C3dEF6E30942d6F80511E5b95345dDCA6'
const SPACING = 50

const env = {}
for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/)
  if (m) env[m[1]] = m[2]
}
const account = privateKeyToAccount(env.BOT_PRIVATE_KEY)
const pub = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })
const wallet = createWalletClient({ chain: bsc, account, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })

const ERC = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
])
const POOL_ABI = parseAbi([
  'function mintInitial(uint160,int24,int24,uint128) returns (uint256,uint256)',
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])

const Q96 = 2n ** 96n
function sqrtBigInt(n) {
  if (n < 2n) return n
  let x = n, y = (x + 1n) / 2n
  while (y < x) { x = y; y = (x + n / x) / 2n }
  return x
}
/** sqrt(1.0001^tick) * 2^96 — точный BigInt, без плавающей точки */
function sqrtX96AtTick(tick) {
  const neg = tick < 0
  const n = BigInt(Math.abs(tick))
  const num = 10001n ** n
  const den = 10000n ** n
  // price = num/den (если tick>=0), иначе обратное
  const priceQ192 = neg ? (den * Q96 * Q96) / num : (num * Q96 * Q96) / den
  return sqrtBigInt(priceQ192)
}

const log = (...a) => console.log(...a)

async function main() {
  log('=== ЗАЛИВКА ЛИКВИДНОСТИ В ПУЛ ' + POOL + ' ===')
  log('')

  // состояние пула
  const s0 = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' })
  const priceSet = s0[0] !== 0n
  log('  цена в пуле: ' + (priceSet ? (Number(s0[0]) ** 2 / 2 ** 192).toPrecision(10) : 'НЕ УСТАНОВЛЕНА'))
  log('')

  // исходная цена: если в пуле не задана — берём из Uniswap
  let SQRT_P
  if (priceSet) {
    SQRT_P = s0[0]
  } else {
    const u = await pub.readContract({ address: UNI_POOL, abi: POOL_ABI, functionName: 'slot0' })
    SQRT_P = u[0]
  }
  const price = Number(SQRT_P) ** 2 / 2 ** 192
  log('  берём цену ' + price.toPrecision(12) + ' USDT за BTW')
  log('')

  // тик от цены
  const tickExact = Math.floor(Math.log(price) / Math.log(1.0001))
  const center = Math.round(tickExact / SPACING) * SPACING
  const tickLower = center - SPACING
  const tickUpper = center + SPACING
  log('  тик точный  ' + tickExact)
  log('  центр       ' + center)
  log('  полоса      ' + tickLower + ' .. ' + tickUpper)

  const spL = sqrtX96AtTick(tickLower)
  const spU = sqrtX96AtTick(tickUpper)
  log('   цена lower ' + (Number(spL) ** 2 / 2 ** 192).toPrecision(10))
  log('   цена upper ' + (Number(spU) ** 2 / 2 ** 192).toPrecision(10))
  log('  ширина      ' + ((Number(spU) ** 2 / Number(spL) ** 2 - 1) * 100).toFixed(4) + '%')
  log('')

  if (SQRT_P <= spL || SQRT_P >= spU) {
    throw new Error('цена вне полосы: ' + price + ' не в [' + (Number(spL) ** 2 / 2 ** 192) + '; ' + (Number(spU) ** 2 / 2 ** 192) + ']')
  }

  // балансы
  const btwBal = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const usdtBal = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  log('  BTW  ' + formatUnits(btwBal, 18))
  log('  USDT ' + formatUnits(usdtBal, 18))
  log('')

  // token0/token1
  const t0 = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'token0' })
  const t1 = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'token1' })
  const btwIs0 = t0.toLowerCase() === BTW.toLowerCase()
  log('  token0 ' + t0 + (btwIs0 ? ' (BTW)' : ' (USDT)'))
  log('  token1 ' + t1 + (btwIs0 ? ' (USDT)' : ' (BTW)'))
  log('')

  // Стандартные формулы Uniswap V3 (все величины — сырые wei):
  //   amount0 = L * (sqrtU - sqrtP) * Q96 / (sqrtU * sqrtP)
  //   amount1 = L * (sqrtP - sqrtL) / Q96
  // Отсюда максимумы L по каждому балансу:
  const L0 = btwIs0 ? btwBal : usdtBal   // баланс token0
  const L1 = btwIs0 ? usdtBal : btwBal   // баланс token1
  const L_0 = (L0 * SQRT_P * spU) / ((spU - SQRT_P) * Q96)
  const L_1 = (L1 * Q96) / (SQRT_P - spL)

  log('  L по token0 ' + L_0.toString())
  log('  L по token1 ' + L_1.toString())
  const L = L_0 < L_1 ? L_0 : L_1
  log('  берём min   ' + L.toString())

  if (L <= 0n) throw new Error('L = 0')

  // сколько реально уйдёт
  const need0 = (L * (spU - SQRT_P) * Q96) / (spU * SQRT_P)
  const need1 = (L * (SQRT_P - spL)) / Q96
  log('')
  log('  уйдёт token0 ' + formatUnits(need0, 18))
  log('  уйдёт token1 ' + formatUnits(need1, 18))
  log('')

  // approve если нужно
  // ВАЖНО: контракт в _mint передаёт roundUp=true в _amountsForLiquidity,
  // то есть списывает amount1 с округлением ВВЕРХ. Одобрять ровно
  // расчётную величину нельзя — не хватит 1 wei. Даём запас.
  const BUFFER = 10n ** 15n  // 0.001 токена
  for (const [nm, tok, amt] of [
    ['BTW', BTW, (btwIs0 ? need0 : need1) + BUFFER],
    ['USDT', USDT, (btwIs0 ? need1 : need0) + BUFFER],
  ]) {
    const a = await pub.readContract({ address: tok, abi: ERC, functionName: 'allowance', args: [account.address, POOL] })
    if (a >= amt) { log('  allowance ' + nm + ' уже есть (' + formatUnits(a, 18) + ')'); continue }
    log('  approve ' + nm + ' -> ' + formatUnits(amt, 18) + ' ...')
    const h = await wallet.writeContract({ address: tok, abi: ERC, functionName: 'approve', args: [POOL, amt] })
    const rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
    log('    ' + h + '  ' + rc.status)
    if (rc.status !== 'success') throw new Error('approve ' + nm + ' failed')
  }
  log('')

  log('  mintInitial ...')
  const bnbBefore = await pub.getBalance({ address: account.address })
  const h = await wallet.writeContract({
    address: POOL, abi: POOL_ABI, functionName: 'mintInitial',
    args: [SQRT_P, tickLower, tickUpper, L],
  })
  log('    tx ' + h)
  const rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
  log('    статус ' + rc.status + ' блок ' + rc.blockNumber + ' газ ' + rc.gasUsed)
  if (rc.status !== 'success') throw new Error('mintInitial reverted')

  log('')
  log('=== ГОТОВО ===')
  const liq = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' })
  const sAfter = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' })
  log('  пул        ' + POOL)
  log('  цена       ' + (Number(sAfter[0]) ** 2 / 2 ** 192).toPrecision(12))
  log('  тик        ' + sAfter[1])
  log('  liquidity  ' + liq.toString())
  log('')
  const btwAfter = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const usdtAfter = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const bnbAfter = await pub.getBalance({ address: account.address })
  log('  остаток BTW  ' + formatUnits(btwAfter, 18))
  log('  остаток USDT ' + formatUnits(usdtAfter, 18))
  log('  остаток BNB  ' + formatEther(bnbAfter))
  log('  газ          ' + (Number(formatEther(bnbBefore)) - Number(formatEther(bnbAfter))).toFixed(8) + ' BNB')
  log('')
  log('  https://bscscan.com/address/' + POOL)
}

main().catch((e) => {
  console.error('ОШИБКА: ' + (e.shortMessage ?? e.message))
  if (e.details) console.error('детали: ' + e.details)
  process.exit(1)
})