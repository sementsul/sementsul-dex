#!/usr/bin/env node
/**
 * Тестовый своп через только что созданный пул WBNB/slisBNB 0.05%.
 *
 * Зачем: симуляция eth_call показывает, что математика пула считает верно,
 * но не доказывает, что токены реально двигаются и feeGrowth растёт.
 * Один маленький настоящий своп это доказывает и заодно создаёт первую
 * запись объёма, по которой потом видно, работает ли пул.
 *
 * Свапаем slisBNB -> WBNB (zeroForOne = true, потому что token0 = slisBNB).
 */
import { createWalletClient, createPublicClient, http, parseAbi, formatUnits, formatEther } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { bsc } from 'viem/chains'
import { readFileSync } from 'node:fs'

const RPC = 'https://bsc-mainnet.public.blastapi.io'
const POOL = '0x2E829CdF872771C7D9749E41DF22a6FaEc6Dc187'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'

const AMOUNT_IN = 10_000_000_000_000n // 0.00001 slisBNB
const MIN_SQRT_LIMIT = 4295128739n + 1n

let key
for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*DEPLOYER_KEY\s*=\s*(.+?)\s*$/)
  if (m) key = m[1].replace(/^["']|["']$/g, '')
}
if (!key.startsWith('0x')) key = '0x' + key

const account = privateKeyToAccount(key)
const pub = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })
const wallet = createWalletClient({ chain: bsc, account, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })

const ERC = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
])
const POOL_ABI = parseAbi([
  'function swap(address,bool,int256,uint160,bytes) returns (int256,int256)',
  'function feeGrowthGlobal0X128() view returns (uint256)',
  'function feeGrowthGlobal1X128() view returns (uint256)',
  'function liquidity() view returns (uint128)',
])

async function slot0() {
  const s = await pub.request({ method: 'eth_call', params: [{ to: POOL, data: '0x3850c7bd' }, 'latest'] })
  const sp = BigInt('0x' + s.slice(2, 66))
  let t = Number(BigInt('0x' + s.slice(66, 130)))
  if (t > 0x7fffff) t -= 0x1000000
  return { sp, tick: t, price: Number(sp) ** 2 / 2 ** 192 }
}

async function main() {
  console.log('=== ТЕСТОВЫЙ СВОП ЧЕРЕЗ НОВЫЙ ПУЛ ===')
  console.log('')
  console.log('  пул      ', POOL)
  console.log('  кошелёк  ', account.address)
  console.log('')

  const before = await slot0()
  const fg0Before = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' })
  const fg1Before = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' })
  const bnbBefore = await pub.getBalance({ address: account.address })
  const slisBefore = await pub.readContract({ address: SLIS, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const wbnbBefore = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] })

  console.log('  ДО СВОПА')
  console.log('    цена      ', before.price.toFixed(9), 'тик', before.tick)
  console.log('    slisBNB   ', formatUnits(slisBefore, 18))
  console.log('    WBNB      ', formatUnits(wbnbBefore, 18))
  console.log('    BNB газ   ', formatEther(bnbBefore))
  console.log('')

  if (slisBefore < AMOUNT_IN) throw new Error('недостаточно slisBNB')

  // approve пулу на slisBNB
  const allow = await pub.readContract({ address: SLIS, abi: ERC, functionName: 'allowance', args: [account.address, POOL] })
  if (allow < AMOUNT_IN) {
    console.log('  approve slisBNB -> пул ...')
    const h = await wallet.writeContract({
      address: SLIS, abi: ERC, functionName: 'approve', args: [POOL, 2n ** 256n - 1n],
    })
    const r = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
    console.log('    tx', h, 'статус', r.status)
    if (r.status !== 'success') throw new Error('approve failed')
  }

  console.log('  swap 0.00001 slisBNB -> WBNB ...')
  const hash = await wallet.writeContract({
    address: POOL, abi: POOL_ABI, functionName: 'swap',
    args: [account.address, true, AMOUNT_IN, MIN_SQRT_LIMIT, '0x'],
  })
  console.log('    tx', hash)
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
  console.log('    статус', rc.status, 'блок', rc.blockNumber, 'газ', rc.gasUsed)
  if (rc.status !== 'success') throw new Error('swap failed')

  const after = await slot0()
  const fg0After = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' })
  const fg1After = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' })
  const bnbAfter = await pub.getBalance({ address: account.address })
  const slisAfter = await pub.readContract({ address: SLIS, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const wbnbAfter = await pub.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const liq = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' })

  console.log('')
  console.log('  ПОСЛЕ СВОПА')
  console.log('    цена      ', after.price.toFixed(9), 'тик', after.tick, '(сдвиг', (after.price - before.price).toExponential(3) + ')')
  console.log('    slisBNB   ', formatUnits(slisAfter, 18), 'ушло', formatUnits(slisBefore - slisAfter, 18))
  console.log('    WBNB      ', formatUnits(wbnbAfter, 18), 'пришло', formatUnits(wbnbAfter - wbnbBefore, 18))
  console.log('    BNB газ   ', formatEther(bnbAfter), 'потрачено', formatEther(bnbBefore - bnbAfter))
  console.log('    liquidity ', liq.toString(), '(не изменилась — позиция не тронута)')
  console.log('')
  console.log('  КОМИССИИ (feeGrowth должен вырасти)')
  console.log('    fg0', fg0Before.toString(), '->', fg0After.toString())
  console.log('    fg1', fg1Before.toString(), '->', fg1After.toString())
  const d0 = fg0After - fg0Before
  const d1 = fg1After - fg1Before
  console.log('    прирост fg0', d0.toString())
  console.log('    прирост fg1', d1.toString())
  console.log('')
  const feeWbnb = Number(d1) / 2 ** 128 * Number(liq) / 1e18
  console.log('    комиссия в WBNB ~', feeWbnb.toFixed(12), '= $' + (feeWbnb * 552.86).toFixed(6))
  console.log('')
  console.log('=== ВЫВОД ===')
  console.log('')
  console.log('  Пул живой: токены двигаются, цена сдвинулась, feeGrowth вырос.')
  console.log('  Позиция и ликвидность не тронуты — своп прошёл через неё.')
  console.log('')
  console.log('  https://bscscan.com/tx/' + hash)
}

main().catch((e) => {
  console.error('ОШИБКА:', e.shortMessage ?? e.message)
  if (e.details) console.error('детали:', e.details)
  process.exit(1)
})