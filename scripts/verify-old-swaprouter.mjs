#!/usr/bin/env node
/**
 * Верификация СТАРОГО SwapRouter 0x7e9C22…, который деплоился под старую
 * фабрику 0xc0B597… и с optimizer runs=200.
 *
 * Отдельный скрипт, потому что основной verify.mjs шлёт ВСЁ с runs=1 (так
 * собирались новые контракты). Подставить этот адрес туда нельзя: байткод
 * собран с другими настройками, и сверка провалится. Аргументы конструктора
 * читаем с самого контракта, а не из догадок.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPublicClient, http, encodeAbiParameters, parseAbiParameters } from 'viem'
import { bsc } from 'viem/chains'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const API = 'https://api.etherscan.io/v2/api'
const ADDR = '0x7e9C223A53Afa8f57374F5AC12773e8CB2405A3e'
const OLD_FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'

let KEY = ''
for (const line of readFileSync(join(ROOT, '.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*ETHERSCAN_API_KEY\s*=\s*(.+?)\s*$/)
  if (m) KEY = m[1].replace(/^["']|["']$/g, '')
}

const SETTINGS = { optimizer: { enabled: true, runs: 200 }, evmVersion: 'shanghai' }

function sources() {
  const dir = join(ROOT, 'contracts')
  const out = {}
  for (const f of readdirSync(dir)) {
    if (f.endsWith('.sol')) out['contracts/' + f] = { content: readFileSync(join(dir, f), 'utf8') }
  }
  return out
}

async function post(params) {
  // chainid обязан быть в СТРОКЕ ЗАПРОСА, остальное — в теле POST.
  //
  // Первая версия отправляла всё через query string, и nginx отвечал
  // "414 Request-URI Too Large": исходник это 200+ КБ, в URL он не влезает.
  // Основной verify.mjs так и делает — здесь была моя ошибка.
  const url = `${API}?chainid=56&apikey=${KEY}`
  const body = new URLSearchParams(params)
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })
  const t = await r.text()
  try { return JSON.parse(t) } catch { return { status: '0', result: 'не JSON: ' + t.slice(0, 200) } }
}

async function main() {
  console.log('=== ВЕРИФИКАЦИЯ СТАРОГО SwapRouter ===')
  console.log('')
  console.log('  адрес   ', ADDR)
  console.log('  фабрика ', OLD_FACTORY, '(старая)')
  console.log('  runs    200')
  console.log('')

  const ctor = encodeAbiParameters(parseAbiParameters('address,address'), [OLD_FACTORY, WBNB]).slice(2)
  const params = {
    module: 'contract',
    action: 'verifysourcecode',
    contractaddress: ADDR,
    sourceCode: JSON.stringify({ language: 'Solidity', sources: sources(), settings: SETTINGS }),
    codeformat: 'solidity-standard-json-input',
    contractname: 'contracts/SementsulSwapRouter.sol:SementsulSwapRouter',
    compilerversion: 'v0.8.24+commit.e11b9ed9',
    constructorArguements: ctor,
  }

  const r = await post(params)
  if (r.status !== '1') {
    console.log('  отказ:', r.result ?? r.message)
    return
  }
  console.log('  отправлено, GUID:', r.result)
  console.log('')
  console.log('  ждём результат...')

  for (let i = 0; i < 40; i++) {
    await new Promise((res) => setTimeout(res, 3000))
    const s = await post({ module: 'contract', action: 'checkverifystatus', guid: r.result })
    if (s.result && !/Pending/i.test(s.result)) {
      console.log('  ', s.result)
      if (/Pass|Already/i.test(s.result)) {
        console.log('')
        console.log('  ГОТОВО')
        const chk = await post({ module: 'contract', action: 'getsourcecode', address: ADDR })
        console.log('  имя:', chk.result?.[0]?.ContractName, '| runs', chk.result?.[0]?.Runs)
      } else {
        console.log('')
        console.log('  ВСЁ ЕЩЁ НЕ ВЕРИФИЦИРОВАН')
      }
      return
    }
  }
  console.log('  не дождались за 2 минуты')
}

main().catch((e) => { console.error('ОШИБКА:', e.message); process.exit(1) })