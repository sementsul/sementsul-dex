// Может ли Venus отказать в выводе — и это решает вопрос про лендинг.
//
// ПОЧЕМУ ЭТО ВАЖНО. DEX-пул обязан отдать токены В ТОЙ ЖЕ ТРАНЗАКЦИИ, когда
// трейдер пришёл. Если ликвидность лежит в лендинге, а лендинг не может её
// вернуть (не хватает свободных средств), то своп откатывается — пул
// замирает целиком. Это не риск потери денег, это риск полной остановки.
//
// У Venus есть getCash() (свободные средства) и totalBorrows() (выданные
// займы). Если cash мал относительно всего, вывод может быть ограничен
// доступной ликвидностью, даже если «в целом» протокол платёжеспособен.
//
// Проверяем реальные числа.
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const vTokenAbi = parseAbi([
  'function symbol() view returns (string)',
  'function getCash() view returns (uint256)',
  'function totalBorrows() view returns (uint256)',
  'function totalReserves() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function exchangeRateStored() view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function supplyRatePerBlock() view returns (uint256)',
])

const VTOKENS = {
  'vUSDT': '0xfD5840Cd36d94D7229439859C0112a4185BC0255',
  'vUSDC': '0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8',
  'vBNB': '0xA07c5b74C9B40447a954e1466938b865b6BBea36',
}

console.log('=== VENUS: СВОБОДНАЯ ЛИКВИДНОСТЬ ===')
console.log('')
console.log('  Если cash мал — вывод может упереться в нехватку,')
console.log('  и пул не сможет вернуть деньги трейдеру в той же транзакции.')
console.log('')

for (const [name, addr] of Object.entries(VTOKENS)) {
  try {
    const [sym, cash, borrows, reserves, supply, dec] = await Promise.all([
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'symbol' }),
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'getCash' }),
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'totalBorrows' }),
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'totalReserves' }),
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'totalSupply' }),
      client.readContract({ address: addr, abi: vTokenAbi, functionName: 'decimals' }),
    ])

    // vToken имеет 8 decimals, а базовый токен — 18 (или 6 для USDC).
    // Для оценки доли достаточно отношения cash / (cash + borrows - reserves).
    const c = Number(cash) / 1e18
    const b = Number(borrows) / 1e18
    const r = Number(reserves) / 1e18
    const total = c + b - r
    const util = total > 0 ? (b - r) / total : 0
    const cashShare = total > 0 ? c / total : 0

    console.log(`  ${sym}:`)
    console.log(`     свободно (cash):  ${c.toLocaleString('en', { maximumFractionDigits: 0 })}`)
    console.log(`     выдано (borrows): ${b.toLocaleString('en', { maximumFractionDigits: 0 })}`)
    console.log(`     резервы:          ${r.toLocaleString('en', { maximumFractionDigits: 0 })}`)
    console.log(`     загрузка (utilization): ${(util * 100).toFixed(2)}%`)
    console.log(`     доля свободных: ${(cashShare * 100).toFixed(2)}%`)
    console.log(
      `     вывод $700 возможен? ${c > 700 ? 'да, свободных хватает с запасом' : 'ПОД ВОПРОСОМ: свободных меньше $700'}`
    )
  } catch (e) {
    console.log(`  ${name}: ошибка ${String(e.shortMessage || e.message).slice(0, 70)}`)
  }
  console.log('')
}

console.log('=== PYTH НА BSC: поиск контракта ===')
// Известные адреса-кандидаты. Проверяем наличие кода, а не доверяем списку.
const PYTH_CANDIDATES = [
  '0xff1a0f4744e8582DF1aE09D5611b887B6a12925C',
  '0xEbe27c91C5f4C4Aa32A7B0F8e3bd4cC6C4B0b2Bc',
  '0x4D7E825f80bDf85e913E0DD2A2D54927e9dE1594',
]
for (const addr of PYTH_CANDIDATES) {
  try {
    const code = await client.getCode({ address: addr })
    const has = code && code !== '0x'
    console.log(`  ${addr}: ${has ? `контракт есть (${(code.length - 2) / 2} байт)` : 'пусто'}`)
  } catch {
    console.log(`  ${addr}: ошибка чтения`)
  }
}

console.log('')
console.log('=== ГЛАВНЫЙ АРГУМЕНТ ПРОТИВ ЛЕНДИНГА ===')
console.log('  DEX-пул обязан отдать токены в ТОЙ ЖЕ транзакции.')
console.log('  Лендинг может отказать по трём причинам:')
console.log('    1. нет свободных средств (высокая загрузка);')
console.log('    2. протокол на паузе (у Venus есть механизм паузы);')
console.log('    3. газ на вывод дороже, чем заработано процентов.')
console.log('')
console.log('  Первые две — это не «потеря части денег», а «пул замер целиком»,')
console.log('  потому что своп откатится. Для AMM это неприемлемо: он обещает')
console.log('  мгновенное исполнение, а не «когда-нибудь».')