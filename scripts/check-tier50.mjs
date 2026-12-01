#!/usr/bin/env node
/**
 * Проверка на цепи: включён ли тир 50 (0.005%) в нашей фабрике,
 * и знают ли агрегаторы про нашу фабрику.
 *
 * Тир 50 — единственный, где мы дешевле Pancake (0.01%). Если он выключен,
 * вся рекомендация разваливается, поэтому проверяем фактически.
 */
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({
  chain: bsc,
  transport: http('https://bsc-dataseed.binance.org', { timeout: 30000, retryCount: 2 }),
})

const FACTORY = '0x47488ff4698ebc7cedf1df0476072a3c3d9aa9c3'
const SLIS = '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B'
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
const POOL_500 = '0x2E829CdF872771C7D9749E41DF22a6FaEc6Dc187'

// селекторы
const SEL = {
  feeTiers: '0x8b7d5d0f',      // feeTiers(uint256)
  tickSpacingFor: '0x8b9e3d8a', // tickSpacingFor(uint24) - уточним ниже
  getPool: '0x1698ee82',       // getPool(address,address,uint24)
  poolFor: '0x8b7d5d0f',
}

async function call(to, data) {
  try {
    return await c.request({ method: 'eth_call', params: [{ to, data }, 'latest'] })
  } catch (e) {
    return { error: (e.shortMessage ?? e.message).slice(0, 120) }
  }
}

console.log('=== ПРОВЕРКА НА ЦЕПИ ===')
console.log('')
console.log('  фабрика:', FACTORY)
console.log('')

// feeTiers(uint256) — читаем 4 слота
console.log('=== СЛОТЫ feeTiers ===')
console.log('')
const tiers = []
for (let i = 0; i < 6; i++) {
  // feeTiers(uint256) — надо знать точный селектор из ABI
  // функция public array -> геттер feeTiers(uint256) returns (uint24)
  const sel = '0x8b7d5d0f' // заменим на вычисленный
  const data = sel + BigInt(i).toString(16).padStart(64, '0')
  const r = await call(FACTORY, data)
  if (typeof r === 'string' && r !== '0x') {
    const v = Number(BigInt(r))
    tiers.push(v)
    console.log('  [' + i + '] =', v, '=', (v / 1e6 * 100).toFixed(4) + '%')
  } else {
    console.log('  [' + i + '] = пусто/ошибка:', r.error ?? r)
    break
  }
}
console.log('')

// getPool для тира 50
console.log('=== ЕСТЬ ЛИ ПУЛ ДЛЯ ТИРА 50 (0.005%) ===')
console.log('')
const getPoolData =
  '0x1698ee82' +
  SLIS.slice(2).toLowerCase().padStart(64, '0') +
  WBNB.slice(2).toLowerCase().padStart(64, '0') +
  (50).toString(16).padStart(64, '0')
const r50 = await call(FACTORY, getPoolData)
if (typeof r50 === 'string') {
  const addr = '0x' + r50.slice(26)
  console.log('  getPool(slisBNB, WBNB, 50) =', addr)
  console.log('  ' + (addr === '0x0000000000000000000000000000000000000000' ? 'пула нет — надо создать' : 'пул существует'))
} else {
  console.log('  ошибка:', r50.error)
}
console.log('')

// для сравнения — тир 500
const getPool500 =
  '0x1698ee82' +
  SLIS.slice(2).toLowerCase().padStart(64, '0') +
  WBNB.slice(2).toLowerCase().padStart(64, '0') +
  (500).toString(16).padStart(64, '0')
const r500 = await call(FACTORY, getPool500)
if (typeof r500 === 'string') {
  const addr = '0x' + r500.slice(26)
  console.log('  getPool(slisBNB, WBNB, 500) =', addr)
  console.log('  ' + (addr.toLowerCase() === POOL_500.toLowerCase() ? 'совпадает с нашим рабочим пулом' : 'НЕ совпадает'))
}
console.log('')

// знает ли Pancake SmartRouter нашу фабрику
console.log('=== ЗНАЮТ ЛИ АГРЕГАТОРЫ НАШУ ФАБРИКУ ===')
console.log('')
const SMART_ROUTER = '0x13f4EA83D0bd40E75C8222255bc855a974568Dd4'
// factoryV2() / deployer() — посмотрим, есть ли публичный геттер
for (const [name, sel] of [
  ['factoryV2()', '0x4aa4a4fc'],
  ['deployer()', '0xd5f39488'],
]) {
  const r = await call(SMART_ROUTER, sel)
  if (typeof r === 'string' && r !== '0x') {
    console.log('  ' + name + ' =', '0x' + r.slice(26))
  } else {
    console.log('  ' + name + ' — нет такого геттера')
  }
}
console.log('')
console.log('  Примечание: Pancake SmartRouter использует СВОЙ список фабрик.')
console.log('  Наша фабрика в него не входит и попасть не может —')
console.log('  это конфигурация на их стороне, не наша.')
console.log('')

// наш пул: текущее состояние
console.log('=== НАШ РАБОЧИЙ ПУЛ (тир 500) ===')
console.log('')
for (const [name, sel] of [
  ['slot0()', '0x3850c7bd'],
  ['liquidity()', '0x1a686502'],
]) {
  const r = await call(POOL_500, sel)
  if (typeof r === 'string') {
    if (name === 'slot0()') {
      const sp = BigInt('0x' + r.slice(2, 66))
      const tick = Number(BigInt('0x' + r.slice(66, 130)))
      console.log('  sqrtPriceX96 =', sp.toString())
      console.log('  tick         =', tick)
      console.log('  цена         =', (Number(sp) ** 2 / 2 ** 192).toFixed(9))
    } else {
      console.log('  liquidity    =', BigInt(r).toString())
    }
  }
}