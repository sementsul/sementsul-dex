#!/usr/bin/env node
/**
 * Создание пула WBNB/slisBNB тира 0.05% на новом SementsulV3Factory
 * и заливка ликвидности через mintInitial в одной полосе 370..390.
 *
 * Почему mintInitial, а не createPool + initializePrice + mint:
 * createPool создаёт пул БЕЗ цены, и между createPool и первой заливкой
 * цену мог выставить любой желающий. mintInitial пишет цену и ликвидность
 * одной транзакцией, поэтому перехватить цену нечем.
 */
import { createWalletClient, createPublicClient, http, parseAbi, formatUnits, formatEther } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { bsc } from 'viem/chains'
import { readFileSync } from 'node:fs'

const RPC = 'https://bsc-mainnet.public.blastapi.io'
const FACTORY = '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'

const FEE = 500
const TICK_LOWER = 370
const TICK_UPPER = 390
const SQRT_P = 80747812582871111602129223516n
const LIQUIDITY = 30795452807458502692n

// ---- ключ ----
const envPath = new URL('../.env', import.meta.url)
let key
for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*DEPLOYER_KEY\s*=\s*(.+?)\s*$/)
  if (m) key = m[1].replace(/^["']|["']$/g, '')
}
if (!key) throw new Error('DEPLOYER_KEY not found in .env')
if (!key.startsWith('0x')) key = '0x' + key

const account = privateKeyToAccount(key)
const pub = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })
const wallet = createWalletClient({ chain: bsc, account, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })

const FACTORY_ABI = parseAbi([
  'function createPool(address,address,uint24) returns (address)',
  'function getPool(address,address,uint24) view returns (address)',
])
const POOL_ABI = parseAbi([
  'function mintInitial(uint160,int24,int24,uint128) returns (uint256,uint256)',
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])
const ERC = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
])

const [t0, t1] = SLIS.toLowerCase() < WBNB.toLowerCase() ? [SLIS, WBNB] : [WBNB, SLIS]

async function main() {
  console.log('=== СОЗДАНИЕ ПУЛА WBNB/slisBNB, тир 0.05% ===')
  console.log('')
  console.log('  кошелёк  ', account.address)
  console.log('  фабрика  ', FACTORY)
  console.log('  token0   ', t0, t0 === SLIS ? '(slisBNB)' : '(WBNB)')
  console.log('  token1   ', t1, t1 === SLIS ? '(slisBNB)' : '(WBNB)')
  console.log('')

  const bnb = await pub.getBalance({ address: account.address })
  console.log('  BNB      ', formatEther(bnb))
  const b0 = await pub.readContract({ address: t0, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const b1 = await pub.readContract({ address: t1, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  console.log('  token0   ', formatUnits(b0, 18))
  console.log('  token1   ', formatUnits(b1, 18))
  console.log('')

  // ---- 1. есть ли уже пул ----
  let pool = await pub.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'getPool', args: [t0, t1, FEE] })
  if (pool !== '0x0000000000000000000000000000000000000000') {
    console.log('  пул уже существует:', pool)
  } else {
    console.log('  1/3 createPool ...')
    const hash = await wallet.writeContract({
      address: FACTORY, abi: FACTORY_ABI, functionName: 'createPool', args: [t0, t1, FEE],
    })
    console.log('      tx', hash)
    const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
    console.log('      статус', rc.status, ' блок', rc.blockNumber, ' газ', rc.gasUsed)
    if (rc.status !== 'success') throw new Error('createPool failed')
    pool = await pub.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'getPool', args: [t0, t1, FEE] })
    console.log('      пул', pool)
  }
  console.log('')

  // ---- 2. approves ----
  for (const [name, token] of [['token0', t0], ['token1', t1]]) {
    const cur = await pub.readContract({ address: token, abi: ERC, functionName: 'allowance', args: [account.address, pool] })
    if (cur >= LIQUIDITY) {
      console.log(`  2/3 ${name} allowance уже есть: ${formatUnits(cur, 18)}`)
      continue
    }
    console.log(`  2/3 approve ${name} -> пул ...`)
    const hash = await wallet.writeContract({
      address: token, abi: ERC, functionName: 'approve',
      args: [pool, 2n ** 256n - 1n],
    })
    const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
    console.log('      tx', hash, ' статус', rc.status)
    if (rc.status !== 'success') throw new Error('approve failed')
  }
  console.log('')

  // ---- 3. mintInitial ----
  const slot0raw = await pub.request({
    method: 'eth_call',
    params: [{ to: pool, data: '0x3850c7bd' }, 'latest'],
  })
  const priceNow = BigInt('0x' + slot0raw.slice(2, 66))
  if (priceNow !== 0n) {
    console.log('  ВНИМАНИЕ: цена уже установлена:', priceNow.toString())
    console.log('  mintInitial больше не сработает (SEM: P_SET).')
    console.log('  Значит пул уже инициализирован — заливаем обычным mint.')
    return
  }

  console.log('  3/3 mintInitial ...')
  console.log('      sqrtPriceX96', SQRT_P.toString())
  console.log('      тики        ', TICK_LOWER, '..', TICK_UPPER)
  console.log('      L           ', LIQUIDITY.toString())
  const hash = await wallet.writeContract({
    address: pool, abi: POOL_ABI, functionName: 'mintInitial',
    args: [SQRT_P, TICK_LOWER, TICK_UPPER, LIQUIDITY],
  })
  console.log('      tx', hash)
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180000 })
  console.log('      статус', rc.status, ' блок', rc.blockNumber, ' газ', rc.gasUsed)
  if (rc.status !== 'success') throw new Error('mintInitial failed')

  console.log('')
  console.log('=== ГОТОВО ===')
  const s = await pub.request({ method: 'eth_call', params: [{ to: pool, data: '0x3850c7bd' }, 'latest'] })
  const sp = BigInt('0x' + s.slice(2, 66))
  const tickHex = BigInt('0x' + s.slice(66, 130))
  let tickVal = Number(tickHex)
  if (tickVal > 0x7fffff) tickVal -= 0x1000000
  const liq = await pub.readContract({ address: pool, abi: POOL_ABI, functionName: 'liquidity' })
  console.log('  пул      ', pool)
  console.log('  цена     ', (Number(sp) ** 2 / 2 ** 192).toFixed(9), 'WBNB за 1 slisBNB')
  console.log('  тик      ', tickVal)
  console.log('  liquidity', liq.toString())
  console.log('')
  console.log('  ссылка   https://bscscan.com/address/' + pool)
}

main().catch((e) => {
  console.error('ОШИБКА:', e.shortMessage ?? e.message)
  if (e.details) console.error('детали:', e.details)
  process.exit(1)
})