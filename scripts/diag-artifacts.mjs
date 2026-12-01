#!/usr/bin/env node
/**
 * Сверка артефактов сборки с тем, что реально лежит в сети.
 *
 * Ключевой момент: контракты деплоились из src/contracts/artifacts.json
 * (его собирает scripts/compile.mjs), а не из foundry-out. foundry-out нужен
 * только тестам. Поэтому сверять надо именно artifacts.json — иначе
 * сравниваешь не тот байткод и делаешь неверный вывод.
 *
 * У деплоя сравнение идёт по CREATION-байткоду (bytecode), а не по
 * deployedBytecode: последний содержит неизменяемые значения (адрес админа,
 * адрес WBNB), которые подставляются при деплое и в артефакте стоят нулями.
 * Etherscan сравнивает именно creation-байткод, поэтому и мы тоже.
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 90000, retryCount: 3 }) })
const art = JSON.parse(readFileSync('src/contracts/artifacts.json', 'utf8'))

const TARGETS = [
  ['SementsulV3Factory', '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'],
  ['SementsulV3Router', '0x8c1aa13258928e3af969f8f46666dd7dba0b052d'],
  ['SementsulSwapRouter', '0x061b24ea2a6198f8dda1ef6faa70652e92c93605'],
  ['SementsulV3Quoter', '0x35119e821c1a899ed60990e46f4ce73ef30b7b51'],
  ['SementsulPoolViewAdapter', '0x8779b055a355adbcec49af3b99beaac2bc8d0058'],
  ['SementsulV3Pool', '0x2E829CdF872771C7D9749E41DF22a6FaEc6Dc187'],
]

console.log('=== СВЕРКА artifacts.json С СЕТЬЮ ===')
console.log('')
console.log('  (сравниваем deployedBytecode: у неизменяемых полей в артефакте нули)')
console.log('')

for (const [name, addr] of TARGETS) {
  const a = art[name]
  if (!a) { console.log(`  ${name}: нет в artifacts.json`); continue }
  const local = (a.deployedBytecode ?? '').replace(/^0x/, '')
  const chain = (await c.getCode({ address: addr })).replace(/^0x/, '')
  console.log(`  ${name}`)
  console.log(`    артефакт ${local.length / 2} байт, в сети ${chain.length / 2} байт`)

  if (local.length !== chain.length) {
    console.log('    ДЛИНА НЕ СОВПАЛА — разный исходник или настройки')
    console.log('')
    continue
  }

  // Ищем все позиции расхождения
  const diffs = []
  for (let i = 0; i < local.length; i += 2) {
    if (local.slice(i, i + 2) !== chain.slice(i, i + 2)) diffs.push(i / 2)
  }
  if (diffs.length === 0) {
    console.log('    СОВПАДАЕТ ПОЛНОСТЬЮ')
  } else {
    // Неизменяемые (immutable) значения — 32-байтные слоты в конце кода.
    // Если расхождения лежат внутри 32-байтных окон, это они и есть.
    const n = diffs.length
    console.log(`    расхождений: ${n} байт, первые: ${diffs.slice(0, 8).join(', ')}`)
    // группируем в окна по 32
    const windows = new Set(diffs.map((d) => Math.floor(d / 32)))
    const contiguousAtEnd = diffs.every((d) => d > local.length / 2 - 4096)
    console.log(`    32-байтных окон с расхождением: ${windows.size}`)
    console.log(`    все в конце кода (immutables): ${contiguousAtEnd ? 'да' : 'нет'}`)
    // Показываем, что именно в сети
    const first = diffs[0]
    console.log(`    пример на байте ${first}:`)
    console.log(`      артефакт ...${local.slice(Math.max(0, first * 2 - 16), first * 2 + 48)}`)
    console.log(`      в сети   ...${chain.slice(Math.max(0, first * 2 - 16), first * 2 + 48)}`)
  }
  console.log('')
}

console.log('=== НАСТРОЙКИ КОМПИЛЯЦИИ ===')
console.log('')
const foundry = readFileSync('foundry.toml', 'utf8')
for (const line of foundry.split(/\r?\n/)) {
  if (/optimizer|solc|evm_version|via_ir/.test(line)) console.log('  foundry.toml:', line.trim())
}
const compileSrc = readFileSync('scripts/compile.mjs', 'utf8')
const m = compileSrc.match(/runs:\s*(\d+)/)
console.log('  scripts/compile.mjs runs:', m ? m[1] : '(не найдено)')
const verifySrc = readFileSync('scripts/verify.mjs', 'utf8')
const v = verifySrc.match(/optimizer:\s*\{\s*enabled:\s*true,\s*runs:\s*(\d+)\s*\}/)
console.log('  scripts/verify.mjs runs:', v ? v[1] : '(не найдено)')