#!/usr/bin/env node
/**
 * Find the exact tx in block 136631927 -- the user's hash and the one my scan
 * printed differ by two characters, so one of them has a typo. The chain is the
 * authority, so I scan the block itself.
 */
import { createPublicClient, http, formatEther } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 40000, retryCount: 2 }) })

const ADMIN = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'
const BOT = '0x922598c9D529836b4b475cE74188D5EeFFb83a88'
const BLOCK = 136631927n

console.log('=== БЛОК 136631927 ===')
console.log('')
const blk = await c.getBlock({ blockNumber: BLOCK, includeTransactions: true })
console.log(`  timestamp ${new Date(Number(blk.timestamp) * 1000).toISOString()}`)
console.log(`  tx в блоке ${blk.transactions.length}`)
console.log('')

for (const tx of blk.transactions) {
  const from = (tx.from || '').toLowerCase()
  const to = (tx.to || '').toLowerCase()
  if (!(from === BOT.toLowerCase() || to === ADMIN.toLowerCase() || from === ADMIN.toLowerCase())) continue
  console.log('  --------------------------------------------------')
  console.log(`  hash    ${tx.hash}`)
  console.log(`  from    ${tx.from}`)
  console.log(`  to      ${tx.to}`)
  console.log(`  value   ${formatEther(tx.value)} BNB = $${(Number(formatEther(tx.value)) * 552.86).toFixed(2)}`)
  console.log(`  input   ${tx.input}`)
  console.log(`  from=bot?   ${from === BOT.toLowerCase() ? 'ДА' : 'нет'}`)
  console.log(`  to=admin?   ${to === ADMIN.toLowerCase() ? 'ДА' : 'нет'}`)
  try {
    const rc = await c.getTransactionReceipt({ hash: tx.hash })
    console.log(`  status  ${rc.status}`)
    console.log(`  gasUsed ${rc.gasUsed}`)
    console.log(`  газ в $ ${(Number(rc.gasUsed * rc.effectiveGasPrice) / 1e18 * 552.86).toFixed(5)}`)
  } catch (e) {
    console.log(`  receipt: ${(e.shortMessage || e.message).slice(0, 50)}`)
  }
  console.log('')
}

console.log('=== БАЛАНСЫ АДМИНА СЕЙЧАС ===')
console.log('')
const bnb = await c.getBalance({ address: ADMIN })
console.log(`  BNB  ${formatEther(bnb)} = $${(Number(formatEther(bnb)) * 552.86).toFixed(2)}`)
console.log('')
console.log('  Хватит ли на тест механики?')
console.log('')
const STEPS = [
  ['initializePrice', 60_000],
  ['wrap BNB -> WBNB', 50_000],
  ['approve WBNB', 50_000],
  ['approve slisBNB', 50_000],
  ['swap BNB -> slisBNB (через Pancake)', 250_000],
  ['mint в наш пул', 400_000],
  ['swap через наш пул (тест)', 250_000],
  ['collect', 100_000],
  ['burn', 200_000],
]
const gwei = 0.05
let total = 0
for (const [name, gas] of STEPS) {
  total += gas
  console.log(`  ${name.padEnd(38)} ${gas.toLocaleString('en-US').padStart(9)} gas = $${(gas * gwei * 1e-9 * 552.86).toFixed(5)}`)
}
const cost = total * gwei * 1e-9
console.log(`  ${'ИТОГО ГАЗ'.padEnd(38)} ${total.toLocaleString('en-US').padStart(9)} gas = ${cost.toFixed(6)} BNB = $${(cost * 552.86).toFixed(3)}`)
console.log('')
const have = Number(formatEther(bnb))
console.log(`  есть    ${have.toFixed(6)} BNB`)
console.log(`  нужно   ${(cost + 0.004).toFixed(6)} BNB (газ + ~0.004 на сами токены)`)
console.log(`  вердикт ${have > cost + 0.004 ? 'ХВАТАЕТ' : 'НЕ ХВАТАЕТ ' + ((cost + 0.004 - have) * 552.86).toFixed(2) + '$'}`)
console.log('')
console.log('  Внимание: этих денег хватит только на ГАЗ. Сами токены для пула')
console.log('  (WBNB + slisBNB) надо купить отдельно — минимум ~$5-10, чтобы')
console.log('  своп вообще имел смысл проверять.')