#!/usr/bin/env node
/**
 * CREATE WBNB/slisBNB 0.25% ON OUR OWN FACTORY — mechanics test only.
 *
 * Purpose (user's choice): verify the contracts actually work on mainnet.
 * Not to earn fees - there is no liquidity to provide and none on the admin
 * wallet. So success = the pool exists, has code, and reports the right
 * tokens / fee / tickSpacing.
 *
 * SAFETY:
 *   - simulate with eth_call FIRST and abort if it reverts
 *   - check balance covers gas with margin
 *   - createPool is permissionless and the pool starts empty, so the only
 *     money at risk is one gas payment (~$0.08)
 *
 * NOTE on what createPool does NOT do: it calls initialize(token0,token1,fee,
 * spacing) with NO price argument, so sqrtPriceX96 stays 0. The first mint()
 * sets the price. Since we have no tokens, the pool will read price=0 and
 * liquidity=0 afterwards. That is expected and is not a failure.
 */
import { createPublicClient, createWalletClient, http, parseAbi, encodeFunctionData } from 'viem'
import { bsc } from 'viem/chains'
import { privateKeyToAccount } from 'viem/accounts'
import { readFileSync } from 'node:fs'

const DRY_RUN = process.argv.includes('--dry-run')

const env = readFileSync('.env', 'utf8')
const getEnv = (k) => {
  const m = env.match(new RegExp('^' + k + '=(.*)$', 'm'))
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : null
}
const rawPk = getEnv('DEPLOYER_KEY')
if (!rawPk) throw new Error('DEPLOYER_KEY missing')
const account = privateKeyToAccount(rawPk.startsWith('0x') ? rawPk : '0x' + rawPk)

const transport = http('https://bsc-rpc.publicnode.com', { timeout: 60000, retryCount: 3 })
const pub = createPublicClient({ chain: bsc, transport })
const wallet = createWalletClient({ chain: bsc, transport, account })

const FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const FEE = 2500

const F = parseAbi([
  'function createPool(address tokenA, address tokenB, uint24 fee) returns (address pool)',
  'function tickSpacingFor(uint24) view returns (int24)',
  'function getPool(address,address,uint24) view returns (address)',
  'function allPoolsLength() view returns (uint256)',
  'function poolFor(address,address,uint24) view returns (address)',
])
const POOL = parseAbi([
  'function liquidity() view returns (uint128)',
  'function fee() view returns (uint24)',
  'function tickSpacing() view returns (int24)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
  'function factory() view returns (address)',
])

const ZERO = '0x0000000000000000000000000000000000000000'

console.log('=== PRE-FLIGHT ===')
console.log('')
console.log(`  mode       ${DRY_RUN ? 'DRY RUN (ничего не отправится)' : 'LIVE (отправит транзакцию)'}`)
console.log(`  account    ${account.address}`)

const bal = await pub.getBalance({ address: account.address })
console.log(`  balance    ${(Number(bal) / 1e18).toFixed(6)} BNB`)

const ts = await pub.readContract({ address: FACTORY, abi: F, functionName: 'tickSpacingFor', args: [FEE] })
console.log(`  0.25% tier tickSpacing = ${ts}`)
if (Number(ts) === 0) throw new Error('0.25% tier is not enabled')

const existing = await pub.readContract({ address: FACTORY, abi: F, functionName: 'getPool', args: [WBNB, SLIS, FEE] })
console.log(`  existing pool = ${existing}`)
if (existing !== ZERO) {
  console.log('')
  console.log('  ПУЛ УЖЕ СУЩЕСТВУЕТ — создавать нечего. Читаю его состояние.')
  await reportPool(existing)
  process.exit(0)
}

const predicted = await pub.readContract({ address: FACTORY, abi: F, functionName: 'poolFor', args: [WBNB, SLIS, FEE] })
const lenBefore = await pub.readContract({ address: FACTORY, abi: F, functionName: 'allPoolsLength' })
console.log(`  predicted    ${predicted}`)
console.log(`  pools before ${lenBefore}`)
console.log('')

const data = encodeFunctionData({ abi: F, functionName: 'createPool', args: [WBNB, SLIS, FEE] })

console.log('=== SIMULATION (eth_call) ===')
console.log('')
try {
  const sim = await pub.call({ account: account.address, to: FACTORY, data })
  console.log(`  eth_call OK, returned ${sim.data}`)
  const fromSim = '0x' + sim.data.slice(-40)
  console.log(`  pool address from simulation: ${fromSim}`)
  if (fromSim.toLowerCase() !== predicted.toLowerCase()) {
    console.log('  WARNING: simulated address differs from poolFor()')
  }
} catch (e) {
  console.log(`  eth_call REVERTED: ${e.shortMessage || e.message}`)
  console.log('  Прерываю — транзакция не отправлена.')
  process.exit(1)
}
console.log('')

const gp = await pub.getGasPrice()
const gasEst = await pub.estimateGas({ account: account.address, to: FACTORY, data })
const cost = gasEst * gp
console.log('=== GAS ===')
console.log('')
console.log(`  gasPrice    ${Number(gp) / 1e9} gwei`)
console.log(`  estimateGas ${gasEst.toString()}`)
console.log(`  cost        ${(Number(cost) / 1e18).toFixed(6)} BNB = $${((Number(cost) / 1e18) * 552.86).toFixed(4)}`)
console.log(`  after       ${((Number(bal) - Number(cost)) / 1e18).toFixed(6)} BNB останется`)
console.log('')

if (Number(bal) < Number(cost) * 2) {
  throw new Error('Недостаточно BNB с запасом 2x')
}

if (DRY_RUN) {
  console.log('DRY RUN завершён. Всё готово, но транзакция НЕ отправлена.')
  console.log('Запустите без --dry-run, чтобы выполнить.')
  process.exit(0)
}

console.log('=== SENDING ===')
console.log('')
const hash = await wallet.writeContract({
  address: FACTORY,
  abi: F,
  functionName: 'createPool',
  args: [WBNB, SLIS, FEE],
  gas: (gasEst * 12n) / 10n,
  gasPrice: gp,
})
console.log(`  tx ${hash}`)
console.log('  ждём подтверждения...')
const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 })
console.log(`  status   ${receipt.status}`)
console.log(`  block    ${receipt.blockNumber}`)
console.log(`  gasUsed  ${receipt.gasUsed}`)
console.log(`  cost     ${(Number(receipt.gasUsed * receipt.effectiveGasPrice) / 1e18).toFixed(6)} BNB`)
console.log('')

if (receipt.status !== 'success') throw new Error('transaction failed')

console.log('=== VERIFY ON CHAIN ===')
console.log('')
const pool = await pub.readContract({ address: FACTORY, abi: F, functionName: 'getPool', args: [WBNB, SLIS, FEE] })
console.log(`  getPool     ${pool}`)
console.log(`  predicted   ${predicted}`)
console.log(`  match       ${pool.toLowerCase() === predicted.toLowerCase() ? 'ДА' : 'НЕТ'}`)
const lenAfter = await pub.readContract({ address: FACTORY, abi: F, functionName: 'allPoolsLength' })
console.log(`  pools       ${lenBefore} -> ${lenAfter}`)
console.log('')
if (pool.toLowerCase() !== predicted.toLowerCase()) throw new Error('address mismatch vs poolFor')
await reportPool(pool)

async function reportPool(addr) {
  console.log('  --- состояние пула ---')
  const code = await pub.getCode({ address: addr })
  console.log(`  code        ${((code.length - 2) / 2).toLocaleString('en-US')} bytes`)
  const [liq, fee, spacing, t0, t1, fac] = await Promise.all([
    pub.readContract({ address: addr, abi: POOL, functionName: 'liquidity' }),
    pub.readContract({ address: addr, abi: POOL, functionName: 'fee' }),
    pub.readContract({ address: addr, abi: POOL, functionName: 'tickSpacing' }),
    pub.readContract({ address: addr, abi: POOL, functionName: 'token0' }),
    pub.readContract({ address: addr, abi: POOL, functionName: 'token1' }),
    pub.readContract({ address: addr, abi: POOL, functionName: 'factory' }),
  ])
  console.log(`  liquidity   ${liq}`)
  console.log(`  fee         ${Number(fee) / 10000}%`)
  console.log(`  tickSpacing ${spacing}`)
  console.log(`  token0      ${t0} ${t0.toLowerCase() === SLIS.toLowerCase() ? '(slisBNB)' : t0.toLowerCase() === WBNB.toLowerCase() ? '(WBNB)' : ''}`)
  console.log(`  token1      ${t1} ${t1.toLowerCase() === SLIS.toLowerCase() ? '(slisBNB)' : t1.toLowerCase() === WBNB.toLowerCase() ? '(WBNB)' : ''}`)
  console.log(`  factory     ${fac} ${fac.toLowerCase() === FACTORY.toLowerCase() ? '(наш)' : '(ЧУЖОЙ!)'}`)
  console.log('')
  console.log('  Ожидаемо: liquidity = 0 и цена = 0, потому что createPool вызывает')
  console.log('  initialize(token0,token1,fee,spacing) БЕЗ цены. Первый mint()')
  console.log('  задал бы цену. У нас нет токенов, поэтому цена останется 0.')
  console.log('  Это не сбой — это отсутствие ликвидности.')
}