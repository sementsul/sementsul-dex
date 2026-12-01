#!/usr/bin/env node
/**
 * Настоящее время создания старого пула.
 *
 * Бинарный поиск в прошлом скрипте был СЛОМАН: при ошибке архивного вызова
 * он делал `lo = mid + 1`, то есть вёл себя так, будто кода ещё нет. Все
 * вызовы падали, границы сошлись на верхней, и получилось «0 блоков».
 *
 * Здесь без поиска: тупо проверяем getCode на нескольких блоках и смотрим,
 * где появляется код. Архивные блоки есть только у blastapi, поэтому
 * используем его и явно сообщаем, если блок недоступен.
 */
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-mainnet.public.blastapi.io', { timeout: 120000, retryCount: 2 }),
})

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const SWAP_BLOCK = 13347754

const probes = [
  13000000, 13200000, 13300000, 13330000, 13340000, 13345000,
  13347000, 13347500, 13347700, 13347740, 13347750, 13347754,
]

console.log('=== ГДЕ ПОЯВЛЯЕТСЯ КОД СТАРОГО ПУЛА ===')
console.log('')

let firstWithCode = null
for (const b of probes) {
  let status
  try {
    const code = await c.getCode({ address: POOL, blockNumber: BigInt(b) })
    status = code && code !== '0x' ? `КОД ЕСТЬ (${(code.length - 2) / 2} байт)` : 'кода нет'
    if (code && code !== '0x' && firstWithCode === null) firstWithCode = b
  } catch (e) {
    status = 'блок недоступен: ' + (e.shortMessage ?? e.message).slice(0, 50)
  }
  console.log(`  блок ${b}: ${status}`)
}

console.log('')
console.log('=== ПЕРВЫЙ СВОП (из CSV) ===')
console.log('  блок', SWAP_BLOCK)
if (firstWithCode !== null) {
  console.log('')
  console.log(`  ближайший проверенный блок с кодом: ${firstWithCode}`)
  console.log(`  разница до первого свопа: ${SWAP_BLOCK - firstWithCode} блоков = ${((SWAP_BLOCK - firstWithCode) * 0.45 / 60).toFixed(1)} мин`)
}
console.log('')

// Уточняем: между двумя последними пробами
console.log('=== УТОЧНЕНИЕ ВБЛИЗИ ПЕРВОГО СВОПА ===')
console.log('')
for (let b = SWAP_BLOCK - 12; b <= SWAP_BLOCK; b++) {
  let s
  try {
    const code = await c.getCode({ address: POOL, blockNumber: BigInt(b) })
    s = code && code !== '0x' ? 'КОД ЕСТЬ' : 'пусто'
  } catch {
    s = 'недоступен'
  }
  console.log(`  ${b}  ${s}${b === SWAP_BLOCK ? '   <-- первый чужой своп' : ''}`)
}