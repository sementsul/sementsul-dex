#!/usr/bin/env node
/**
 * ТЕСТОВЫЙ ОБМЕН через НАШ роутер 0x061b...3605.
 *
 * Роутер Uniswap не может ходить в наш пул: у него фабрика зашита
 * в неизменяемую переменную. Нужен наш SementsulSwapRouter.
 *
 * Структура параметров у него с deadline (стиль SwapRouter v1).
 */
import { readFileSync } from 'node:fs'
import { createWalletClient, createPublicClient, http, parseAbi, formatUnits, formatEther, parseUnits } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { bsc } from 'viem/chains'

const RPC = 'https://bsc-rpc.publicnode.com'
const POOL = '0x5B9a6F8C3dEF6E30942d6F80511E5b95345dDCA6'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const ROUTER = '0x061b24ea2a6198f8dda1ef6faa70652e92c93605'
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
])
const POOL_ABI = parseAbi([
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function liquidity() view returns (uint128)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
])
const ROUTER_ABI = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
])

const log = (...a) => console.log(...a)

async function main() {
  log('=== ТЕСТОВЫЙ ОБМЕН ЧЕРЕЗ НАШ РОУТЕР ===')
  log('')
  log('  роутер ' + ROUTER)
  log('  пул    ' + POOL)
  log('')

  const btw0 = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const usdt0 = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const s0 = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' })
  const fg0 = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' })
  log('  до:  BTW ' + formatUnits(btw0, 18) + '   USDT ' + formatUnits(usdt0, 18))
  log('       цена ' + (Number(s0[0]) ** 2 / 2 ** 192).toPrecision(10))
  log('')

  const amountIn = parseUnits('2', 18)
  const al = await pub.readContract({ address: BTW, abi: ERC, functionName: 'allowance', args: [account.address, ROUTER] })
  if (al < amountIn) {
    log('  approve BTW -> наш роутер ...')
    const h = await wallet.writeContract({ address: BTW, abi: ERC, functionName: 'approve', args: [ROUTER, parseUnits('200', 18)] })
    const rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
    log('    ' + h + '  ' + rc.status)
    if (rc.status !== 'success') throw new Error('approve failed')
  } else {
    log('  allowance уже есть')
  }

  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600)
  log('  меняем 2 BTW -> USDT ...')
  const h = await wallet.writeContract({
    address: ROUTER, abi: ROUTER_ABI, functionName: 'exactInputSingle',
    args: [{
      tokenIn: BTW, tokenOut: USDT, fee: FEE, recipient: account.address,
      deadline, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n,
    }],
  })
  log('    tx ' + h)
  const rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
  log('    статус ' + rc.status + '  газ ' + rc.gasUsed)
  if (rc.status !== 'success') throw new Error('swap failed')

  const btw1 = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const usdt1 = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const s1 = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' })
  const fg1 = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' })

  log('')
  log('  после: BTW ' + formatUnits(btw1, 18) + '   USDT ' + formatUnits(usdt1, 18))
  log('')
  const spent = btw0 - btw1
  const got = usdt1 - usdt0
  log('  продано    ' + formatUnits(spent, 18) + ' BTW')
  log('  получено   ' + formatUnits(got, 18) + ' USDT')
  log('  цена сделки ' + (Number(formatUnits(got, 18)) / Number(formatUnits(spent, 18))).toFixed(6))
  log('  цена до     ' + (Number(s0[0]) ** 2 / 2 ** 192).toPrecision(10))
  log('  цена после  ' + (Number(s1[0]) ** 2 / 2 ** 192).toPrecision(10))
  log('')
  log('  feeGrowthGlobal0 дельта: ' + (fg1 - fg0).toString())
  log('  (комиссии начислены в буфер позиции)')
  log('')
  log('  https://bscscan.com/address/' + POOL)
}

main().catch((e) => {
  console.error('ОШИБКА: ' + (e.shortMessage ?? e.message))
  if (e.details) console.error('детали: ' + e.details)
  process.exit(1)
})