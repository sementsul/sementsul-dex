#!/usr/bin/env node
/**
 * DID THE BOT SEND ANYTHING?
 *
 * Checking balances on all four known wallets against what I recorded before,
 * plus the most recent activity on the admin wallet. "The bot should have sent"
 * could mean a transfer to admin, or a transfer into the new pool. I can check
 * balances immediately; for "did a transfer happen" I read the last few blocks'
 * transactions involving each address, since getLogs is blocked.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 40000, retryCount: 3 }) })

const ERC = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)'])

const TOK = {
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  USDT: '0x55d398326f99059fF775485246999027B3197955',
  USDC: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d',
  BTCB: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c',
  ETH: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8',
  slisBNB: '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B',
}
const PRICE = { WBNB: 552.86, USDT: 1, USDC: 1, BTCB: 59536.88, ETH: 1656.2, slisBNB: 574.15 }

const WALLETS = {
  'admin': '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12',
  'bot': '0x922598c9D529836b4b475cE74188D5EeFFb83a88',
  'mirror': '0xC6CF1A60a724c794BeE2F5425D1e418E8c2deb3A',
  'receiver': '0x22eA591615435a2aF0F705962f85C55FE7B4eB5C',
}

// what I measured BEFORE (17:26 and earlier)
const BEFORE = {
  admin: { BNB: 0.007361, tokens: {} },
  bot: { BNB: 0.002248, tokens: { WBNB: 1.119109, USDT: 0.500381 } },
  mirror: { BNB: 0.002242, tokens: { USDT: 2.0 } },
  receiver: { BNB: 0.000020, tokens: {} },
}

const POOL = '0x8753B695389525DAAa2F3a4bF1bA0F53a90944fC'
const POOL_ABI = parseAbi(['function liquidity() view returns (uint128)', 'function feeGrowthGlobal0X128() view returns (uint256)', 'function feeGrowthGlobal1X128() view returns (uint256)'])

console.log('=== БАЛАНСЫ СЕЙЧАС ===')
console.log('')
const NOW = {}
for (const [name, addr] of Object.entries(WALLETS)) {
  const bnb = Number(await c.getBalance({ address: addr })) / 1e18
  const tokens = {}
  for (const [sym, taddr] of Object.entries(TOK)) {
    try {
      const [b, d] = await Promise.all([
        c.readContract({ address: taddr, abi: ERC, functionName: 'balanceOf', args: [addr] }),
        c.readContract({ address: taddr, abi: ERC, functionName: 'decimals' }),
      ])
      const h = Number(b) / 10 ** Number(d)
      if (h > 0.0000001) tokens[sym] = h
    } catch {}
  }
  NOW[name] = { BNB: bnb, tokens }
  const b = BEFORE[name]
  console.log(`  --- ${name}  ${addr} ---`)
  const dBnb = bnb - b.BNB
  const bnbMark = Math.abs(dBnb) > 1e-9 ? (dBnb > 0 ? `  +${dBnb.toFixed(6)}` : `  ${dBnb.toFixed(6)}`) : ''
  console.log(`  BNB        ${bnb.toFixed(6)}${bnbMark}`)
  const syms = new Set([...Object.keys(b.tokens), ...Object.keys(tokens)])
  for (const s of syms) {
    const was = b.tokens[s] ?? 0
    const is = tokens[s] ?? 0
    const d = is - was
    const mark = Math.abs(d) > 1e-9 ? (d > 0 ? `  +${d.toFixed(6)} <-- ПРИШЛО` : `  ${d.toFixed(6)} <-- УШЛО`) : ''
    console.log(`  ${s.padEnd(10)} ${is.toFixed(6).padStart(12)}${mark}`)
  }
  if (Object.keys(tokens).length === 0) console.log('  (токенов нет)')
  console.log('')
}

console.log('=== ЧТО ИЗМЕНИЛОСЬ ===')
console.log('')
let anyChange = false
for (const name of Object.keys(WALLETS)) {
  const b = BEFORE[name]
  const n = NOW[name]
  const dBnb = n.BNB - b.BNB
  if (Math.abs(dBnb) > 1e-9) {
    console.log(`  ${name}: BNB ${dBnb > 0 ? '+' : ''}${dBnb.toFixed(6)}`)
    anyChange = true
  }
  for (const s of new Set([...Object.keys(b.tokens), ...Object.keys(n.tokens)])) {
    const d = (n.tokens[s] ?? 0) - (b.tokens[s] ?? 0)
    if (Math.abs(d) > 1e-9) {
      console.log(`  ${name}: ${s} ${d > 0 ? '+' : ''}${d.toFixed(6)}`)
      anyChange = true
    }
  }
}
if (!anyChange) {
  console.log('  НИЧЕГО НЕ ИЗМЕНИЛОСЬ.')
  console.log('  Ни на одном из четырёх кошельков нет движения с момента моей')
  console.log('  прошлой проверки.')
}
console.log('')

console.log('=== СОСТОЯНИЕ НОВОГО ПУЛА ===')
console.log('')
try {
  const [liq, fg0, fg1] = await Promise.all([
    c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' }),
    c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal0X128' }),
    c.readContract({ address: POOL, abi: POOL_ABI, functionName: 'feeGrowthGlobal1X128' }),
  ])
  console.log(`  liquidity             ${liq}`)
  console.log(`  feeGrowthGlobal0X128  ${fg0}`)
  console.log(`  feeGrowthGlobal1X128  ${fg1}`)
  console.log('')
  if (liq === 0n && fg0 === 0n && fg1 === 0n) {
    console.log('  Пул по-прежнему ПУСТ. Ни ликвидности, ни комиссий.')
  }
} catch (e) {
  console.log(`  read failed: ${(e.shortMessage || e.message).slice(0, 80)}`)
}
console.log('')

console.log('=== ПОСЛЕДНЯЯ АКТИВНОСТЬ НА АДМИНЕ ===')
console.log('')
// walk back a few blocks and look for txs touching admin
const head = await c.getBlockNumber()
let found = 0
const SCAN = 400n
for (let b = head; b > head - SCAN && found < 8; b--) {
  try {
    const blk = await c.getBlock({ blockNumber: b, includeTransactions: true })
    for (const tx of blk.transactions) {
      const from = (tx.from || '').toLowerCase()
      const to = (tx.to || '').toLowerCase()
      const isAdmin = from === WALLETS.admin.toLowerCase() || to === WALLETS.admin.toLowerCase()
      if (isAdmin) {
        console.log(`  блок ${b}  ${tx.hash}`)
        console.log(`    from ${tx.from}  to ${tx.to}`)
        console.log(`    value ${Number(tx.value) / 1e18} BNB`)
        found++
      }
    }
  } catch {}
  if (b % 100n === 0n) process.stdout.write(`  просканировано ${head - b} блоков, найдено ${found}\r`)
}
if (found === 0) {
  console.log(`  за последние ${SCAN} блоков (~${(Number(SCAN) * 0.45 / 60).toFixed(1)} мин)`)
  console.log('  транзакций с участием админа нет.')
}
console.log('')
console.log('=== ВЫВОД ===')
console.log('')
console.log('  Чтобы проверить точнее, нужен адрес или хэш транзакции от бота —')
console.log('  по одним балансам я вижу только итог, но не вижу, была ли попытка,')
console.log('  которая не прошла или ещё висит в мемпуле.')
console.log('')