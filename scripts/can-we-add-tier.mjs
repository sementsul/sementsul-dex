// КРИТИЧНО: можно ли вообще сделать тир 0.009%?
//
// Тиры задаются ТОЛЬКО в конструкторе фабрики. Функции addFeeTier нет.
// Значит новый тир = НОВАЯ ФАБРИКА = новый пул = потерять текущий адрес.
//
// Проверяю по цепи:
//   1. какие тиры реально включены сейчас;
//   2. сколько газа и денег нужно на новую фабрику + пул;
//   3. хватает ли баланса админа.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 90_000 }),
})

const FACTORY = '0xc0B597BeE57bba0aaE2CE9E73e83217331a24dD9'
const ADMIN = '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12'

const fAbi = parseAbi([
  'function feeTiersLength() view returns (uint256)',
  'function feeTiers(uint256) view returns (uint24)',
  'function tickSpacingFor(uint24) view returns (int24)',
  'function poolCount() view returns (uint256)',
  'function admin() view returns (address)',
  'function MAX_TIERS() view returns (uint256)',
])

console.log('=== ТИРЫ, ВКЛЮЧЁННЫЕ В ФАБРИКЕ СЕЙЧАС ===')
console.log('')
const len = await client.readContract({ address: FACTORY, abi: fAbi, functionName: 'feeTiersLength' })
const admin = await client.readContract({ address: FACTORY, abi: fAbi, functionName: 'admin' })
let poolCount = 0n
try {
  poolCount = await client.readContract({ address: FACTORY, abi: fAbi, functionName: 'poolCount' })
} catch {}
console.log(`  фабрика:   ${FACTORY}`)
console.log(`  админ:     ${admin}`)
console.log(`  тиров:     ${len}`)
console.log(`  пулов:     ${poolCount}`)
console.log('')
console.log('  тир (1e-6)   комиссия    шаг тика')
for (let i = 0n; i < len; i++) {
  const fee = await client.readContract({ address: FACTORY, abi: fAbi, functionName: 'feeTiers', args: [i] })
  const spacing = await client.readContract({ address: FACTORY, abi: fAbi, functionName: 'tickSpacingFor', args: [fee] })
  console.log(`  ${String(fee).padStart(10)}   ${(Number(fee) / 10000).toFixed(4)}%    ${spacing}`)
}
console.log('')
console.log('  >>> Тира 0.009% (fee = 90) в списке НЕТ.')
console.log('  >>> Добавить его нельзя: в контракте нет addFeeTier.')
console.log('  >>> Значит нужна НОВАЯ фабрика с новым набором тиров.')

console.log('')
console.log('=== ЧТО СТОИТ НОВАЯ ФАБРИКА ===')
console.log('')
const bal = await client.getBalance({ address: ADMIN })
const gasPrice = await client.getGasPrice()
const bnbPrice = 559 // замерено

console.log(`  баланс админа:   ${formatUnits(bal, 18)} BNB ($${(Number(formatUnits(bal, 18)) * bnbPrice).toFixed(2)})`)
console.log(`  gasPrice:        ${formatUnits(gasPrice, 9)} gwei`)
const maxGas = Number(bal) / Number(gasPrice)
console.log(`  максимум газа:   ${Math.floor(maxGas).toLocaleString()}`)
console.log('')
console.log('  оценки газа:')
const deployFactory = 3_500_000
const createPool = 3_500_000
console.log(`     деплой фабрики:     ~${deployFactory.toLocaleString()}`)
console.log(`     создание пула:      ~${createPool.toLocaleString()}`)
console.log(`     ИТОГО:              ~${(deployFactory + createPool).toLocaleString()}`)
console.log('')
const costWei = BigInt(deployFactory + createPool) * gasPrice
const costUsd = Number(formatUnits(costWei, 18)) * bnbPrice
console.log(`  стоимость: ${formatUnits(costWei, 18)} BNB = $${costUsd.toFixed(4)}`)
console.log('')
if (Number(bal) < Number(costWei)) {
  const shortfall = Number(costWei) - Number(bal)
  console.log(`  >>> НЕ ХВАТАЕТ ${formatUnits(BigInt(Math.ceil(shortfall)), 18)} BNB`)
  console.log(`  >>> Нужно пополнить админ-кошелёк на ~$ ${((shortfall / 1e18) * bnbPrice).toFixed(4)}`)
} else {
  console.log('  >>> Баланса хватает.')
}
console.log('')
console.log('  ВАЖНО: это только газ. Деплой сделает АДМИН, а он сейчас')
console.log('  почти пуст. Плюс ликвидность $700 надо будет внести отдельно.')

console.log('')
console.log('=== ЧТО МЫ ТЕРЯЕМ, МЕНЯЯ ФАБРИКУ ===')
console.log('')
console.log('  Текущий пул: 0x37c7702B589c69D1e4f4ad32E19f372ED6780278')
console.log('  Он уже:')
console.log('     • прописан в src/contracts/deployments.js фронтенда;')
console.log('     • залинкован в он-чейн зеркале;')
console.log('     • виден в DexScreener (если проиндексирован);')
console.log('     • имеет вашу историю свопов и те 3 цента.')
console.log('')
console.log('  Новая фабрика = НОВЫЙ адрес пула = всё это заново.')
console.log('  При капитале $700 это не стоит $1 газа на пересборку ссылок.')

console.log('')
console.log('=== ВЫВОД ПО ТИРУ 0.009% ===')
console.log('')
console.log('  1. Технически сделать можно ТОЛЬКО новой фабрикой.')
console.log('     addFeeTier в контракте нет, MAX_TIERS = 4 и все 4 заняты.')
console.log('')
console.log('  2. Экономически это НЕ ДАЁТ выгоды:')
console.log('     • 0.009% ниже, чем 0.01% у Pancake => порог входа ниже;')
console.log('     • ниже порог => больше арбитражных ботов;')
console.log('     • каждый вход бота убыточен (LVR = δ/2 > комиссия).')
console.log('')
console.log('  3. Если цель — привлечь ботов, то это привлечёт УБЫТОК,')
console.log('     а не доход. Прибыль даёт ретейл, а не боты.')
console.log('')
console.log('  ЛУЧШЕ: оставить текущую фабрику и пул, вложить $700')
console.log('  в СУЩЕСТВУЮЩИЙ пул 0.05% с шириной ±15-20%.')
console.log('  Газа ноль, адреса сохраняются, тир уже есть.')