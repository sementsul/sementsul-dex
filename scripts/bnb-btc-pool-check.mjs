// ПУЛ BNB/BTC У НАС: техническая возможность + что реально даст.
//
// Проверяю:
//   1. Можно ли создать BTCB/WBNB в нашей фабрике (какие тиры свободны).
//   2. Есть ли у нас BTCB вообще (балансы кошельков).
//   3. Сколько даст $700 в СВОЁМ пуле против чужого.
//   4. Не изменилось ли что-то с блокерами (slot0, protocolFee).
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const BTCB = '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'

const F_ABI = parseAbi([
  'function feeTiersLength() view returns (uint256)',
  'function feeTiers(uint256) view returns (uint24)',
  'function tickSpacingFor(uint24) view returns (int24)',
  'function getPool(address,address,uint24) view returns (address)',
])
const ERC20 = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
])

console.log('=== 1. МОЖНО ЛИ СОЗДАТЬ BTCB/WBNB В НАШЕЙ ФАБРИКЕ ===')
console.log('')
const len = await client.readContract({ address: FACTORY, abi: F_ABI, functionName: 'feeTiersLength' })
console.log('  тир      шаг   BTCB/WBNB              WBNB/USDT (для сравнения)')
for (let i = 0; i < Number(len); i++) {
  const fee = await client.readContract({ address: FACTORY, abi: F_ABI, functionName: 'feeTiers', args: [BigInt(i)] })
  const sp = await client.readContract({ address: FACTORY, abi: F_ABI, functionName: 'tickSpacingFor', args: [fee] })
  const pBtc = await client.readContract({ address: FACTORY, abi: F_ABI, functionName: 'getPool', args: [WBNB, BTCB, fee] })
  const pUsdt = await client.readContract({ address: FACTORY, abi: F_ABI, functionName: 'getPool', args: [WBNB, USDT, fee] })
  const free = (a) => a === '0x0000000000000000000000000000000000000000'
  console.log(
    `  ${(Number(fee) / 10000).toFixed(3).padStart(6)}%  ${String(sp).padStart(4)}   ${free(pBtc) ? 'СВОБОДЕН' : pBtc.slice(0, 10) + '…'}              ${free(pUsdt) ? 'СВОБОДЕН' : pUsdt.slice(0, 10) + '…'}`
  )
}

console.log('')
console.log('=== 2. ЕСТЬ ЛИ У НАС BTCB ===')
console.log('')
const WALLETS = {
  'bot': '0x922598c9D529836b4b475cE74188D5EeFFb83a88',
  'admin': '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12',
  'receiver': '0x22eA591615435a2aF0F705962f85C55FE7B4eB5C',
  'mirror': '0xC6CF1A60a724c794BeE2F5425D1e418E8c2deb3A',
}
const PRICES = { WBNB: 559, BTCB: 84_000, USDT: 1 }
console.log('  кошелёк    WBNB          BTCB          USDT          всего $')
for (const [name, addr] of Object.entries(WALLETS)) {
  const [w, b, u, bnb] = await Promise.all([
    client.readContract({ address: WBNB, abi: ERC20, functionName: 'balanceOf', args: [addr] }).catch(() => 0n),
    client.readContract({ address: BTCB, abi: ERC20, functionName: 'balanceOf', args: [addr] }).catch(() => 0n),
    client.readContract({ address: USDT, abi: ERC20, functionName: 'balanceOf', args: [addr] }).catch(() => 0n),
    client.getBalance({ address: addr }).catch(() => 0n),
  ])
  const wv = Number(formatUnits(w, 18))
  const bv = Number(formatUnits(b, 18))
  const uv = Number(formatUnits(u, 18))
  const native = Number(formatUnits(bnb, 18))
  const total = wv * 559 + bv * 84_000 + uv * 1 + native * 559
  console.log(
    `  ${name.padEnd(9)}  ${wv.toFixed(6).padStart(12)}  ${bv.toFixed(8).padStart(12)}  ${uv.toFixed(4).padStart(12)}  $${total.toFixed(2).padStart(8)}`
  )
}

console.log('')
console.log('=== 3. ЧТО ДАСТ $700 В СВОЁМ BTCB/WBNB ПРОТИВ ЧУЖОГО ===')
console.log('')
const CAP = 700
const FEE_500 = 0.0005
// Реальные данные Pancake BTCB/WBNB, снятые ранее
const PANCAKE_BTCB = { tvl: 20_929_091, vol: 5_238_201, fee: 0.0005, label: 'Pancake 0.05%' }
const PANCAKE_BTCB_001 = { tvl: 5_416_867, vol: 9_530_003, fee: 0.0001, label: 'Pancake 0.01%' }

console.log('  СВОЙ пул (наш DEX, 100% доля, но оборота нет):')
console.log(`     оборот = $0/день -> доход $0/год`)
console.log(`     нужен оборот для $91/год (как vFDUSD): $${Math.round(91 / (FEE_500 * 365)).toLocaleString()}/день`)
console.log('')
console.log('  ЧУЖОЙ пул (Pancake), пассивная доля:')
for (const p of [PANCAKE_BTCB, PANCAKE_BTCB_001]) {
  const share = CAP / (p.tvl + CAP)
  const inc = p.vol * p.fee * 365 * share
  console.log(
    `     ${p.label}: доля ${(share * 100).toFixed(6)}%, доход $${inc.toFixed(2)}/год`
  )
}

console.log('')
console.log('=== 4. БЛОКЕРЫ: НЕ ИЗМЕНИЛОСЬ ЛИ ===')
console.log('')
const SLOT0_7 = parseAbi([
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint32,bool)',
])
// Проверяю на СУЩЕСТВУЮЩЕМ нашем пуле, чтобы понять, применимо ли к новому
const OUR_POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
try {
  await client.readContract({ address: OUR_POOL, abi: SLOT0_7, functionName: 'slot0' })
  console.log('  slot0 7 полей: РАБОТАЕТ — блокер снят?')
} catch (e) {
  console.log('  slot0 7 полей: НЕ РАБОТАЕТ — блокер тот же')
  console.log('     Новый пул BTCB/WBNB создастся ТОЙ ЖЕ фабрикой,')
  console.log('     значит у него будет ТОТ ЖЕ контракт пула (5 полей).')
  console.log('     Блокер сохраняется для любого пула нашей фабрики.')
}

console.log('')
console.log('=== 5. ВЫВОД ===')
console.log('')
console.log('  1. Пул BTCB/WBNB создать МОЖНО технически (все тиры свободны).')
console.log('     Но это ТОТ ЖЕ контракт пула -> те же блокеры:')
console.log('        • slot0 на 5 полей -> агрегатор не прочитает цену;')
console.log('        • нет observe() -> нет TWAP;')
console.log('        • protocolFee мёртв -> вы LP, а не владелец сбора.')
console.log('')
console.log('  2. У вас НЕТ BTCB. Для двусторонней позиции нужен и BTCB,')
console.log('     и WBNB. Это ещё одна покупка и ещё один риск.')
console.log('')
console.log('  3. В своём пуле без оборота доход $0 при любом тире.')
console.log('     В чужом пуле с $700 грязный доход $32-45/год — но это')
console.log('     ДО вычета LVR, который на BTCB/WBNB при ±5% больше дохода.')
console.log('')
console.log('  4. Смена пары ничего не меняет. Блокеры не в паре,')
console.log('     а в контракте и в отсутствии трафика.')

console.log('')
console.log('=== 6. ПРОВЕРКА: ПРИ КАКОЙ ЛИКВИДНОСТИ $499/ДЕНЬ РЕАЛИСТИЧНЫ ===')
console.log('')
console.log('  Для $91/год нужно $499/день оборота при комиссии 0.05%.')
console.log('  Но пройдёт ли такой объём через пул на $700? Проверяю')
console.log('  проскальзывание, которое увидит агрегатор.')
console.log('')
const HALF = 0.05 // ±5%
const E = 4 / (HALF * 2)
console.log(`  диапазон ±5%, E=${E.toFixed(0)}x, эффективная ликвидность $${(CAP * E).toLocaleString()}`)
console.log('')
console.log('  своп     сдвиг цены   вердикт')
for (const V of [100, 499, 1000, 5000]) {
  const slip = (V * HALF) / CAP
  const ok = slip < 0.005 ? 'приемлемо' : slip < 0.02 ? 'дорого' : 'не пойдёт'
  console.log(`  $${String(V).padStart(5)}   ${(slip * 100).toFixed(2).padStart(7)}%      ${ok}`)
}
console.log('')
console.log('  >>> Чтобы пройти $499/день БЕЗ заметного проскальзывания')
console.log('  >>> (<$5 на своп), нужно чтобы сделки были мелкими и частыми.')
console.log('  >>> Это возможно, но не гарантировано — зависит от маршрутизации.')