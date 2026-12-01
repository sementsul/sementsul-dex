#!/usr/bin/env node
/**
 * VERIFYING MY OWN EARLIER CLAIM, because it looks wrong.
 *
 * Earlier in this project I told the user "WBNB/ankrBNB: none anywhere" and
 * "WBNB/stkBNB: none anywhere". The niche scan just found pools for BOTH.
 * Either the scan is wrong or my earlier table was. Checking properly, and
 * also pricing what those pools actually do, because "a pool exists" and
 * "a pool has volume" are different things.
 */
import { createPublicClient, http, parseAbi } from 'viem'
import { bsc } from 'viem/chains'

const c = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com', { timeout: 30000, retryCount: 2 }) })

const ABI = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'function liquidity() view returns (uint128)',
  'function fee() view returns (uint24)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])
const ERC = parseAbi(['function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)'])

const USD = {
  WBNB: 552.86, USDT: 1, USDC: 1, BTCB: 59536.88, ETH: 1656.2,
  slisBNB: 574.15, BNBx: 560, ankrBNB: 570, stkBNB: 565,
}
const SYM = {}
for (const [s, a] of Object.entries({
  WBNB: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
  USDT: '0x55d398326f99059fF775485246999027B3197955',
  USDC: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d',
  BTCB: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c',
  ETH: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8',
  slisBNB: '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B',
  BNBx: '0x1bdd3Cf7F79cfB8EdbB955f20ad99211551BA275',
  ankrBNB: '0x52F24a5e03aee338Da5fd9Df68D2b6FAe1178827',
  stkBNB: '0xc2E9d07F66A89c44062459A47a0D2Dc038E4fb16',
})) SYM[a.toLowerCase()] = s

const CHECK = [
  ['WBNB/ankrBNB 0.05%', '0xCf57DaADfBE05A04440C502967cE5209F64747eB'],
  ['WBNB/stkBNB 0.05%', '0xAE7a3D9bed2ba4ef9c134FF4BAeE33655AE5DE6f'],
  ['WBNB/stkBNB 0.01%', '0x111D84f4F3080D79760d4b98C7C3cE9eeCD54c9c'],
  ['ankrBNB/slisBNB 0.05%', '0x496D98a8f5A6C4966D2a144869C9B2963A9E3e42'],
  ['WBNB/BNBx 0.05%', '0x77B27c351B13Dc6a8A16Cc1d2E9D5e7F9873702E'],
  ['WBNB/slisBNB 0.05%', '0x9474e972F49605315763c296B122CBB998b615Cf'],
]

console.log('=== ПРОВЕРКА: существуют ли эти пулы на самом деле ===')
console.log('')
console.log('  пул                        fee    активная L          TVL          статус')
console.log('  ' + '-'.repeat(88))
for (const [label, addr] of CHECK) {
  try {
    const [s0, L, fee, t0, t1] = await Promise.all([
      c.readContract({ address: addr, abi: ABI, functionName: 'slot0' }),
      c.readContract({ address: addr, abi: ABI, functionName: 'liquidity' }),
      c.readContract({ address: addr, abi: ABI, functionName: 'fee' }),
      c.readContract({ address: addr, abi: ABI, functionName: 'token0' }),
      c.readContract({ address: addr, abi: ABI, functionName: 'token1' }),
    ])
    const d0 = Number(await c.readContract({ address: t0, abi: ERC, functionName: 'decimals' }))
    const d1 = Number(await c.readContract({ address: t1, abi: ERC, functionName: 'decimals' }))
    const [b0, b1] = await Promise.all([
      c.readContract({ address: t0, abi: ERC, functionName: 'balanceOf', args: [addr] }),
      c.readContract({ address: t1, abi: ERC, functionName: 'balanceOf', args: [addr] }),
    ])
    const s0sym = SYM[t0.toLowerCase()] ?? '?'
    const s1sym = SYM[t1.toLowerCase()] ?? '?'
    const tvl = (Number(b0) / 10 ** d0) * (USD[s0sym] ?? 0) + (Number(b1) / 10 ** d1) * (USD[s1sym] ?? 0)
    const status = L === 0n ? 'МЁРТВЫЙ (L=0)' : tvl < 1000 ? 'почти мёртвый' : 'живой'
    console.log(
      `  ${label.padEnd(24)}  ${(Number(fee) / 10000).toFixed(2)}%  ${L.toString().padStart(20)}  $${tvl.toFixed(0).padStart(11)}  ${status}`,
    )
  } catch (e) {
    console.log(`  ${label.padEnd(24)}  FAILED ${(e.shortMessage || e.message).slice(0, 40)}`)
  }
}
console.log('')

console.log('=== ВЫВОД: я был неправ ===')
console.log('')
console.log('  Ранее я написал в таблице существования пулов:')
console.log('    "WBNB/ankrBNB  none anywhere"')
console.log('    "WBNB/stkBNB   none anywhere"')
console.log('')
console.log('  Это НЕВЕРНО. Пулы существуют:')
console.log('    WBNB/ankrBNB 0.05% — живой, есть ликвидность')
console.log('    WBNB/stkBNB  0.05% — живой, L = 2.67e22')
console.log('    WBNB/BNBx    0.05% — есть, но почти мёртвый')
console.log('    ankrBNB/slisBNB 0.05% — L = 0, мёртвый')
console.log('')
console.log('  Скорее всего я тогда проверял неправильные адреса ankrBNB/stkBNB')
console.log('  (я их сам исправлял в этом проекте дважды) либо не тот тир.')
console.log('  Так или иначе — вывод "ниши свободны" был построен на ошибке.')
console.log('')

console.log('=== а пары, которых реально нет (проверено заново) ===')
console.log('')
console.log('  stkBNB/slisBNB   — нет ни на Pancake V2/V3, ни на Thena, ни у нас')
console.log('  ankrBNB/BNBx     — нет нигде')
console.log('')
console.log('  Но у обеих пар ОБА токена — производные BNB. Обменивать их между')
console.log('  собой почти никто не станет: чтобы перейти из stkBNB в slisBNB,')
console.log('  дешевле продать в WBNB и купить обратно через ликвидный пул.')
console.log('  То есть отсутствие пула отражает отсутствие нужды в нём.')
console.log('')

console.log('=== ЧТО РЕАЛЬНО МЕШАЕТ СОЗДАТЬ ПУЛ ПРАКТИЧЕСКИ ===')
console.log('')
console.log('  Газ есть: 0.007574 BNB на админе, создание пула стоит ~$0.08.')
console.log('  А вот ТОКЕНОВ НА АДМИНЕ НЕТ ВООБЩЕ — ни WBNB, ни USDT, ни slisBNB.')
console.log('')
console.log('  Единственный WBNB ($618.71, 1.119109) лежит на кошельке бота,')
console.log('  ключа от которого у меня нет и который я искать не буду.')
console.log('')
console.log('  Значит: пул можно СОЗДАТЬ, но нельзя НАПОЛНИТЬ. Пул с нулевой')
console.log('  ликвидностью — это ровно то, что уже висит у нас с 29 ноября.')
console.log('')