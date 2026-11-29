// ГДЕ СЕЙЧАС КАПИТАЛ И СКОЛЬКО ЕГО.
//
// Пользователь снял ликвидность из пула. Пул теперь пуст (liquidity = 0).
// Чтобы считать доходность Venus, нужно знать реальную сумму.
// Проверяю все известные адреса.
import { createPublicClient, http, parseAbi, formatUnits } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-rpc.publicnode.com', { timeout: 60_000 }),
})

const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const BNB_USD = 550.39

const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)'])

const ADDRESSES = {
  'receiver (владелец позиции)': '0x22eA591615435a2aF0F705962f85C55FE7B4eB5C',
  'admin (деплоер)': '0x1c1E586d5ca9D96A169D47bA98dAB85D11b4DA12',
  'bot wallet': '0x922598c9D529836b4b475cE74188D5EeFFb83a88',
  'mirror deploy': '0xC6CF1A60a724c794BeE2F5425D1e418E8c2deb3A',
  'старый пул V3': '0x37c7702B589c69D1e4f4ad32E19f372ED6780278',
}

console.log('=== БАЛАНСЫ ПО АДРЕСАМ ===')
console.log('')
let totalUsd = 0
const rows = []
for (const [label, addr] of Object.entries(ADDRESSES)) {
  const [w, u, bnb] = await Promise.all([
    client.readContract({ address: WBNB, abi: erc20, functionName: 'balanceOf', args: [addr] }),
    client.readContract({ address: USDT, abi: erc20, functionName: 'balanceOf', args: [addr] }),
    client.getBalance({ address: addr }),
  ])
  const wf = Number(formatUnits(w, 18))
  const uf = Number(formatUnits(u, 18))
  const bf = Number(formatUnits(bnb, 18))
  const usd = wf * BNB_USD + uf + bf * BNB_USD
  totalUsd += usd
  rows.push({ label, addr, wf, uf, bf, usd })
  console.log(`  ${label}`)
  console.log(`     ${addr}`)
  console.log(`     WBNB: ${wf.toFixed(8)}  = $${(wf * BNB_USD).toFixed(2)}`)
  console.log(`     USDT: ${uf.toFixed(8)}  = $${uf.toFixed(2)}`)
  console.log(`     BNB:  ${bf.toFixed(9)}  = $${(bf * BNB_USD).toFixed(4)}`)
  console.log(`     итого: $${usd.toFixed(2)}`)
  console.log('')
}

console.log(`=== ВСЕГО НАЙДЕНО: $${totalUsd.toFixed(2)} ===`)
console.log('')
console.log('  Если капитал не здесь, значит он на кошельке, которого нет в списке.')
console.log('  Для расчёта доходности это неважно — важна формула, а не сумма.')
console.log('')

// ============================================================
// ЭКОНОМИКА: сколько нужно капитала, чтобы Venus окупался
// ============================================================
const GWEI = 0.05
const gasUsd = (units) => units * GWEI * 1e-9 * BNB_USD

// Замерено на форке:
const GAS_FULL_CYCLE_WBNB = 436_882
const GAS_WITHDRAW_ONLY = 167_627 // vWBNB.redeem
const GAS_DEPOSIT_ONLY = 254_993 // vWBNB.mint

const APY_WBNB = 0.000549 // 0.0549%
const APY_USDT = 0.039994 // 3.9994%

console.log('=== ЭКОНОМИКА: ТОЧКА БЕЗУБЫТОЧНОСТИ ===')
console.log('')
console.log(`  газ цикла (внести + вынуть), замерено: ${GAS_FULL_CYCLE_WBNB.toLocaleString()}`)
console.log(`  стоимость цикла: $${gasUsd(GAS_FULL_CYCLE_WBNB).toFixed(5)}`)
console.log('')
console.log('  Сколько КАПИТАЛА нужно, чтобы один цикл окупался за месяц:')
console.log('')

for (const [name, apy] of [
  ['WBNB (0.0549%)', APY_WBNB],
  ['USDT (3.9994%)', APY_USDT],
]) {
  console.log(`  ${name}:`)
  for (const cyclesPerMonth of [1, 5, 10, 30, 100]) {
    // капитал × apy/12 = cycles × gasUsd
    const needed = (cyclesPerMonth * gasUsd(GAS_FULL_CYCLE_WBNB) * 12) / apy
    console.log(`     ${String(cyclesPerMonth).padStart(3)} циклов/мес → нужно $${needed.toFixed(0).padStart(9)} капитала`)
  }
  console.log('')
}

console.log('=== ДОХОД НА РАЗНЫХ КАПИТАЛАХ (WBNB, 0.0549%) ===')
console.log('')
console.log('  капитал    доход/мес    циклов окупается')
for (const cap of [100, 500, 1000, 5000, 10_000, 50_000, 100_000]) {
  const monthly = (cap * APY_WBNB) / 12
  const cycles = monthly / gasUsd(GAS_FULL_CYCLE_WBNB)
  console.log(`  $${String(cap).padStart(7)}   $${monthly.toFixed(5).padStart(9)}   ${cycles.toFixed(1).padStart(6)}`)
}
console.log('')
console.log('=== ДОХОД НА РАЗНЫХ КАПИТАЛАХ (USDT, 3.9994%) ===')
console.log('')
console.log('  капитал    доход/мес    циклов окупается')
for (const cap of [100, 500, 1000, 5000, 10_000, 50_000, 100_000]) {
  const monthly = (cap * APY_USDT) / 12
  const cycles = monthly / gasUsd(GAS_FULL_CYCLE_WBNB)
  console.log(`  $${String(cap).padStart(7)}   $${monthly.toFixed(4).padStart(9)}   ${cycles.toFixed(1).padStart(6)}`)
}