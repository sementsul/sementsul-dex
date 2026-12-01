#!/usr/bin/env node
/**
 * ПРОВЕРКА СОЗДАННОГО ПУЛА + ТЕСТОВЫЙ ОБМЕН.
 */
import { readFileSync } from 'node:fs'
import { createWalletClient, createPublicClient, http, parseAbi, formatUnits, formatEther, parseUnits } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { bsc } from 'viem/chains'

const RPC = 'https://bsc-rpc.publicnode.com'
const POOL = '0x5B9a6F8C3dEF6E30942d6F80511E5b95345dDCA6'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const UNI_ROUTER = '0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2'
const UNI_REF = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'
const FEE = 2500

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
  'function symbol() view returns (string)',
])
const POOL_ABI = parseAbi([
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function fee() view returns (uint24)',
  'function tickSpacing() view returns (int24)',
  'function lpGate() view returns (address)',
  'function factory() view returns (address)',
])
const QUOTER = '0x35119e821c1a899ed60990e46f4ce73ef30b7b51'
const QUOTER_ABI = parseAbi([
  'function quoteExactInputSingle(address tokenIn,address tokenOut,uint24 fee,uint256 amountIn) view returns (uint256 amountOut)',
])
const SWAP02 = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
])

const log = (...a) => console.log(...a)

async function main() {
  log('=== ПОЛНАЯ ПРОВЕРКА ПУЛА BTW/USDT ===')
  log('')
  log('  адрес   ' + POOL)
  log('')

  const [slot0, liq, t0, t1, fee, spacing, gate, factory] = await Promise.all([
    pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' }),
    pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' }),
    pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'token0' }),
    pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'token1' }),
    pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'fee' }),
    pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'tickSpacing' }),
    pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'lpGate' }),
    pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'factory' }),
  ])

  const price = Number(slot0[0]) ** 2 / 2 ** 192
  log('  === ПАРАМЕТРЫ ===')
  log('  token0      ' + t0 + (t0.toLowerCase() === BTW.toLowerCase() ? ' (BTW)' : ' (USDT)'))
  log('  token1      ' + t1 + (t1.toLowerCase() === BTW.toLowerCase() ? ' (BTW)' : ' (USDT)'))
  log('  комиссия    ' + (Number(fee) / 1e4).toFixed(3) + '%')
  log('  tickSpacing ' + spacing)
  log('  фабрика     ' + factory)
  log('  lpGate      ' + (gate === '0x0000000000000000000000000000000000000000' ? 'ОТКРЫТ (любой может давать ликвидность)' : gate))
  log('')
  log('  === СОСТОЯНИЕ ===')
  log('  цена        1 BTW = ' + price.toPrecision(10) + ' USDT')
  log('  тик         ' + slot0[1])
  log('  liquidity   ' + liq.toString())
  log('')

  // сколько внутри
  const Q96 = 2n ** 96n
  const sp = slot0[0]
  const L = liq
  // позиция в одной полосе: считаем остатки
  const a0 = (L * (2n ** 96n) * (115000000000000000000000000000n)) / (sp * 115000000000000000000000000000n / Q96) // приблизительно
  // проще: TVL = 2 * L * sqrt(P) в единицах token1 при цене в центре
  const tvlInToken1 = (2n * L * sp) / Q96
  log('  TVL         ~' + formatUnits(tvlInToken1, 18) + ' USDT (при цене в центре)')
  log('')

  // сравнение с Uniswap
  const uni = await pub.readContract({ address: UNI_REF, abi: POOL_ABI, functionName: 'slot0' })
  const uniPrice = Number(uni[0]) ** 2 / 2 ** 192
  const uniLiq = await pub.readContract({ address: UNI_REF, abi: POOL_ABI, functionName: 'liquidity' })
  log('  === СРАВНЕНИЕ С UNISWAP ===')
  log('  наш тик     ' + slot0[1] + '   цена ' + price.toPrecision(8))
  log('  Uni тик     ' + uni[1] + '   цена ' + uniPrice.toPrecision(8))
  log('  разница цен ' + ((price / uniPrice - 1) * 100).toFixed(4) + '%')
  log('  наша L      ' + liq.toString())
  log('  Uni L       ' + uniLiq.toString())
  log('  мы меньше в ' + (Number(uniLiq) / Number(liq)).toFixed(1) + ' раз')
  log('')

  // балансы
  const btwBal = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const usdtBal = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const bnb = await pub.getBalance({ address: account.address })
  log('  === ОСТАТКИ ===')
  log('  BTW  ' + formatUnits(btwBal, 18) + '  (~$' + (Number(formatUnits(btwBal, 18)) * price).toFixed(2) + ')')
  log('  USDT ' + formatUnits(usdtBal, 18))
  log('  BNB  ' + formatEther(bnb) + '  (~$' + (Number(formatEther(bnb)) * 552.86).toFixed(2) + ')')
  log('')

  // ─── тестовый обмен: продаём немного BTW в наш пул ─────────────────────
  log('  === ТЕСТОВЫЙ ОБМЕН (BTW -> USDT через наш пул) ===')
  const testAmount = parseUnits('1', 18)  // 1 BTW
  let expected = null
  try {
    expected = await pub.readContract({
      address: QUOTER, abi: QUOTER_ABI, functionName: 'quoteExactInputSingle',
      args: [BTW, USDT, FEE, testAmount],
    })
    log('  квотер: за 1 BTW получим ' + formatUnits(expected, 18) + ' USDT')
  } catch (e) {
    log('  квотер не ответил: ' + (e.shortMessage ?? e.message).slice(0, 80))
  }

  if (expected && expected > 0n) {
    const al = await pub.readContract({ address: BTW, abi: ERC, functionName: 'allowance', args: [account.address, UNI_ROUTER] })
    if (al < testAmount) {
      log('  approve BTW для роутера ...')
      const h = await wallet.writeContract({ address: BTW, abi: ERC, functionName: 'approve', args: [UNI_ROUTER, testAmount] })
      const rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
      log('    ' + rc.status)
    }
    const minOut = (expected * 95n) / 100n
    log('  меняем 1 BTW -> USDT, минимум ' + formatUnits(minOut, 18))
    try {
      const h = await wallet.writeContract({
        address: UNI_ROUTER, abi: SWAP02, functionName: 'exactInputSingle',
        args: [{ tokenIn: BTW, tokenOut: USDT, fee: FEE, recipient: account.address, amountIn: testAmount, amountOutMinimum: minOut, sqrtPriceLimitX96: 0n }],
      })
      log('    tx ' + h)
      const rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
      log('    статус ' + rc.status + ' газ ' + rc.gasUsed)
      if (rc.status === 'success') {
        const s2 = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' })
        log('    новая цена ' + (Number(s2[0]) ** 2 / 2 ** 192).toPrecision(10))
      }
    } catch (e) {
      log('    ОШИБКА: ' + (e.shortMessage ?? e.message).slice(0, 120))
    }
  }
  log('')
  log('  https://bscscan.com/address/' + POOL)
}

main().catch((e) => {
  console.error('ОШИБКА: ' + (e.shortMessage ?? e.message))
  if (e.details) console.error('детали: ' + e.details)
  process.exit(1)
})