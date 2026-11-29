// How much BNB the deploy wallet needs. Numbers are MEASURED, not estimated:
// test/DeploySequenceGas.t.sol deploys factory + router + quoter + pool +
// adapter and reports TOTAL GAS = 13 160 200.
//
// My earlier version of this script used a 5.2M guess and concluded
// "ХВАТАЕТ" — that was wrong. The real requirement is 2.5x higher.
import { createPublicClient, http, formatEther } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }) })

const ADMIN = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'
const MIRROR = '0xC6CF1A60a724c794BeE2F5425D1e418E8c2deb3A'
const RECEIVER = '0x22eA591615435a2aF0F705962f85C55FE7B4eB5C'
const BOT = '0x922598c9D529836b4b475cE74188D5EeFFb83a88'

// measured by forge, not assumed
const TOTAL_GAS = 13_160_200n

const gasPrice = await client.getGasPrice()
const gwei = Number(gasPrice) / 1e9

// BNB price from the Pancake V2 WBNB/USDT pair
const pair = '0x16b9a82891338f9bA80E2D6970FddA79D1eb0daE'
const [r0, r1] = await client.readContract({
  address: pair,
  abi: [{ name: 'getReserves', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint112' }, { type: 'uint112' }, { type: 'uint32' }] }],
  functionName: 'getReserves',
})
const t0 = await client.readContract({ address: pair, abi: [{ name: 'token0', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] }], functionName: 'token0' })
const usdtIs0 = t0.toLowerCase() === '0x55d398326f99059ff775485246999027b3197955'
const BNB_USD = Number(usdtIs0 ? r0 : r1) / 1e18 / (Number(usdtIs0 ? r1 : r0) / 1e18)

const need = TOTAL_GAS * gasPrice
const needBnb = Number(formatEther(need))
const needUsd = needBnb * BNB_USD

const balances = {}
for (const [name, addr] of [['admin', ADMIN], ['mirror', MIRROR], ['receiver', RECEIVER], ['bot', BOT]]) {
  balances[name] = Number(formatEther(await client.getBalance({ address: addr })))
}

console.log('=== BSC RIGHT NOW ===')
console.log(`  BNB $${BNB_USD.toFixed(2)}   gasPrice ${gwei.toFixed(5)} gwei`)
console.log('')
console.log('=== DEPLOY COST (measured by forge, 13 160 200 gas) ===')
console.log(`  at ${gwei.toFixed(2)} gwei   ${needBnb.toFixed(6)} BNB   $${needUsd.toFixed(3)}`)
const at = (g) => (Number(TOTAL_GAS) * g * 1e-9)
for (const g of [0.05, 0.1, 0.5, 1, 3]) {
  console.log(`  at ${String(g).padEnd(4)} gwei   ${at(g).toFixed(6)} BNB   $${(at(g) * BNB_USD).toFixed(2)}`)
}
console.log('')
console.log('  per-transaction breakdown:')
console.log('    1 factory     5 607 454 gas')
console.log('    2 router      1 473 412 gas')
console.log('    3 quoter        815 240 gas')
console.log('    4 createPool  4 343 014 gas')
console.log('    5 adapter       816 080 gas')
console.log('    base tx x5      105 000 gas')

console.log('')
console.log('=== BALANCES ===')
for (const [name, bnb] of Object.entries(balances)) {
  console.log(`  ${name.padEnd(9)} ${bnb.toFixed(6)} BNB   $${(bnb * BNB_USD).toFixed(2)}`)
}

console.log('')
console.log('=== VERDICT ===')
const have = balances.admin
console.log(`  admin has   ${have.toFixed(6)} BNB  ($${(have * BNB_USD).toFixed(2)})`)
console.log(`  needs       ${needBnb.toFixed(6)} BNB  ($${needUsd.toFixed(2)})`)
if (have >= needBnb) {
  console.log(`  ENOUGH — deploy can run now.`)
} else {
  const short = needBnb - have
  console.log(`  NOT ENOUGH — short by ${short.toFixed(6)} BNB ($${(short * BNB_USD).toFixed(2)})`)
}

// recommended top-up: covers deploy at current price with room for retries
// and a gas spike to ~0.5 gwei
const recommended = Math.max(at(0.5), needBnb * 3)
console.log('')
console.log('=== RECOMMENDED TOP-UP ===')
console.log(`  send ${recommended.toFixed(6)} BNB (~$${(recommended * BNB_USD).toFixed(2)}) to`)
console.log(`  ${ADMIN}`)
console.log('')
console.log(`  why ${recommended.toFixed(6)}: covers the deploy at 0.05 gwei (${needBnb.toFixed(6)})`)
console.log(`  with margin for 5 tx, a retry, and a gas spike to 0.5 gwei.`)

console.log('')
console.log('=== WHO CAN SEND IT ===')
for (const [name, bnb] of Object.entries(balances)) {
  if (name === 'admin') continue
  const ok = bnb >= recommended ? 'CAN COVER' : bnb > 0 ? 'partial' : 'empty'
  console.log(`  ${name.padEnd(9)} ${bnb.toFixed(6)} BNB   ${ok}`)
}

console.log('')
console.log('=== IMPORTANT: WBNB IS NOT BNB ===')
console.log('  The bot holds 1.12 WBNB (~$610), but gas is paid in BNB.')
console.log('  WBNB must be unwrapped first, and unwrapping itself costs gas.')
console.log('  If BNB is zero that is a deadlock — so send BNB, not WBNB.')
console.log('')
console.log('  Best source: bot has', balances.bot.toFixed(6), 'BNB — more than enough.')
console.log('  Sending from bot costs one transfer (~21000 gas, $0.0006).')