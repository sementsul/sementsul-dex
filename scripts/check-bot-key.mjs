#!/usr/bin/env node
/**
 * ПРОВЕРКА КЛЮЧА И СРЕДСТВ перед созданием пула BTW/USDT.
 * Ключ не печатается.
 */
import { readFileSync } from 'node:fs'
import { privateKeyToAccount } from 'viem/accounts'
import { createPublicClient, http, formatEther, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const env = {}
for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/)
  if (m) env[m[1]] = m[2]
}

const EXPECTED = '0x922598c9D529836b4b475cE74188D5EeFFb83a88'
const pk = env.BOT_PRIVATE_KEY
if (!pk) { console.log('BOT_PRIVATE_KEY не найден в .env'); process.exit(1) }

const account = privateKeyToAccount(pk.startsWith('0x') ? pk : '0x' + pk)
console.log('=== ПРОВЕРКА КЛЮЧА ===')
console.log('')
console.log('  адрес из ключа   ' + account.address)
console.log('  ожидаемый адрес  ' + EXPECTED)
const match = account.address.toLowerCase() === EXPECTED.toLowerCase()
console.log('  совпадение       ' + (match ? 'ДА' : 'НЕТ — ЭТО ДРУГОЙ КОШЕЛЁК'))
console.log('')
if (!match) {
  console.log('  >>> Ключ не от того кошелька. Останавливаюсь.')
  process.exit(1)
}

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const UNI_POOL = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'

const erc20Abi = [
  { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { name: 'decimals', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { name: 'symbol', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { name: 'allowance', type: 'function', stateMutability: 'view', inputs: [{ name: 'o', type: 'address' }, { name: 's', type: 'address' }], outputs: [{ type: 'uint256' }] },
]

const P = 552.86

const [bnb, wbnb, usdt, btw, gasPrice] = await Promise.all([
  client.getBalance({ address: account.address }),
  client.readContract({ address: WBNB, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] }),
  client.readContract({ address: USDT, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] }),
  client.readContract({ address: BTW, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] }),
  client.getGasPrice(),
])

console.log('=== СРЕДСТВА на ' + account.address + ' ===')
console.log('')
console.log('  BNB    ' + formatEther(bnb).toString() + '   ~$' + (Number(formatEther(bnb)) * P).toFixed(2))
console.log('  WBNB   ' + formatUnits(wbnb, 18) + '   ~$' + (Number(formatUnits(wbnb, 18)) * P).toFixed(2))
console.log('  USDT   ' + formatUnits(usdt, 18) + '   ~$' + Number(formatUnits(usdt, 18)).toFixed(2))
console.log('  BTW    ' + formatUnits(btw, 18))
console.log('')
console.log('  gasPrice ' + Number(gasPrice) / 1e9 + ' gwei')
console.log('')

// цена BTW
const slot0 = await client.readContract({
  address: UNI_POOL,
  abi: [{ name: 'slot0', type: 'function', stateMutability: 'view', inputs: [], outputs: [
    { name: 'sqrtPriceX96', type: 'uint160' }, { name: 'tick', type: 'int24' },
    { name: 'a', type: 'uint16' }, { name: 'b', type: 'uint16' }, { name: 'c', type: 'uint16' },
    { name: 'd', type: 'uint8' }, { name: 'e', type: 'bool' }] }],
  functionName: 'slot0',
})
const sqrtP = Number(slot0[0])
const price = sqrtP ** 2 / 2 ** 192
console.log('  цена BTW ' + price.toPrecision(8) + ' USDT')
console.log('')

// что можно сделать
const totalUsd = Number(formatEther(wbnb)) * P + Number(formatUnits(usdt, 18)) + Number(formatEther(bnb)) * P
console.log('=== ВОЗМОЖНОСТИ ===')
console.log('')
console.log('  всего в USD          ~$' + totalUsd.toFixed(2))
console.log('  нужно на пул минимум  $605.00')
console.log('  хватает              ' + (totalUsd >= 605 ? 'ДА' : 'НЕТ, не хватает $' + (605 - totalUsd).toFixed(2)))
console.log('')
console.log('  Если развернуть весь WBNB в USDT и купить BTW:')
const half = totalUsd / 2
console.log('    на $' + half.toFixed(2) + ' купим ' + (half / price).toFixed(4) + ' BTW')
console.log('    пул получится на $' + (half * 2).toFixed(2))
console.log('')