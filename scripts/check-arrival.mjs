#!/usr/bin/env node
/**
 * CHECK WHAT ARRIVED, then decide the test size from the ACTUAL balances.
 *
 * Last time I assumed and got it wrong (I expected a token transfer and read
 * "bot sent nothing"). So: read every balance on the admin wallet, diff against
 * the last recorded state, and only then size the mechanics test.
 */
import { createPublicClient, http, parseAbi, formatEther } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 40000, retryCount: 2 }) })

const ADMIN = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const BTCB = '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c'
const ETH = '0x2170Ed0880ac9A755fd29B2688956BD959F933F8'
const BUSD = '0xe9e7CEA3DedcA5984780Bafc599bD69ADd087D56'

const ERC = parseAbi(['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)'])

const PRICE = { WBNB: 552.86, slisBNB: 574.15, USDT: 1, BTCB: 59536.88, ETH: 1656.2, BUSD: 1 }
const TOK = { WBNB, slisBNB: SLIS, USDT, BTCB, ETH, BUSD }

const BEFORE = { BNB: 0.0164050019524001 }

console.log('=== ЧТО ПРИШЛО НА АДМИНА ===')
console.log('')
const bnb = Number(formatEther(await c.getBalance({ address: ADMIN })))
const dBnb = bnb - BEFORE.BNB
console.log(`  BNB   ${bnb.toFixed(6)}   ${Math.abs(dBnb) > 1e-9 ? (dBnb > 0 ? `+${dBnb.toFixed(6)} = +$${(dBnb * 552.86).toFixed(2)} <-- ПРИШЛО` : `${dBnb.toFixed(6)} <-- УШЛО`) : 'без изменений'}`)
console.log('')

let totalUsd = bnb * 552.86
console.log('  токены:')
let anyTok = false
for (const [sym, addr] of Object.entries(TOK)) {
  try {
    const [b, d] = await Promise.all([
      c.readContract({ address: addr, abi: ERC, functionName: 'balanceOf', args: [ADMIN] }),
      c.readContract({ address: addr, abi: ERC, functionName: 'decimals' }),
    ])
    const h = Number(b) / 10 ** Number(d)
    if (h > 0) {
      console.log(`    ${sym.padEnd(9)} ${h.toFixed(8).padStart(16)}  = $${(h * PRICE[sym]).toFixed(2)}`)
      totalUsd += h * PRICE[sym]
      anyTok = true
    }
  } catch {}
}
if (!anyTok) console.log('    (ни одного токена)')
console.log('')
console.log(`  ВСЕГО НА АДМИНЕ: $${totalUsd.toFixed(2)}`)
console.log('')

// also check bot, in case they sent to bot by mistake
const BOT = '0x922598c9D529836b4b475cE74188D5EeFFb83a88'
const botBnb = Number(formatEther(await c.getBalance({ address: BOT })))
const botWbnb = await c.readContract({ address: WBNB, abi: ERC, functionName: 'balanceOf', args: [BOT] })
console.log('  для сравнения, бот:')
console.log(`    BNB   ${botBnb.toFixed(6)}`)
console.log(`    WBNB  ${(Number(botWbnb) / 1e18).toFixed(6)}`)
console.log('')

console.log('=== РАЗМЕР ТЕСТА ПО ФАКТИЧЕСКИМ СРЕДСТВАМ ===')
console.log('')
if (!anyTok) {
  console.log('  Токенов нет. Но это НЕ блокер:')
  console.log('  BNB можно обернуть в WBNB, а slisBNB купить на Pancake за тот же BNB.')
  console.log('  Оба шага — часть теста.')
  console.log('')
  const usable = Math.max(0, bnb - 0.003) // keep gas reserve
  console.log(`  BNB доступно для теста: ${usable.toFixed(6)} = $${(usable * 552.86).toFixed(2)}`)
  console.log(`  (оставляю 0.003 BNB ~ $1.66 на газ сверх расчётного)`)
  console.log('')
  const half = usable / 2
  console.log(`  план: ${half.toFixed(6)} BNB -> WBNB,  ${half.toFixed(6)} BNB -> slisBNB`)
  console.log(`  это ~$${(half * 552.86).toFixed(2)} с каждой стороны`)
  console.log('')
  if (usable * 552.86 < 2) {
    console.log('  МАЛОВАТО. Меньше $2 на сторону — своп будет микроскопическим,')
    console.log('  но для проверки МЕХАНИКИ (проходит ли транзакция) этого хватит.')
  }
} else {
  console.log('  Токены есть — можно тестировать без покупки slisBNB.')
}
console.log('')

console.log('=== ПРОВЕРКА, ЧТО ПУЛ ЖДЁТ ===')
console.log('')
const POOL = '0x8753B695389525DAAa2F3a4bF1bA0F53a90944fC'
const raw = await c.call({ to: POOL, data: '0x3850c7bd' })
const sqrtNow = BigInt('0x' + raw.data.slice(2, 66))
console.log(`  sqrtPriceX96  ${sqrtNow}`)
console.log(`  цена задана?  ${sqrtNow === 0n ? 'НЕТ (нужен initializePrice)' : 'ДА'}`)
console.log('')
console.log('  Порядок обязателен: mint() требует sqrtPriceX96 != 0.')
console.log('')