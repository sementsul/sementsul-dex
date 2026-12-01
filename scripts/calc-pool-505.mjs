#!/usr/bin/env node
/**
 * Точный расчёт параметров для WBNB/slisBNB, тир 0.05% (fee 500, шаг тика 10).
 * Полоса 370..390, цена на тике 380 (ровно центр).
 *
 * ВАЖНО о единицах: token0 = slisBNB, token1 = WBNB. Значит price это
 * "сколько token1 за 1 token0", то есть WBNB за 1 slisBNB. Это совпадает с
 * тем, что показывает Pancake-пул, поэтому тик берём прямо оттуда.
 *
 * Всё считается в BigInt, чтобы не потерять точность на 1e18 и не получить
 * L, при котором _mint попросит на 1 wei больше, чем есть на кошельке.
 */

// ---------- TickMath ----------
function getSqrtRatioAtTick(tick) {
  const absTick = BigInt(tick < 0 ? -tick : tick)
  let ratio =
    (absTick & 0x1n) !== 0n
      ? 0xfffcb933bd6fad37aa2d162d1a594001n
      : 0x100000000000000000000000000000000n
  const M = [
    [0x2n, 0xfff97272373d413259a46990580e213an],
    [0x4n, 0xfff2e50f5f656932ef12357cf3c7fdccn],
    [0x8n, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
    [0x10n, 0xffcb9843d60f6159c9db58835c926644n],
    [0x20n, 0xff973b41fa98c081472e6896dfb254c0n],
    [0x40n, 0xff2ea16466c96a3843ec78b326b52861n],
    [0x80n, 0xfe5dee046a99a2a811c461f1969c3053n],
    [0x100n, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
    [0x200n, 0xf987a7253ac413176f2b074cf7815e54n],
    [0x400n, 0xf3392b0822b70005940c7a398e4b70f3n],
    [0x800n, 0xe7159475a2c29b7443b29c7fa6e889d9n],
    [0x1000n, 0xd097f3bdfd2022b8845ad8f792aa5825n],
    [0x2000n, 0xa9f746462d870fdf8a65dc1f90e061e5n],
    [0x4000n, 0x70d869a156d2a1b890bb3df62baf32f7n],
    [0x8000n, 0x31be135f97d08fd981231505542fcfa6n],
    [0x10000n, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
    [0x20000n, 0x5d6af8dedb81196699c329225ee604n],
    [0x40000n, 0x2216e584f5fa1ea926041bedfe98n],
    [0x80000n, 0x48a170391f7dc42444e8fa2n],
  ]
  for (const [bit, mul] of M) {
    if ((absTick & bit) !== 0n) ratio = (ratio * mul) >> 128n
  }
  if (tick > 0) ratio = ((1n << 256n) - 1n) / ratio
  // округление вверх до 96 бит
  return (ratio >> 32n) + (ratio % (1n << 32n) === 0n ? 0n : 1n)
}

// ---------- параметры ----------
const POOL_FEE = 500
const TICK_LOWER = 370
const TICK_UPPER = 390
const MINT_TICK = 380

const SQRT_P = getSqrtRatioAtTick(MINT_TICK)
const SQRT_A = getSqrtRatioAtTick(TICK_LOWER)
const SQRT_B = getSqrtRatioAtTick(TICK_UPPER)

// Балансы admin-кошелька, raw (18 decimals)
const BAL_SLIS = 15211981889277213n // token0
const BAL_WBNB = 15688358452400100n // token1

const Q96 = 1n << 96n

// amount0 = L * Q96 * (sqrtB - sqrtP) / (sqrtB * sqrtP)   [вниз]
// amount1 = L * (sqrtP - sqrtA) / Q96                    [вниз]
// Берём L из условия amount <= balance, округляя L ВНИЗ.
function maxL(balance0, balance1) {
  // из amount0: L <= balance0 * sqrtB * sqrtP / (Q96 * (sqrtB - sqrtP))
  const num0 = balance0 * SQRT_B * SQRT_P
  const den0 = Q96 * (SQRT_B - SQRT_P)
  const L0 = num0 / den0
  // из amount1: L <= balance1 * Q96 / (sqrtP - sqrtA)
  const L1 = (balance1 * Q96) / (SQRT_P - SQRT_A)
  return L0 < L1 ? { L: L0, bind: 'slisBNB(token0)', L0, L1 } : { L: L1, bind: 'WBNB(token1)', L0, L1 }
}

const { L, bind, L0, L1 } = maxL(BAL_SLIS, BAL_WBNB)

// Пересчёт фактических сумм при этом L (тем же способом, что делает контракт)
const amount0 = (L * Q96 * (SQRT_B - SQRT_P)) / (SQRT_B * SQRT_P) + 1n // +1 как в _mint (округление вверх)
const amount1 = (L * (SQRT_P - SQRT_A)) / Q96 + 1n

// Цена как число: sqrt^2 / 2^192, в обычном числе (не BigInt!)
const price = Number(SQRT_P) ** 2 / 2 ** 192
const pLo = Math.pow(1.0001, TICK_LOWER)
const pHi = Math.pow(1.0001, TICK_UPPER)

console.log('=== WBNB/slisBNB, тир 0.05% (fee 500, шаг 10) ===')
console.log('')
console.log('  token0        slisBNB 0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B')
console.log('  token1        WBNB    0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c')
console.log('  fee           500 (0.05%)')
console.log('  tickSpacing   10')
console.log('')
console.log('=== ЦЕНА ===')
console.log('')
console.log('  mint tick     ', MINT_TICK)
console.log('  sqrtPriceX96  ', SQRT_P.toString())
console.log('  цена          ', price.toFixed(12), 'WBNB за 1 slisBNB')
console.log('')
console.log('=== ПОЛОСА ===')
console.log('')
console.log('  тики          ', TICK_LOWER, '..', TICK_UPPER, `(${TICK_UPPER - TICK_LOWER} тиков)`)
console.log('  низ           ', pLo.toFixed(12), `(${((pLo / price - 1) * 100).toFixed(4)}%)`)
console.log('  верх          ', pHi.toFixed(12), `(+${((pHi / price - 1) * 100).toFixed(4)}%)`)
console.log('  полная ширина ', (((pHi / pLo) - 1) * 100).toFixed(4) + '%')
console.log('  это           ±' + ((((pHi / pLo) - 1) * 100) / 2).toFixed(4) + '%')
console.log('  цена в центре?', Math.abs(price * 2 - (pLo + pHi)) / price < 1e-6 ? 'ДА' : 'НЕТ')
console.log('')
console.log('=== ЛИКВИДНОСТЬ ===')
console.log('')
console.log('  L0 из slisBNB ', L0.toString())
console.log('  L1 из WBNB    ', L1.toString())
console.log('  L (минимум)   ', L.toString())
console.log('  ограничивает  ', bind)
console.log('')
console.log('=== СКОЛЬКО СПИШЕТСЯ ===')
console.log('')
console.log('  slisBNB       ', amount0.toString(), '=', Number(amount0) / 1e18)
console.log('  было          ', BAL_SLIS.toString(), '=', Number(BAL_SLIS) / 1e18)
console.log('  останется     ', (BAL_SLIS - amount0).toString())
console.log('')
console.log('  WBNB          ', amount1.toString(), '=', Number(amount1) / 1e18)
console.log('  было          ', BAL_WBNB.toString(), '=', Number(BAL_WBNB) / 1e18)
console.log('  останется     ', (BAL_WBNB - amount1).toString())
console.log('')
console.log('  хватает?      ', amount0 <= BAL_SLIS && amount1 <= BAL_WBNB ? 'ДА' : 'НЕТ — УМЕНЬШИТЬ L')
console.log('')
console.log('=== ДЛЯ ТРАНЗАКЦИЙ ===')
console.log('')
console.log('  createPool(WBNB, slisBNB, 500)')
console.log('  mintInitial(')
console.log('    _sqrtPriceX96 =', SQRT_P.toString() + ',')
console.log('    tickLower     =', TICK_LOWER + ',')
console.log('    tickUpper     =', TICK_UPPER + ',')
console.log('    amount        =', L.toString())
console.log('  )')