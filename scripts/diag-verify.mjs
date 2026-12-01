#!/usr/bin/env node
/**
 * Почему верификация не прошла.
 *
 * Две разные ошибки — значит и причины разные:
 *   "does NOT match" — собранный байткод не совпал с тем, что в сети;
 *   "Unable to locate ContractName" — такого пути/имени нет в standard-json.
 * Проверяем обе гипотезы по фактам, а не на глаз.
 */
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

// fileURLToPath, а не pathname: в пути есть кириллица («Геннадий»),
// и ручное срезание ведущего слэша ломало его в Windows.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'foundry-out')

const TARGETS = [
  ['SementsulV3Factory', 'foundry-out/SementsulV3.sol/SementsulV3Factory.json', '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'],
  ['SementsulV3Router', 'foundry-out/SementsulV3Router.sol/SementsulV3Router.json', '0x8c1aa13258928e3af969f8f46666dd7dba0b052d'],
  ['SementsulSwapRouter', 'foundry-out/SementsulSwapRouter.sol/SementsulSwapRouter.json', '0x061b24ea2a6198f8dda1ef6faa70652e92c93605'],
  ['SementsulV3Quoter', 'foundry-out/SementsulV3Quoter.sol/SementsulV3Quoter.json', '0x35119e821c1a899ed60990e46f4ce73ef30b7b51'],
  ['SementsulV3Pool', 'foundry-out/SementsulV3.sol/SementsulV3Pool.json', '0x2E829CdF872771C7D9749E41DF22a6FaEc6Dc187'],
]

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 90000, retryCount: 3 }) })

console.log('=== 1. ПУТИ ИСХОДНИКОВ В АРТЕФАКТАХ ===')
console.log('')
for (const [name, rel] of TARGETS) {
  const p = join(ROOT, rel)
  if (!existsSync(p)) { console.log(`  ${name}: артефакта нет — ${rel}`); continue }
  const a = JSON.parse(readFileSync(p, 'utf8'))
  const keys = Object.keys(a.metadata?.sources ?? {})
  const self = keys.filter((k) => k.toLowerCase().includes(name.toLowerCase()))
  console.log(`  ${name}`)
  console.log(`    sourceName: ${a.sourceName ?? '(нет)'}`)
  console.log(`    contractName: ${a.contractName ?? '(нет)'}`)
  console.log(`    в metadata.sources: ${keys.length} файлов`)
  console.log(`    свой файл: ${self.join(', ') || '(не найден!)'}`)
}

console.log('')
console.log('=== 2. СОВПАДАЕТ ЛИ БАЙТКОД С СЕТЬЮ ===')
console.log('')
for (const [name, rel, addr] of TARGETS) {
  const p = join(ROOT, rel)
  if (!existsSync(p)) continue
  const a = JSON.parse(readFileSync(p, 'utf8'))
  const local = (a.deployedBytecode?.object ?? a.bytecode?.object ?? '').replace(/^0x/, '')
  if (!local) { console.log(`  ${name}: байткода в артефакте нет`); continue }
  const chain = (await c.getCode({ address: addr })).replace(/^0x/, '')
  const same = local === chain
  console.log(`  ${name}`)
  console.log(`    локально   ${local.length / 2} байт`)
  console.log(`    в сети     ${chain.length / 2} байт`)
  console.log(`    совпадает  ${same ? 'ДА' : 'НЕТ'}`)
  if (!same) {
    // найдём первое расхождение
    let i = 0
    while (i < Math.min(local.length, chain.length) && local[i] === chain[i]) i++
    console.log(`    первое расхождение на байте ${Math.floor(i / 2)}`)
    console.log(`      локально: ...${local.slice(Math.max(0, i - 20), i + 40)}`)
    console.log(`      в сети  : ...${chain.slice(Math.max(0, i - 20), i + 40)}`)
  }
}

console.log('')
console.log('=== 3. НАСТРОЙКИ КОМПИЛЯЦИИ В АРТЕФАКТАХ ===')
console.log('')
for (const [name, rel] of TARGETS.slice(0, 2)) {
  const p = join(ROOT, rel)
  if (!existsSync(p)) continue
  const a = JSON.parse(readFileSync(p, 'utf8'))
  const s = a.metadata?.settings ?? {}
  console.log(`  ${name}`)
  console.log(`    optimizer: ${JSON.stringify(s.optimizer)}`)
  console.log(`    evmVersion: ${s.evmVersion}`)
  console.log(`    viaIR: ${s.viaIR}`)
  console.log(`    compilationTarget: ${JSON.stringify(a.metadata?.settings?.compilationTarget)}`)
}