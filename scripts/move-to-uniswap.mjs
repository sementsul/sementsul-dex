#!/usr/bin/env node
/**
 * ПЕРЕНОС ВСЕХ СРЕДСТВ В ПУЛ UNISWAP BTW/USDT, FULL RANGE.
 *
 * Шаги:
 *   1. collect  — забрать комиссии из нашего пула
 *   2. burn     — вывести ликвидность из полосы 7500..7600
 *   3. collect  — добрать остаток
 *   4. swap     — привести состав к 50/50 под full range
 *   5. mint     — залить в Uniswap full range (MIN_TICK..MAX_TICK)
 *
 * ПОЧЕМУ FULL RANGE:
 *   ре-центры не нужны вообще. Позиция ведёт себя как V2.
 *
 * ЧТО НЕЛЬЗЯ СДЕЛАТЬ ЧЕРЕЗ РОУТЕР:
 *   mint в Uniswap V3 делается через NonfungiblePositionManager
 *   0x46A15B0b27311cedF172AB29E4f4766fbE7F4364, не через SwapRouter.
 *   Позиция будет NFT, владелец — наш кошелёк.
 *
 * Запуск: node scripts/move-to-uniswap.mjs          — расчёт
 *         node scripts/move-to-uniswap.mjs --execute — выполнить
 */
import { readFileSync } from 'node:fs'
import { createWalletClient, createPublicClient, http, parseAbi, formatUnits, formatEther, parseUnits } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { bsc } from 'viem/chains'

const RPC = 'https://bsc-rpc.publicnode.com'
const POOL = '0x5B9a6F8C3dEF6E30942d6F80511E5b95345dDCA6'
const BTW = '0x444045b0ee1ee319a660a5e3d604ca0ffa35acaa'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const UNI_POOL = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'
const UNI_ROUTER = '0xB971eF87ede563556b2ED4b1C0b0019111Dd85d2'
// NonfungiblePositionManager Uniswap V3 на BSC.
//
// ВАЖНО, здесь легко ошибиться: 0x46A15B0b27311cedF172AB29E4f4766fbE7F4364 —
// это Pancake V3 Positions NFT (фабрика 0x0bfbcf9f...), НЕ Uniswap.
// Проверено eth_call'ами: у пула 0xf7b5a9b7... фабрика 0xdb1d1001..., и
// именно с ней связан 0x7b8A01B3..., у которого name() = "Uniswap V3
// Positions NFT-V1". Позиция, созданная через чужой NPM, оказалась бы
// в чужом пуле или не создалась вовсе.
const NPM = '0x7b8A01B39D58278b5DE7e48c8449c9f4F5170613'
const FEE_UNI = 3000
const TICK_SPACING_UNI = 60

const OLD_LOWER = 7500
const OLD_UPPER = 7600

const EXECUTE = process.argv.includes('--execute')

const env = {}
for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/)
  if (m) env[m[1]] = m[2]
}
const account = privateKeyToAccount(env.BOT_PRIVATE_KEY)
const pub = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })
const wallet = createWalletClient({ chain: bsc, account, transport: http(RPC, { timeout: 120000, retryCount: 3 }) })

const ERC = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
])
const POOL_ABI = parseAbi([
  'function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)',
  'function liquidity() view returns (uint128)',
  'function positions(bytes32) view returns (uint128,uint256,uint256,uint128,uint128)',
  'function collect(address,int24,int24,uint128,uint128) returns (uint128,uint128)',
  'function burn(int24,int24,uint128) returns (uint256,uint256)',
])
const SWAP02 = parseAbi([
  'function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
])
const NPM_ABI = parseAbi([
  'function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline) params) payable returns (uint256 tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)',
])

const Q96 = 2n ** 96n
function sqrtBigInt(n) { if (n < 2n) return n; let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n } return x }
const log = (...a) => console.log(...a)

async function main() {
  const { keccak256, encodePacked } = await import('viem')

  log('=== ПЕРЕНОС ВСЕХ СРЕДСТВ В UNISWAP FULL RANGE ===')
  log('  режим: ' + (EXECUTE ? 'ВЫПОЛНЕНИЕ' : 'только расчёт (--execute)'))
  log('')

  // ─── текущее ─────────────────────────────────────────────────────────
  const [s0own, liqOwn] = await Promise.all([
    pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'slot0' }),
    pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'liquidity' }),
  ])
  const s0uni = await pub.readContract({ address: UNI_POOL, abi: POOL_ABI, functionName: 'slot0' })
  const liqUni = await pub.readContract({ address: UNI_POOL, abi: POOL_ABI, functionName: 'liquidity' })

  const priceOwn = Number(s0own[0]) ** 2 / 2 ** 192
  const priceUni = Number(s0uni[0]) ** 2 / 2 ** 192
  log('  наш пул     тик ' + Number(s0own[1]) + '   цена ' + priceOwn.toFixed(6))
  log('  Uniswap     тик ' + Number(s0uni[1]) + '   цена ' + priceUni.toFixed(6))
  log('  разница     ' + ((priceUni / priceOwn - 1) * 100).toFixed(2) + '%')
  log('')

  const key = keccak256(encodePacked(['address', 'int24', 'int24'], [account.address, OLD_LOWER, OLD_UPPER]))
  const pos = await pub.readContract({ address: POOL, abi: POOL_ABI, functionName: 'positions', args: [key] })
  log('  наша позиция в нашем пуле: L = ' + pos[0].toString())
  log('')

  const btwPool = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [POOL] })
  const usdtPool = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [POOL] })
  const btwW = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const usdtW = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const bnbW = await pub.getBalance({ address: account.address })

  const btwAll = Number(formatUnits(btwPool + btwW, 18))
  const usdtAll = Number(formatUnits(usdtPool + usdtW, 18))
  const capital = btwAll * priceUni + usdtAll
  log('  СОБЕРЁМ ВСЁ:')
  log('    BTW   ' + btwAll.toFixed(6) + '   $' + (btwAll * priceUni).toFixed(2))
  log('    USDT  ' + usdtAll.toFixed(2) + '   $' + usdtAll.toFixed(2))
  log('    капитал $' + capital.toFixed(2))
  log('    BNB на газ ' + formatEther(bnbW).slice(0, 12))
  log('')

  // ─── целевой состав 50/50 ────────────────────────────────────────────
  const half = capital / 2
  const needBtw = half / priceUni
  log('=== ЦЕЛЕВОЙ СОСТАВ ДЛЯ FULL RANGE ===')
  log('')
  log('  нужно по ' + half.toFixed(2) + ' USD с каждой стороны:')
  log('    BTW   ' + needBtw.toFixed(6))
  log('    USDT  ' + half.toFixed(2))
  log('')
  const dBtw = needBtw - btwAll
  log('  у нас BTW ' + btwAll.toFixed(6) + ', надо ' + needBtw.toFixed(6))
  if (dBtw > 0) {
    log('  => КУПИТЬ ' + dBtw.toFixed(6) + ' BTW за ~$' + (dBtw * priceUni).toFixed(2))
  } else {
    log('  => ПРОДАТЬ ' + (-dBtw).toFixed(6) + ' BTW за ~$' + (-dBtw * priceUni).toFixed(2))
  }
  log('')

  // ─── сколько это даст ────────────────────────────────────────────────
  const tvl = 136390
  const share = capital / (tvl + capital)
  const medVol = 760789
  const daily = medVol * 0.003 * share * 0.992
  log('=== ОЖИДАЕМЫЙ ДОХОД ===')
  log('')
  log('  доля в пуле   ' + (share * 100).toFixed(4) + '%')
  log('  в день        $' + daily.toFixed(2))
  log('  в месяц       $' + (daily * 30).toFixed(0))
  log('  обслуживание  НОЛЬ')
  log('')

  if (!EXECUTE) {
    log('  Это расчёт. Для выполнения: node scripts/move-to-uniswap.mjs --execute')
    return
  }

  // ─── 1. collect ──────────────────────────────────────────────────────
  log('  1/5 collect из нашего пула ...')
  let h = await wallet.writeContract({
    address: POOL, abi: POOL_ABI, functionName: 'collect',
    args: [account.address, OLD_LOWER, OLD_UPPER, 2n ** 128n - 1n, 2n ** 128n - 1n],
  })
  let rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
  log('    ' + rc.status + ' газ ' + rc.gasUsed)
  if (rc.status !== 'success') throw new Error('collect failed')

  // ─── 2. burn ─────────────────────────────────────────────────────────
  log('  2/5 burn ...')
  h = await wallet.writeContract({
    address: POOL, abi: POOL_ABI, functionName: 'burn', args: [OLD_LOWER, OLD_UPPER, pos[0]],
  })
  rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
  log('    ' + rc.status + ' газ ' + rc.gasUsed)
  if (rc.status !== 'success') throw new Error('burn failed')

  // ─── 3. collect остаток ──────────────────────────────────────────────
  log('  3/5 collect остаток ...')
  h = await wallet.writeContract({
    address: POOL, abi: POOL_ABI, functionName: 'collect',
    args: [account.address, OLD_LOWER, OLD_UPPER, 2n ** 128n - 1n, 2n ** 128n - 1n],
  })
  rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
  log('    ' + rc.status)

  // ─── 4. балансировка ─────────────────────────────────────────────────
  const bNow = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const uNow = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const bH = Number(formatUnits(bNow, 18))
  const uH = Number(formatUnits(uNow, 18))
  const priceNow = Number((await pub.readContract({ address: UNI_POOL, abi: POOL_ABI, functionName: 'slot0' }))[0]) ** 2 / 2 ** 192
  const capNow = bH * priceNow + uH
  const wantB = capNow / 2 / priceNow

  log('  4/5 балансировка')
  log('    есть BTW ' + bH.toFixed(6) + '  USDT ' + uH.toFixed(2) + '  капитал $' + capNow.toFixed(2))
  log('    надо BTW ' + wantB.toFixed(6))

  if (bH < wantB) {
    const buy = wantB - bH
    let spend = buy * priceNow * 1.005
    if (spend > uH) spend = uH * 0.98
    const amountIn = parseUnits(spend.toFixed(18), 18)
    log('    покупаю ~' + buy.toFixed(6) + ' BTW за ' + formatUnits(amountIn, 18) + ' USDT')
    const al = await pub.readContract({ address: USDT, abi: ERC, functionName: 'allowance', args: [account.address, UNI_ROUTER] })
    if (al < amountIn) {
      log('      approve USDT ...')
      h = await wallet.writeContract({ address: USDT, abi: ERC, functionName: 'approve', args: [UNI_ROUTER, amountIn] })
      await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
    }
    h = await wallet.writeContract({
      address: UNI_ROUTER, abi: SWAP02, functionName: 'exactInputSingle',
      args: [{ tokenIn: USDT, tokenOut: BTW, fee: FEE_UNI, recipient: account.address, amountIn, amountOutMinimum: parseUnits((buy * 0.97).toFixed(18), 18), sqrtPriceLimitX96: 0n }],
    })
    log('      tx ' + h)
    rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
    log('      ' + rc.status)
    if (rc.status !== 'success') throw new Error('swap failed')
  } else if (bH > wantB * 1.01) {
    const sell = bH - wantB
    const amountIn = parseUnits(sell.toFixed(18), 18)
    log('    продаю ~' + sell.toFixed(6) + ' BTW')
    const al = await pub.readContract({ address: BTW, abi: ERC, functionName: 'allowance', args: [account.address, UNI_ROUTER] })
    if (al < amountIn) {
      await wallet.writeContract({ address: BTW, abi: ERC, functionName: 'approve', args: [UNI_ROUTER, amountIn] })
      await pub.waitForTransactionReceipt({ hash: (await wallet.writeContract({ address: BTW, abi: ERC, functionName: 'approve', args: [UNI_ROUTER, amountIn] })), timeout: 180000 })
    }
    h = await wallet.writeContract({
      address: UNI_ROUTER, abi: SWAP02, functionName: 'exactInputSingle',
      args: [{ tokenIn: BTW, tokenOut: USDT, fee: FEE_UNI, recipient: account.address, amountIn, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
    })
    rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
    log('    ' + rc.status)
  } else {
    log('    состав уже близок к 50/50, свап не нужен')
  }

  // ─── 5. mint в Uniswap full range ────────────────────────────────────
  log('  5/5 mint в Uniswap full range ...')
  const bF = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const uF = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  // оставляем немного на газ
  const leaveBnb = 0.003
  log('    BTW  ' + formatUnits(bF, 18))
  log('    USDT ' + formatUnits(uF, 18))

  // MIN_TICK/MAX_TICK кратные 60 для тира 3000
  const MIN_TICK = -887220
  const MAX_TICK = 887220

  // token0 = BTW (0x4440... < 0x55d3...)
  const [token0, token1] = BTW.toLowerCase() < USDT.toLowerCase() ? [BTW, USDT] : [USDT, BTW]
  const qty0 = token0 === BTW ? bF : uF
  const qty1 = token1 === BTW ? bF : uF

  for (const [nm, tok] of [['BTW', BTW], ['USDT', USDT]]) {
    const al = await pub.readContract({ address: tok, abi: ERC, functionName: 'allowance', args: [account.address, NPM] })
    if (al < 10n ** 30n) {
      log('    approve ' + nm + ' -> NPM ...')
      h = await wallet.writeContract({ address: tok, abi: ERC, functionName: 'approve', args: [NPM, 10n ** 30n] })
      await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
    }
  }

  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600)
  h = await wallet.writeContract({
    address: NPM, abi: NPM_ABI, functionName: 'mint',
    args: [{
      token0, token1, fee: FEE_UNI,
      tickLower: MIN_TICK, tickUpper: MAX_TICK,
      amount0Desired: qty0, amount1Desired: qty1,
      amount0Min: (qty0 * 95n) / 100n, amount1Min: (qty1 * 95n) / 100n,
      recipient: account.address, deadline,
    }],
  })
  log('    tx ' + h)
  rc = await pub.waitForTransactionReceipt({ hash: h, timeout: 180000 })
  log('    ' + rc.status + ' газ ' + rc.gasUsed)
  if (rc.status !== 'success') throw new Error('mint failed')

  log('')
  log('=== ГОТОВО ===')
  const u2 = await pub.readContract({ address: USDT, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const b2 = await pub.readContract({ address: BTW, abi: ERC, functionName: 'balanceOf', args: [account.address] })
  const n2 = await pub.getBalance({ address: account.address })
  log('  остаток BTW  ' + formatUnits(b2, 18))
  log('  остаток USDT ' + formatUnits(u2, 18))
  log('  остаток BNB  ' + formatEther(n2))
  log('')
  log('  позиция — NFT в NonfungiblePositionManager ' + NPM)
  log('  посмотреть: https://bscscan.com/address/' + NPM)
}

main().catch((e) => {
  console.error('ОШИБКА: ' + (e.shortMessage ?? e.message))
  if (e.details) console.error('детали: ' + e.details)
  process.exit(1)
})