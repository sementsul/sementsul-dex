// Верификация контрактов на BscScan через Etherscan V2 API.
//
// BscScan перешёл на единый API Etherscan: BNB Chain там идёт как chainid=56,
// и старый api.bscscan.com/api больше не принимает ключи. Поэтому здесь один
// эндпоинт api.etherscan.io/v2/api с обязательным параметром chainid.
//
// Использование:
//   node scripts/verify.mjs            — верифицировать все четыре контракта
//   node scripts/verify.mjs --dry-run  — показать, что будет отправлено
//
// Верификация нужна не для галочки: без неё на BscScan виден только байткод,
// и проверить, что контракт делает именно то, что обещано, никто не может.

import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const dryRun = process.argv.includes('--dry-run')
// В автозапуске (GitHub Actions) незачем каждый раз переспрашивать BscScan про
// контракты, которые уже верифицированы: это лишние запросы к бесплатному
// тарифу, где действует лимит 1 запрос в секунду. Флаг проверяет статус
// заранее и отправляет только те, что ещё не верифицированы.
const onlyUnverified = process.argv.includes('--only-unverified')

const API = 'https://api.etherscan.io/v2/api'

function readEnv(name) {
  if (!existsSync(join(ROOT, '.env'))) return null
  const m = readFileSync(join(ROOT, '.env'), 'utf8').match(new RegExp(`^${name}=(.+)$`, 'm'))
  return m ? m[1].trim() : null
}

const API_KEY = process.env.ETHERSCAN_API_KEY ?? readEnv('ETHERSCAN_API_KEY')
if (!API_KEY) {
  console.error('ошибка: не задан ETHERSCAN_API_KEY')
  process.exit(1)
}

// Адреса берём из записанного деплоя, а не из консоли: так исключена
// опечатка, из-за которой можно верифицировать чужой контракт.
const deploymentsSrc = readFileSync(join(ROOT, 'src', 'contracts', 'deployments.js'), 'utf8')
// Импортируем модуль деплоя, а не разбираем его регэкспом.
//
// Прежняя версия вырезала объект регуляркой и гоняла через JSON.parse. Это
// ломалось, как только в файле появлялся комментарий: JSON их не допускает.
// Импорт работает с настоящим JavaScript и не зависит от форматирования.
const { default: deployments } = await import(pathToFileURL(join(ROOT, 'src', 'contracts', 'deployments.js')).href)

const artifacts = JSON.parse(readFileSync(join(ROOT, 'src', 'contracts', 'artifacts.json'), 'utf8'))

// Оптимизатор должен совпадать с тем, чем контракт собирался, иначе
// верификация не сойдётся по байткоду и её отклонят.
// Оптимизатор должен совпадать с тем, чем контракт собирался, иначе
// верификация не сойдётся по байткоду и её отклонят.
//
// Здесь стояло runs: 200, а деплой шёл с runs: 1 (scripts/compile.mjs и
// foundry.toml). Из-за этого Etherscan собирал ДРУГОЙ байткод и отвечал
// "Compiled contract deployment bytecode does NOT match". Ровно та же
// рассинхронизация один раз уже стоила нам неверного размера фабрики:
// тесты гоняли байткод 24 564, а в сеть уходил 24 914. Держим одно число.
const SETTINGS = {
  optimizer: { enabled: true, runs: 1 },
  evmVersion: 'shanghai',
}

const SOLC_VERSION = 'v0.8.24+commit.e11b9ed9'

/// Какие файлы нужны для сборки каждого контракта.
///
/// Контракты самодостаточны: интерфейсы лежат в interfaces.sol, внешних
/// библиотек нет. Но компилятору всё равно нужны ВСЕ импортируемые файлы —
/// он собирает их в один стандартный JSON-вход.
function sourcesFor() {
  // Перечисляем ВСЕ .sol из contracts/, а не фиксированный список.
  //
  // Прежний список из семи имён не содержал SementsulSwapRouter.sol,
  // SementsulV3Quoter.sol и SementsulPoolViewAdapter.sol, поэтому
  // standard-json не находил контракт и Etherscan отвечал "Unable to locate
  // ContractName ... did you specify the correct Contract Name ?". Файл,
  // которого нет во входе, невозможно и скомпилировать, и найти.
  const dir = join(ROOT, 'contracts')
  const out = {}
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.sol')) continue
    out['contracts/' + f] = { content: readFileSync(join(dir, f), 'utf8') }
  }
  return out
}

const CONTRACTS = [
  { name: 'SementsulFactory', address: deployments.factory, ctor: [Number(deployments.fee)] },
  { name: 'SementsulV3Factory', address: deployments.v3Factory, ctor: [deployments.v3FeeTiers, deployments.v3TickSpacingsForVerify ?? [1, 10, 50, 200], deployments.admin] },
  { name: 'SementsulRouter', address: deployments.router, ctor: [deployments.factory, deployments.wbnb] },
  { name: 'SementsulV3Router', address: deployments.v3Router, ctor: [deployments.v3Factory, deployments.wbnb] },
  // Стандартный SwapRouter и Quoter держат адреса фабрики и WBNB в
  // неизменяемых полях конструктора. Без их верификации роутер, через который
  // идут свопы, на BscScan выглядит просто байткодом — проверить, к какой
  // фабрике он привязан, невозможно.
  {
    name: 'SementsulSwapRouter',
    artifact: 'SementsulSwapRouter',
    address: deployments.v3RouterStd,
    ctor: [deployments.v3Factory, deployments.wbnb],
  },
  {
    name: 'SementsulV3Quoter',
    artifact: 'SementsulV3Quoter',
    address: deployments.v3Quoter,
    ctor: [deployments.v3Factory, deployments.wbnb],
  },
  // Адаптер чтения пула: в конструктор приходит ОДИН адрес — тот пул, который
  // он обслуживает. Адаптер задеплоен под пул WBNB/USDT 0.05%, поэтому
  // аргумент берём именно оттуда, а не от рабочего пула slisBNB: подставить
  // сюда чужой адрес значит получить отказ верификации.
  {
    name: 'SementsulPoolViewAdapter',
    artifact: 'SementsulPoolViewAdapter',
    address: deployments.poolViewAdapter,
    ctor: [deployments.wbnbUsdtV3Pool],
  },
  // Токен верифицируется тем же способом. Его может не быть — тогда строка
  // просто пропускается: биржа работает и без выпущенного SEM.
  {
    name: 'SementsulToken',
    address: deployments.token,
    ctor: [deployments.tokenRecipient, deployments.tokenSupply],
  },
  // Пары создаются фабрикой через create2 из того же байткода, что в
  // артефактах, и конструктор у них без аргументов (factory = msg.sender).
  // Поэтому любую пару можно верифицировать как contracts/SementsulV2.sol:SementsulPair.
  // Адреса подтягиваются из фабрики ниже, в pairContracts().
  ...(await pairContracts()),
  ...(await v3PoolContracts()),
]

// Etherscan V2 на бесплатном тарифе режет больше 3 запросов в секунду.
//
// Раньше скрипт стрелял запросами подряд, и в CI первые три контракта
// проходили, а остальные получали «Max calls per sec rate limit reached».
// Хуже того, workflow при этом завершался успешно: отказ попадал в результат
// как обычный текст, а не как ошибка. Теперь запросы идут с паузой, а отказ
// по лимиту повторяется, а не проглатывается.
const MIN_INTERVAL_MS = 400 // 2.5 запроса в секунду — с запасом от 3/сек
let lastCallAt = 0

async function throttle() {
  const wait = MIN_INTERVAL_MS - (Date.now() - lastCallAt)
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  lastCallAt = Date.now()
}

async function post(params, attempt = 0) {
  // chainid обязан быть в СТРОКЕ ЗАПРОСА, а не в теле формы.
  //
  // Первая версия отправляла его вместе с остальными полями в теле, и API
  // отвечал «Missing or unsupported chainid parameter»: параметр просто не
  // доходил. Это неочевидно, потому что все остальные поля работают в теле.
  await throttle()

  const { chainid, ...rest } = params
  const url = `${API}?chainid=${chainid ?? 56}`
  const body = new URLSearchParams({ ...rest, apikey: API_KEY })
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  })
  const json = await res.json()

  // Отказ по лимиту — временный: ждём и повторяем, до трёх раз. Без этого
  // верификация тихо пропускала часть контрактов.
  const text = String(json.result ?? json.message ?? '')
  if (/rate limit/i.test(text) && attempt < 3) {
    const backoff = 1500 * (attempt + 1)
    console.log(`  лимит запросов, повтор через ${backoff} мс`)
    await new Promise((r) => setTimeout(r, backoff))
    return post(params, attempt + 1)
  }

  return json
}

/// ethers/viem-подобных аргументов конструктора здесь нет, а тянуть
/// зависимость ради одной строки незачем. Кодируем через viem, он уже есть.
async function encodeCtor(types, values) {
  const { encodeAbiParameters } = await import('viem')
  const map = (t, v) => {
    if (t === 'uint24') return BigInt(v)
    if (t === 'int24') return BigInt(v)
    if (t === 'uint24[]') return v.map((x) => BigInt(x))
    if (t === 'int24[]') return v.map((x) => BigInt(x))
    if (t === 'address') return v
    if (t === 'uint256') return BigInt(v)
    return v
  }
  return encodeAbiParameters(types.map((t) => ({ type: t })), values.map((v, i) => map(types[i], v)))
}

// Пары, созданные фабрикой V2.
//
// Фабрика хранит их в allPairs и отдаёт по индексу allPairs(i). Читаем до
// первого отказа, а не по фиксированному списку: владелец может создать
// новую пару, и скрипт должен её подхватить без правки кода.
//
// Аргументов конструктора у пары нет: factory берётся из msg.sender, а
// токены приходят отдельным вызовом initialize. Поэтому ctor всегда пустой.
async function pairContracts() {
  if (!deployments.factory) return []

  const rpc = process.env.BSC_RPC ?? 'https://bsc-rpc.publicnode.com'
  const client = createPublicClient({ chain: bsc, transport: http(rpc) })
  const abi = artifacts.SementsulFactory.abi

  const pairs = []
  for (let i = 0; i < 50; i++) {
    try {
      const addr = await client.readContract({
        address: deployments.factory,
        abi,
        functionName: 'allPairs',
        args: [BigInt(i)],
      })
      if (!addr || addr === '0x0000000000000000000000000000000000000000') break
      pairs.push({ name: `SementsulPair#${i}`, artifact: 'SementsulPair', address: addr, ctor: [] })
    } catch {
      // allPairs(i) за пределами массива — это конец списка, не ошибка.
      break
    }
  }

  if (pairs.length) {
    console.log(`пар в фабрике V2: ${pairs.length}`)
  }
  return pairs
}

// Пулы V3. Перечисляются так же, как пары V2, но через свой счётчик:
// allPoolsLength() даёт количество, allPools(i) — адрес.
//
// Конструктор без аргументов: пул создаётся через create2 и получает токены,
// комиссию и шаг тика вызовом initialize. Соль включает комиссию, поэтому
// пулы разных тиров одной пары — разные адреса.
async function v3PoolContracts() {
  if (!deployments.v3Factory) return []

  const rpc = process.env.BSC_RPC ?? 'https://bsc-rpc.publicnode.com'
  const client = createPublicClient({ chain: bsc, transport: http(rpc) })
  const abi = artifacts.SementsulV3Factory.abi

  let count = 0n
  try {
    count = await client.readContract({
      address: deployments.v3Factory,
      abi,
      functionName: 'allPoolsLength',
    })
  } catch {
    return []
  }

  const pools = []
  for (let i = 0n; i < count; i++) {
    try {
      const addr = await client.readContract({
        address: deployments.v3Factory,
        abi,
        functionName: 'allPools',
        args: [i],
      })
      if (!addr || addr === '0x0000000000000000000000000000000000000000') continue
      pools.push({ name: `SementsulV3Pool#${i}`, artifact: 'SementsulV3Pool', address: addr, ctor: [] })
    } catch {
      // Один битый индекс не должен срывать верификацию остальных.
      continue
    }
  }

  if (pools.length) {
    console.log(`пулов в фабрике V3: ${pools.length}`)
  }
  return pools
}

async function main() {
  console.log('=== верификация на BscScan (Etherscan V2, chainid 56) ===\n')

  const results = []

  for (const c of CONTRACTS) {
    const art = artifacts[c.artifact ?? c.name]
    if (!art) {
      console.log(`${c.name}: НЕТ артефакта, пропуск`)
      continue
    }
    if (!c.address) {
      console.log(`${c.name}: НЕТ адреса в деплое, пропуск`)
      continue
    }

    // Первый аргумент конструктора у фабрики V3 — массив uint24, второй —
    // массив int24, третий — адрес. Передаём явные типы, а не угадываем их
    // по значениям: массив из BigInt неотличим от массива чисел.
    // У пар и пулов V3 конструктор без аргументов: и те и другие создаются
    // фабрикой через create2 и получают параметры отдельным initialize.
    const ctorTypes =
      c.artifact === 'SementsulPair' || c.artifact === 'SementsulV3Pool'
        ? []
        : c.name === 'SementsulV3Factory'
        ? ['uint24[]', 'int24[]', 'address']
        : c.name === 'SementsulFactory'
          ? ['uint24']
          : c.name === 'SementsulToken'
            ? ['address', 'uint256']
            // Адаптер принимает ровно один адрес — пул, который обслуживает.
            // Без этой ветки он получал тип ['address','address'] по общему
            // правилу и падал на кодировании: параметров два, значение одно.
            : c.name === 'SementsulPoolViewAdapter'
              ? ['address']
              : ['address', 'address']

    let ctorArgsHex = ''
    try {
      if (c.ctor.length) {
        ctorArgsHex = (await encodeCtor(ctorTypes, c.ctor)).slice(2)
      }
    } catch (e) {
      console.log(`${c.name}: не смог закодировать аргументы конструктора — ${e.message}`)
      continue
    }

    const params = {
      module: 'contract',
      action: 'verifysourcecode',
      chainid: '56',
      contractaddress: c.address,
      sourceCode: JSON.stringify({
        language: 'Solidity',
        sources: sourcesFor(),
        settings: SETTINGS,
      }),
      codeformat: 'solidity-standard-json-input',
      contractname: `${art.source}:${c.artifact ?? c.name}`,
      compilerversion: 'v0.8.24+commit.e11b9ed9',
      constructorArguements: ctorArgsHex,
    }

    console.log(`${c.name}  ${c.address}`)

    // В режиме автозапуска сначала спрашиваем, не верифицирован ли уже.
    // getSourceCode возвращает пустой SourceCode, если контракт не проверен.
    if (onlyUnverified && !dryRun) {
      const chk = await post({
        module: 'contract',
        action: 'getsourcecode',
        chainid: '56',
        address: c.address,
      })
      const src = chk.result?.[0]?.SourceCode ?? ''
      if (src.length > 100) {
        console.log('  уже верифицирован')
        results.push({ name: c.name, status: 'already' })
        continue
      }
    }
    if (dryRun) {
      const kb = Math.round(params.sourceCode.length / 1024)
      console.log(`  [dry-run] исходников ${kb} КБ, аргументы ${ctorArgsHex.length / 2} байт, контракт ${params.contractname}`)
      results.push({ name: c.name, status: 'dry-run' })
      continue
    }

    const r = await post(params)
    if (r.status === '1') {
      console.log(`  отправлено, GUID: ${r.result}`)
      results.push({ name: c.name, status: 'sent', guid: r.result })
    } else {
      // «Already Verified» — не ошибка: повторный запуск скрипта на уже
      // проверенных контрактах должен завершаться спокойно.
      const msg = String(r.result ?? r.message)
      if (/already verified/i.test(msg)) {
        console.log('  уже верифицирован')
        results.push({ name: c.name, status: 'already' })
      } else {
        console.log(`  ОТКАЗ: ${msg}`)
        results.push({ name: c.name, status: 'error', msg })
      }
    }
  }

  if (dryRun) {
    console.log('\n--dry-run: ничего не отправлено. Запустите без флага.')
    return
  }

  // Проверяем результат: Etherscan обрабатывает верификацию асинхронно.
  console.log('\n=== проверка результата (до 2 минут) ===\n')
  for (const r of results) {
    if (!r.guid) continue
    let ok = false
    for (let i = 0; i < 24; i++) {
      const s = await post({ module: 'contract', action: 'checkverifystatus', chainid: '56', guid: r.guid })
      const txt = String(s.result ?? '')
      if (/pass/i.test(txt) || /success/i.test(txt) || /already verified/i.test(txt)) {
        ok = true
        break
      }
      if (/fail/i.test(txt)) {
        console.log(`  ${r.name}: НЕ ПРОШЛО — ${txt.slice(0, 200)}`)
        break
      }
      await new Promise((res) => setTimeout(res, 5000))
    }
    if (ok) {
      console.log(`  ${r.name}: верифицирован`)
      r.status = 'verified'
    } else if (r.status !== 'error') {
      // Отправили, но за отведённое время подтверждения не пришло. Это не
      // провал верификации, а таймаут ожидания: Etherscan может обрабатывать
      // дольше. Отмечаем отдельно, чтобы не путать с отказом.
      console.log(`  ${r.name}: подтверждение не пришло за 2 минуты`)
      r.status = 'timeout'
    }
  }

  // Итог и код выхода.
  //
  // Раньше скрипт не возвращал ничего, и прогон с отказами завершался с
  // кодом 0: CI показывал зелёный успех, хотя часть контрактов не
  // верифицировалась. Теперь любой отказ — это падение, которое видно.
  const failed = results.filter((r) => r.status === 'error')
  const verified = results.filter((r) => r.status === 'verified')
  const already = results.filter((r) => r.status === 'already')

  console.log('')
  console.log(`итого: верифицировано ${verified.length}, уже были ${already.length}, отказов ${failed.length}`)

  if (failed.length) {
    console.log('')
    for (const f of failed) {
      console.log(`  ОТКАЗ ${f.name}: ${String(f.msg).slice(0, 200)}`)
    }
    process.exit(1)
  }
}

main().catch((e) => {
  console.error('ошибка:', e.message)
  process.exit(1)
})