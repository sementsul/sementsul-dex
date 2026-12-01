#!/usr/bin/env node
/**
 * WHERE DID THE 0.0128 WBNB GO?
 *
 * Bot WBNB dropped 1.119109 -> 1.106309 (-0.012800) but the admin wallet has
 * zero tokens. So the transfer went somewhere else. Both wallets also gained
 * BNB, which means someone funded gas for both.
 *
 * Scanning recent blocks for any tx FROM the bot, and decoding WBNB Transfer
 * events by reading block receipts (getLogs is blocked, receipts are not).
 */
import { createPublicClient, http, parseAbi, decodeEventLog } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 40000, retryCount: 3 }) })

const BOT = '0x922598c9D529836b4b475cE74188D5EeFFb83a88'
const ADMIN = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const POOL = '0x8753B695389525DAAa2F3a4bF1bA0F53a90944fC'

const TRANSFER = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)'])

console.log('=== СКАНИРУЮ БЛОКИ НА ТРАНЗАКЦИИ БОТА ===')
console.log('')
const head = await c.getBlockNumber()
console.log(`  head ${head}`)
console.log('')

const SCAN = 1500n
const hits = []
const wbnbTransfers = []
let scanned = 0
for (let b = head; b > head - SCAN; b--) {
  try {
    const blk = await c.getBlock({ blockNumber: b, includeTransactions: true })
    scanned++
    for (const tx of blk.transactions) {
      const from = (tx.from || '').toLowerCase()
      const to = (tx.to || '').toLowerCase()
      if (from === BOT.toLowerCase()) {
        hits.push({ block: b, hash: tx.hash, from: tx.from, to: tx.to, value: tx.value, input: tx.input })
      }
      if (from === ADMIN.toLowerCase()) {
        hits.push({ block: b, hash: tx.hash, from: tx.from, to: tx.to, value: tx.value, input: tx.input })
      }
      // WBNB contract calls that might be transfers
      if (to === WBNB.toLowerCase() || from === BOT.toLowerCase() || from === ADMIN.toLowerCase()) {
        wbnbTransfers.push({ block: b, hash: tx.hash })
      }
    }
  } catch {}
  if (Number(head - b) % 300 === 0) process.stdout.write(`  ${head - b} блоков\r`)
}
console.log(`\n  просканировано ${scanned} блоков (~${(Number(SCAN) * 0.45 / 60).toFixed(1)} мин)`)
console.log(`  транзакций бота/админа: ${hits.length}`)
console.log('')

for (const h of hits.slice(0, 20)) {
  console.log(`  блок ${h.block}  ${h.hash}`)
  console.log(`    from ${h.from}`)
  console.log(`    to   ${h.to}`)
  console.log(`    value ${Number(h.value) / 1e18} BNB`)
  console.log(`    input ${h.input.slice(0, 10)} ${h.input.length > 10 ? `(${(h.input.length - 2) / 2} байт)` : ''}`)
  // try to decode WBNB Transfer from receipt
  try {
    const rc = await c.getTransactionReceipt({ hash: h.hash })
    for (const log of rc.logs) {
      if (log.address.toLowerCase() === WBNB.toLowerCase()) {
        try {
          const dec = decodeEventLog({ abi: TRANSFER, data: log.data, topics: log.topics })
          console.log(`    WBNB Transfer: ${dec.args.from} -> ${dec.args.to} : ${Number(dec.args.value) / 1e18}`)
        } catch {}
      }
    }
    if (rc.status !== 'success') console.log(`    STATUS: ${rc.status}`)
  } catch {}
  console.log('')
}

// Also directly: did admin ever receive WBNB? Check current + the transfer recipients
console.log('=== ИЩУ, КТО ПОЛУЧИЛ WBNB ОТ БОТА ===')
console.log('')
const found = []
for (const h of hits) {
  try {
    const rc = await c.getTransactionReceipt({ hash: h.hash })
    for (const log of rc.logs) {
      if (log.address.toLowerCase() !== WBNB.toLowerCase()) continue
      try {
        const dec = decodeEventLog({ abi: TRANSFER, data: log.data, topics: log.topics })
        if (dec.args.from.toLowerCase() === BOT.toLowerCase()) {
          found.push({ hash: h.hash, block: h.block, to: dec.args.to, value: dec.args.value })
        }
      } catch {}
    }
  } catch {}
}
if (found.length === 0) {
  console.log('  В этих блоках не нашёл Transfer ОТ бота.')
  console.log('  Значит перевод был раньше, либо это был approve, либо перевод')
  console.log('  сделан контрактом, а не прямой транзакцией с кошелька бота.')
} else {
  for (const f of found) {
    console.log(`  ${f.value ? Number(f.value) / 1e18 : 0} WBNB -> ${f.to}`)
    console.log(`    tx ${f.hash} блок ${f.block}`)
    console.log(`    это админ? ${f.to.toLowerCase() === ADMIN.toLowerCase() ? 'ДА' : 'НЕТ'}`)
    console.log(`    это пул?  ${f.to.toLowerCase() === POOL.toLowerCase() ? 'ДА' : 'НЕТ'}`)
  }
}
console.log('')

console.log('=== ТЕКУЩИЕ БАЛАНСЫ WBNB У ВСЕХ ===')
console.log('')
const ERC = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)'])
const CHECK = {
  admin: ADMIN,
  bot: BOT,
  pool: POOL,
  mirror: '0xC6CF1A60a724c794BeE2F5425D1e418E8c2deb3A',
  receiver: '0x22eA591615435a2aF0F705962f85C55FE7B4eB5C',
}
for (const [n, a] of Object.entries(CHECK)) {
  const b = await c.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [a] })
  console.log(`  ${n.padEnd(10)} ${(Number(b) / 1e18).toFixed(6)} WBNB`)
}
console.log('')

console.log('=== ИТОГ ===')
console.log('')
console.log('  Факты:')
console.log('    bot   BNB  +0.003750, WBNB -0.012800')
console.log('    admin BNB  +0.009044, токенов 0')
console.log('    пул:   liquidity 0')
console.log('')
console.log('  Значит WBNB ушёл НЕ на админа и НЕ в пул. Нужен адрес получателя.')
console.log('')