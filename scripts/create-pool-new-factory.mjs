#!/usr/bin/env node
/**
 * CREATE A POOL IN THE NEW FACTORY, then prove the fix on the live chain.
 *
 * The redeploy is worthless if the protection does not actually engage. So:
 * create a pool, then simulate the exact attack that used to work, and confirm
 * it now reverts. All with eth_call, so the probe costs nothing.
 */
import { createPublicClient, createWalletClient, http, parseAbi, formatEther, encodeFunctionData } from 'viem'
import { bsc } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'
import { readFileSync } from 'node:fs'

const DRY = process.argv.includes('--dry-run')
const env = readFileSync('.env', 'utf8')
const key = env.match(/^DEPLOYER_KEY=(.*)$/m)[1].trim().replace(/^["']|["']$/g, '')
const account = privateKeyToAccount(key)

const transport = http('https://bsc-mainnet.public.blastapi.io', { timeout: 60000, retryCount: 3 })
const pub = createPublicClient({ chain: bsc, transport })
const wallet = createWalletClient({ chain: bsc, transport, account })

const FACTORY = '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const ATTACKER = '0x000000000000000000000000000000000000dEaD'

const FACTORY_ABI = parseAbi([
  'function createPool(address,address,uint24) returns (address)',
  'function getPool(address,address,uint24) view returns (address)',
  'function poolFor(address,address,uint24) view returns (address)',
  'function allPoolsLength() view returns (uint256)',
  'function isPool(address) view returns (bool)',
])
const POOL_ABI = parseAbi([
  'function initializePrice(uint160)',
  'function mintInitial(uint160,int24,int24,uint128) returns (uint256,uint256)',
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function liquidity() view returns (uint128)',
  'function factory() view returns (address)',
  'function fee() view returns (uint24)',
  'function tickSpacing() view returns (int24)',
])

const SQRT_1 = 1n << 96n
const PAIRS = [
  ['WBNB/USDT 0.05%', WBNB, USDT, 500],
  ['WBNB/slisBNB 0.25%', WBNB, SLIS, 2500],
]

console.log('=== СОЗДАНИЕ ПУЛОВ В НОВОЙ ФАБРИКЕ ===')
console.log('')

for (const [name, a, b, fee] of PAIRS) {
  const existing = await pub.readContract({
    address: FACTORY,
    abi: FACTORY_ABI,
    functionName: 'getPool',
    args: [a, b, fee],
  }).catch(() => '0x0000000000000000000000000000000000000000')

  console.log(`  ${name}`)
  if (existing && existing !== '0x0000000000000000000000000000000000000000') {
    console.log(`    уже существует: ${existing}`)
    continue
  }

  const predicted = await pub.readContract({
    address: FACTORY,
    abi: FACTORY_ABI,
    functionName: 'poolFor',
    args: [a, b, fee],
  })
  console.log(`    предсказанный адрес ${predicted}`)

  const data = encodeFunctionData({
    abi: FACTORY_ABI,
    functionName: 'createPool',
    args: [a, b, fee],
  })

  try {
    await pub.call({ account: account.address, to: FACTORY, data })
    console.log('    [sim OK]')
  } catch (e) {
    console.log(`    [SIM FAIL] ${e.shortMessage || e.message}`)
    continue
  }

  if (DRY) {
    console.log('    DRY: не отправлено')
    continue
  }

  const gp = await pub.getGasPrice()
  const gas = await pub.estimateGas({ account: account.address, to: FACTORY, data })
  console.log(`    gas ${gas} = $${((Number(gas * gp) / 1e18) * 552.86).toFixed(4)}`)

  const hash = await wallet.sendTransaction({ to: FACTORY, data, gas: (gas * 13n) / 10n, gasPrice: gp })
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
  console.log(`    tx ${hash}`)
  console.log(`    status ${rc.status} block ${rc.blockNumber}`)

  const created = await pub.readContract({
    address: FACTORY,
    abi: FACTORY_ABI,
    functionName: 'getPool',
    args: [a, b, fee],
  })
  console.log(`    создан ${created}`)
  console.log(`    совпал с предсказанным? ${created.toLowerCase() === predicted.toLowerCase() ? 'ДА' : 'НЕТ'}`)
  console.log('')
}

console.log('=== ГЛАВНОЕ: ДЫРА ЗАКРЫТА НА ЖИВОЙ ЦЕПИ? ===')
console.log('')

for (const [name, a, b, fee] of PAIRS) {
  const pool = await pub.readContract({
    address: FACTORY,
    abi: FACTORY_ABI,
    functionName: 'getPool',
    args: [a, b, fee],
  })
  if (!pool || pool === '0x0000000000000000000000000000000000000000') {
    console.log(`  ${name}: пула нет, пропускаю`)
    continue
  }

  const [slot] = await pub.readContract({ address: pool, abi: POOL_ABI, functionName: 'slot0' })
  const liq = await pub.readContract({ address: pool, abi: POOL_ABI, functionName: 'liquidity' })
  console.log(`  ${name}`)
  console.log(`    пул ${pool}  цена ${slot}  ликвидность ${liq}`)

  // ---- the attack: a stranger tries to set the opening price
  const attackData = encodeFunctionData({
    abi: POOL_ABI,
    functionName: 'initializePrice',
    args: [SQRT_1],
  })
  try {
    await pub.call({ account: ATTACKER, to: pool, data: attackData })
    console.log('    АТАКА ПРОШЛА — дыра ОТКРЫТА. Это провал.')
  } catch (e) {
    const msg = (e.shortMessage || e.message || '').replace(/\n/g, ' ')
    const forbidden = msg.includes('FORBIDDEN') || msg.includes('revert')
    console.log(`    атака отклонена: ${forbidden ? 'ДА' : 'непонятно'}  (${msg.slice(0, 60)})`)
  }

  // ---- the admin path still works (simulated only)
  try {
    await pub.call({ account: account.address, to: pool, data: attackData })
    console.log('    админ может задать цену: ДА (симуляция прошла)')
  } catch (e) {
    console.log(`    админ НЕ может задать цену: ${(e.shortMessage || e.message).slice(0, 60)}`)
  }

  // ---- mintInitial exists and is callable in principle
  const miData = encodeFunctionData({
    abi: POOL_ABI,
    functionName: 'mintInitial',
    args: [SQRT_1, -600, 600, 1n],
  })
  try {
    await pub.call({ account: account.address, to: pool, data: miData })
    console.log('    mintInitial: симуляция прошла (но токенов нет — не должно было)')
  } catch (e) {
    const msg = (e.shortMessage || e.message || '').replace(/\n/g, ' ')
    // A revert here is expected: the caller has no tokens approved. What
    // matters is that the function EXISTS (not "function selector not found").
    const exists = !msg.toLowerCase().includes('function selector') && !msg.toLowerCase().includes('no data')
    console.log(`    mintInitial существует: ${exists ? 'ДА' : 'НЕТ'}  (${msg.slice(0, 55)})`)
  }
  console.log('')
}

console.log('=== БАЛАНС ===')
console.log('')
const bal = await pub.getBalance({ address: account.address })
console.log(`  ${formatEther(bal)} BNB = $${(Number(formatEther(bal)) * 552.86).toFixed(2)}`)
console.log('')