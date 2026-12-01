#!/usr/bin/env node
/**
 * WHERE IS THE MONEY, AND WHICH PAIR HAS NO COMPETITION?
 *
 * The preflight said there are 0 tokens on the admin wallet. So before anyone
 * creates a pool, I need to know which wallet actually holds the assets that
 * would go into it. And since creating yet another WBNB/USDT pool that nobody
 * routes through is pointless, I also check the pairs that exist NOWHERE.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 30000, retryCount: 2 }) })

const ERC = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
])
const FACT = parseAbi(['function getPool(address,address,uint24) view returns (address)'])

const TOK = {
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  USDT: '0x55d398326f99059fF775485246999027B3197955',
  USDC: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d',
  BTCB: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c',
  ETH: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8',
  slisBNB: '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B',
  BNBx: '0x1bdd3Cf7F79cfB8EdbB955f20ad99211551BA275',
  ankrBNB: '0x52F24a5e03aee338Da5fd9Df68D2b6FAe1178827',
  stkBNB: '0xc2E9d07F66A89c44062459A47a0D2Dc038E4fb16',
  CAKE: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82',
  BUSD: '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56',
  FDUSD: '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409',
}
const PRICE = {
  WBNB: 552.86, USDT: 1, USDC: 1, BTCB: 59536.88, ETH: 1656.2,
  slisBNB: 574.15, BNBx: 560.0, ankrBNB: 570.0, stkBNB: 565.0,
  CAKE: 1.535, BUSD: 1, FDUSD: 1,
}

const WALLETS = {
  'admin/deployer': '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12',
  'mirror': '0xC6CF1A60a724c794BeE2F5425D1e418E8c2deb3A',
  'receiver': '0x22eA591615435a2aF0F705962f85C55FE7B4eB5C',
  'bot': '0x922598c9D529836b4b475cE74188D5EeFFb83a88',
}

console.log('=== ГДЕ ЛЕЖАТ ТОКЕНЫ ===')
console.log('')
for (const [name, addr] of Object.entries(WALLETS)) {
  const bnb = await c.getBalance({ address: addr })
  console.log(`  --- ${name}  ${addr} ---`)
  console.log(`  BNB        ${(Number(bnb) / 1e18).toFixed(6)}  = $${((Number(bnb) / 1e18) * 552.86).toFixed(2)}`)
  let any = false
  for (const [sym, taddr] of Object.entries(TOK)) {
    try {
      const [b, d] = await Promise.all([
        c.readContract({ address: taddr, abi: ERC, functionName: 'balanceOf', args: [addr] }),
        c.readContract({ address: taddr, abi: ERC, functionName: 'decimals' }),
      ])
      const h = Number(b) / 10 ** Number(d)
      if (h > 0.000001) {
        console.log(`  ${sym.padEnd(10)} ${h.toFixed(6).padStart(16)}  ~$${(h * (PRICE[sym] ?? 0)).toFixed(2)}`)
        any = true
      }
    } catch {}
  }
  if (!any) console.log('  (токенов ERC-20 нет)')
  console.log('')
}

console.log('=== ПАРЫ, КОТОРЫХ НЕТ НИГДЕ (ни Pancake, ни Thena, ни мы) ===')
console.log('')
const PANCAKE_V3 = '0x0BFbCF9fa4f9C56B0F40a671Ad40E0805A091865'
const THENA_V3 = '0x306F06C147f064A010530292A1EB6737c3e378e4'
const PANCAKE_V2 = '0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73'
const V2F = parseAbi(['function getPair(address,address) view returns (address)'])
const OUR_FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'

const CANDIDATES = [
  ['WBNB', 'ankrBNB'],
  ['WBNB', 'stkBNB'],
  ['WBNB', 'BNBx'],
  ['WBNB', 'slisBNB'],
  ['ankrBNB', 'slisBNB'],
  ['stkBNB', 'slisBNB'],
  ['BNBx', 'slisBNB'],
  ['ankrBNB', 'BNBx'],
]

const ZERO = '0x0000000000000000000000000000000000000000'
for (const [a, b] of CANDIDATES) {
  const hits = []
  for (const [label, f] of [['PancakeV3', PANCAKE_V3], ['ThenaV3', THENA_V3], ['наш', OUR_FACTORY]]) {
    for (const fee of [100, 500, 2500, 10000]) {
      try {
        const p = await c.readContract({ address: f, abi: FACT, functionName: 'getPool', args: [TOK[a], TOK[b], fee] })
        if (p !== ZERO) {
          const liq = await c.readContract({ address: p, abi: parseAbi(['function liquidity() view returns (uint128)']), functionName: 'liquidity' }).catch(() => 0n)
          hits.push(`${label} ${fee / 10000}% ${p} L=${liq}`)
        }
      } catch {}
    }
  }
  for (const [label, f] of [['PancakeV2', PANCAKE_V2]]) {
    try {
      const p = await c.readContract({ address: f, abi: V2F, functionName: 'getPair', args: [TOK[a], TOK[b]] })
      if (p !== ZERO) hits.push(`${label} ${p}`)
    } catch {}
  }
  console.log(`  ${(a + '/' + b).padEnd(20)} ${hits.length === 0 ? '— НЕТ НИГДЕ —' : ''}`)
  for (const h of hits) console.log(`     ${h}`)
}
console.log('')

console.log('=== ЧТО ЭТО ЗНАЧИТ ===')
console.log('')
console.log('  Если пара есть только у нас — мы не конкурируем по цене с $9M')
console.log('  ликвидности, потому что альтернативы нет. Но тогда возникает')
console.log('  другой вопрос: а кто вообще будет торговать в этом пуле?')
console.log('')
console.log('  Отсутствие пула означает отсутствие спроса на обмен. Это не')
console.log('  упущенная ниша — это, скорее всего, отсутствие рынка.')
console.log('')