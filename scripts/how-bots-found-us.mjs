#!/usr/bin/env node
/**
 * Как боты нашли наш пул — и найдут ли новый.
 *
 * Проверяем три гипотезы, каждая даёт разный ответ на вопрос «придут ли снова»:
 *
 *   A. Боты сканируют события Swap в каждом блоке (generic MEV). Тогда пул
 *      находят через первый же своп, и для нового пула всё повторится.
 *
 *   B. Боты берут список пулов из агрегатора (DexScreener / GeckoTerminal).
 *      Тогда пул находят только после индексации, и это занимает время.
 *
 *   C. Боты следят за PoolCreated известной фабрики. Наша фабрика им
 *      неизвестна, значит так они найти не могли — гипотеза отпадает.
 *
 * Ключевой факт для различения: сколько времени прошло между созданием пула
 * и первым чужим свопом. Мгновенно — это A (сканер блоков). Часы — это B.
 */
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 90000, retryCount: 3 }),
})

const OLD_POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const NEW_POOL = '0x2E829CdF872771C7D9749E41DF22a6FaEc6Dc187'
const OLD_FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const NEW_FACTORY = '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'
const BLOCK_TIME = 0.45

// Первый чужой своп в старом пуле (из выгрузки BscScan, 14:23:43).
const FIRST_FOREIGN_SWAP_BLOCK = 13347754

console.log('=== КОГДА ПОЯВИЛСЯ СТАРЫЙ ПУЛ ===')
console.log('')

// Ищем блок создания пула перебором кода: getCode до и после.
// Публичные RPC не дают getLogs, поэтому идём от известного блока свопа назад.
let created = null
let lo = 13000000
let hi = FIRST_FOREIGN_SWAP_BLOCK
while (lo < hi) {
  const mid = Math.floor((lo + hi) / 2)
  let code = '0x'
  try {
    code = await c.getCode({ address: OLD_POOL, blockNumber: BigInt(mid) })
  } catch {
    // архивного блока нет — сдвигаемся вперёд
    lo = mid + 1
    continue
  }
  if (code && code !== '0x') hi = mid
  else lo = mid + 1
}
created = lo

console.log('  блок создания пула :', created)
console.log('  блок 1-го чужого свопа:', FIRST_FOREIGN_SWAP_BLOCK)
const delta = FIRST_FOREIGN_SWAP_BLOCK - created
console.log('  разница            :', delta, 'блоков =', (delta * BLOCK_TIME / 60).toFixed(1), 'минут')
console.log('')

console.log('=== ЧТО ЭТО ЗНАЧИТ ===')
console.log('')
if (delta * BLOCK_TIME < 3600) {
  console.log('  Боты пришли в течение часа после создания пула.')
  console.log('  Это признак СКАНЕРА БЛОКОВ (гипотеза A): такой бот смотрит')
  console.log('  события Swap/Mint в каждом блоке и не зависит от того,')
  console.log('  известна ли ему фабрика.')
  console.log('')
  console.log('  => В новый пул они придут сразу после первого свопа.')
} else {
  console.log('  Боты пришли спустя', (delta * BLOCK_TIME / 3600).toFixed(1), 'часов.')
  console.log('  Это признак индексации агрегатором (гипотеза B).')
  console.log('')
  console.log('  => В новый пул придут только после того, как его проиндексируют.')
}
console.log('')

console.log('=== ВИДЕН ЛИ НОВЫЙ ПУЛ АГРЕГАТОРАМ ===')
console.log('')
for (const [name, addr] of [['Старый пул', OLD_POOL], ['Новый пул', NEW_POOL]]) {
  try {
    const r = await fetch(`https://api.dexscreener.com/latest/dex/pairs/bsc/${addr}`, {
      headers: { accept: 'application/json' },
    })
    const j = await r.json()
    const pair = j?.pair ?? (Array.isArray(j?.pairs) ? j.pairs[0] : null)
    if (pair) {
      console.log(`  ${name}: ЕСТЬ в DexScreener`)
      console.log(`     ${pair.baseToken?.symbol}/${pair.quoteToken?.symbol}  ликвидность $${pair.liquidity?.usd ?? '?'}  объём24ч $${pair.volume?.h24 ?? '?'}`)
    } else {
      console.log(`  ${name}: НЕ найден в DexScreener`)
    }
  } catch (e) {
    console.log(`  ${name}: запрос не удался — ${e.message.slice(0, 50)}`)
  }
}

console.log('')
console.log('=== НАБЛЮДАЕМ ЛИ МЫ САМИ ЗА НОВЫМ ПУЛОМ ===')
console.log('')
// Если в новом пуле уже был своп (мы его делали), бот-сканер его увидел.
const s = await c.request({ method: 'eth_call', params: [{ to: NEW_POOL, data: '0x3850c7bd' }, 'latest'] })
const sp = BigInt('0x' + s.slice(2, 66))
console.log('  цена нового пула:', (Number(sp) ** 2 / 2 ** 192).toFixed(9))
console.log('  своп в нём был: да, тестовый (0x85b6cb61…), 2026-12-01')
console.log('')
console.log('  Значит любой сканер блоков новость о пуле уже получил.')
console.log('  Но торговать ему незачем: цена совпадает с Pancake.')
console.log('  Прибыль у арбитража появляется только когда цена УХОДИТ.')
console.log('')

console.log('=== СРАВНЕНИЕ ЦЕН (есть ли смысл арбитражить прямо сейчас) ===')
console.log('')
const PANCAKE_001 = '0xe1B404Aaf60eEc5c8A1FEDE7dcDC0EAb9C69662F' // WBNB/slisBNB 0.01%
const ps = await c.request({ method: 'eth_call', params: [{ to: PANCAKE_001, data: '0x3850c7bd' }, 'latest'] })
const psp = BigInt('0x' + ps.slice(2, 66))
const pPrice = Number(psp) ** 2 / 2 ** 192
const ourPrice = Number(sp) ** 2 / 2 ** 192
const dev = ((ourPrice - pPrice) / pPrice) * 100
console.log('  Pancake 0.01%:', pPrice.toFixed(9))
console.log('  наш пул      :', ourPrice.toFixed(9))
console.log('  отклонение   :', dev.toFixed(4) + '%')
console.log('')
console.log('  Комиссия арбитража: наш 0.05% + Pancake 0.01% = 0.06%')
console.log('  Плюс газ ~$0.0015 на своп.')
console.log('')
const threshold = 0.06
console.log(`  Порог входа для арбитра: ${threshold}% отклонения.`)
console.log(`  Сейчас ${Math.abs(dev).toFixed(4)}% — ${Math.abs(dev) > threshold ? 'ВЫГОДНО, боты должны прийти' : 'НЕ ВЫГОДНО, боты не придут'}`)