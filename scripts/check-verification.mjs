#!/usr/bin/env node
/**
 * Проверка статуса верификации контрактов на BscScan.
 *
 * BscScan отдаёт исходник только для верифицированных контрактов:
 *   getsourcecode -> result[0].SourceCode непустой
 *   result[0].ABI == "Contract source code not verified" для неверифицированных
 * Поэтому одного запроса достаточно, чтобы понять статус.
 */
import { readFileSync } from 'node:fs'

const API = 'https://api.etherscan.io/v2/api'
// chainid=56 обязателен: api.bscscan.com (V1) отключён и отдаёт HTML вместо JSON,
// поэтому все запросы идут через единый V2-эндпоинт Etherscan.
const CHAIN = 56
let KEY = ''
for (const line of readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*ETHERSCAN_API_KEY\s*=\s*(.+?)\s*$/)
  if (m) KEY = m[1].replace(/^["']|["']$/g, '')
}
if (!KEY) throw new Error('ETHERSCAN_API_KEY not found')

const TARGETS = [
  ['SementsulV3Factory (NEW)', '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'],
  ['SementsulV3Router (NEW)', '0x8c1aa13258928e3af969f8f46666dd7dba0b052d'],
  ['SementsulSwapRouter (NEW)', '0x061b24ea2a6198f8dda1ef6faa70652e92c93605'],
  ['SementsulV3Quoter', '0x35119e821c1a899ed60990e46f4ce73ef30b7b51'],
  ['SementsulPoolViewAdapter', '0x8779b055a355adbcec49af3b99beaac2bc8d0058'],
  ['V3Pool WBNB/slisBNB 0.05% (NEW, рабочий)', '0x2E829CdF872771C7D9749E41DF22a6FaEc6Dc187'],
  ['V3Pool WBNB/USDT 0.05% (пустой)', '0x099511Abd308B9bfCbdbcDE21e13e0AD00d2D504'],
  ['V3Pool WBNB/slisBNB 0.25% (пустой)', '0xcd1500ba60083856629569C15c212c4388f61417'],
  ['SementsulFactory (V2)', '0x6f950C2212754f54Cf4e99EBA6c3F699725B89b6'],
  ['SementsulRouter (V2)', '0x2069336bD5E70c4F359Ff4142a8B072D074cbbe6'],
]

async function getSource(address) {
  const url = `${API}?chainid=${CHAIN}&module=contract&action=getsourcecode&address=${address}&apikey=${KEY}`
  const r = await fetch(url)
  const text = await r.text()
  let j
  try {
    j = JSON.parse(text)
  } catch {
    return { ok: false, err: 'ответ не JSON: ' + text.slice(0, 120).replace(/\n/g, ' ') }
  }
  if (j.status !== '1' || !Array.isArray(j.result)) {
    return { ok: false, err: j.result ?? j.message ?? 'unknown' }
  }
  const d = j.result[0]
  const verified = d.SourceCode !== '' && d.ABI !== 'Contract source code not verified'
  return {
    ok: true,
    verified,
    contractName: d.ContractName || '',
    compiler: d.CompilerVersion || '',
    optimization: d.OptimizationUsed === '1',
    runs: d.Runs || '',
    evmVersion: d.EVMVersion || '',
    proxy: d.Proxy === '1',
    sourceLen: (d.SourceCode || '').length,
    abiLen: (d.ABI || '').length,
  }
}

let verifiedCount = 0
console.log('=== СТАТУС ВЕРИФИКАЦИИ НА BscScan ===')
console.log('')
for (const [name, addr] of TARGETS) {
  await new Promise((r) => setTimeout(r, 260)) // лимит 5 req/s
  const info = await getSource(addr)
  if (!info.ok) {
    console.log(`  ${name}`)
    console.log(`    ${addr}`)
    console.log(`    ОШИБКА ЗАПРОСА: ${info.err}`)
    console.log('')
    continue
  }
  if (info.verified) {
    verifiedCount++
    console.log(`  ✅ ${name}`)
    console.log(`     ${addr}`)
    console.log(`     ${info.contractName} | solc ${info.compiler} | opt ${info.optimization ? 'on' : 'off'} runs=${info.runs} | ${info.evmVersion}`)
  } else {
    console.log(`  ❌ ${name}`)
    console.log(`     ${addr}`)
    console.log(`     НЕ ВЕРИФИЦИРОВАН`)
  }
  console.log('')
}
console.log(`=== ИТОГО: ${verifiedCount} из ${TARGETS.length} верифицированы ===`)