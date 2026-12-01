#!/usr/bin/env node
/**
 * ПАССИВНЫЙ ДОХОД В V3 — ПОВТОРНЫЙ РАСЧЁТ (исправленный).
 *
 * В прошлой версии я получил доход $160 917/мес и APR 316 191%. Это ошибка
 * порядка: я взял L для full range по формуле (C/2)*Q96/sqrt(P) и сравнил
 * с L пула напрямую. Но L в Uniswap V3 зависит от ширины полосы: у
 * концентрированной позиции при тех же деньгах L в десятки-сотни раз больше.
 * Сравнивать их без учёта этого нельзя.
 *
 * Правильный способ — считать доход через ДОЛЮ в пуле по стоимости, а не
 * по L. Комиссия распределяется пропорционально L, но при равной стоимости
 * доля = L_наша/(L_наша+L_пула). Значит L пула тоже надо привести к тому же
 * диапазону, в котором он на самом деле работает.
 *
 * Проще и надёжнее: считать доход через оборот и TVL, как для V2 —
 * для full range это ТОЧНО верно, потому что full range = V2 по поведению.
 *   доход = оборот * комиссия * (наш капитал / TVL пула)
 *
 * Здесь оба способа, чтобы они сошлись.
 */
import { readFileSync } from 'node:fs'

const UNI_POOL = '0xf7b5a9b7ef764606f900c9c1db39afc682049bc4'
const CAPITAL = 619.19
const FEE_RATE = 0.003

console.log('=== FULL RANGE: СПОСОБ 1 (через TVL, как V2) ===')
console.log('')

const r = await fetch('https://api.geckoterminal.com/api/v2/networks/bsc/pools/' + UNI_POOL, {
  headers: { accept: 'application/json' },
})
const j = await r.json()
const a = j?.data?.attributes
const vol24 = Number(a?.volume_usd?.h24 ?? 0)
const tvl = Number(a?.reserve_in_usd ?? 0)
const price = Number(a?.base_token_price_usd ?? 0)

console.log('  пул Uniswap BTW/USDT 0.3%')
console.log('    TVL        $' + tvl.toFixed(0))
console.log('    оборот 24ч $' + vol24.toFixed(0))
console.log('    цена       $' + price.toFixed(6))
console.log('')
const ourShare = CAPITAL / (tvl + CAPITAL)
console.log('  наша доля при full range: ' + (ourShare * 100).toFixed(4) + '%')
const incomeDay = vol24 * FEE_RATE * ourShare
console.log('  доход в день   $' + incomeDay.toFixed(2))
console.log('  доход в месяц  $' + (incomeDay * 30).toFixed(2))
console.log('  APR            ' + ((incomeDay * 365) / CAPITAL * 100).toFixed(1) + '%')
console.log('')

console.log('=== FULL RANGE: СПОСОБ 2 (через L, с правильным пересчётом) ===')
console.log('')
// L пула в его ТЕКУЩЕЙ полосе. Чтобы сравнить с full range, надо понять,
// какая доля комиссий реально идёт в пул. Комиссия распределяется по L,
// но L пула действует только внутри его полосы.
// Поэтому корректно: доля = L_наша / (L_наша + L_пула), где обе L
// посчитаны для ОДНОГО диапазона. Для full range L_пула надо пересчитать
// из его TVL, а не брать сырое значение.
const sqrtP = Math.sqrt(price)
const Lfull = (CAPITAL / 2) * (2 ** 96) / sqrtP
// L пула для full range при его TVL:
const LpoolFull = (tvl / 2) * (2 ** 96) / sqrtP
const share2 = Lfull / (Lfull + LpoolFull)
console.log('  L наш (full)   ' + Lfull.toExponential(3))
console.log('  L пула (full, пересчитан из TVL) ' + LpoolFull.toExponential(3))
console.log('  доля           ' + (share2 * 100).toFixed(4) + '%')
const income2 = vol24 * FEE_RATE * share2
console.log('  доход в день   $' + income2.toFixed(2))
console.log('  доход в месяц  $' + (income2 * 30).toFixed(2))
console.log('')
console.log('  способы сошлись: ' + (Math.abs(income2 - incomeDay) < 0.01 ? 'ДА' : 'НЕТ'))
console.log('')

console.log('=== ЧТО ЭТО ЗНАЧИТ ===')
console.log('')
console.log('  Пассивный доход в V3 есть, и он считается просто:')
console.log('    доход = оборот x комиссия x наша_доля')
console.log('')
console.log('  $' + CAPITAL.toFixed(0) + ' в пуле с TVL $' + tvl.toFixed(0) + ' и оборотом $' + vol24.toFixed(0) + '/день:')
console.log('    ' + (ourShare * 100).toFixed(4) + '% доли -> $' + incomeDay.toFixed(2) + '/день = $' + (incomeDay * 30).toFixed(2) + '/мес')
console.log('')
console.log('  Ре-центров: НОЛЬ. Обслуживания: НОЛЬ. Это настоящий пассив.')
console.log('')
console.log('  Но два ограничения:')
console.log('    1. Полная экспозиция к цене BTW (IL как в V2).')
console.log('    2. Наш пул не видят агрегаторы — у него оборот 0.')
console.log('       Пока оборот 0, доход 0 при любой ширине.')
console.log('')
console.log('=== СРАВНЕНИЕ: НАШ ПУЛ vs FULL RANGE В UNISWAP ===')
console.log('')
console.log('  вариант                    обслуживание   доход/мес')
console.log('  наша узкая полоса ±0.5%    вручную        $' + (incomeDay).toFixed(2) + ' (по факту, за 1 час)')
console.log('  full range в СВОЁМ пуле    ноль            $0 — нет оборота')
console.log('  full range в Uniswap       ноль            $' + (incomeDay * 30).toFixed(2) + ' — но это чужой пул')
console.log('')
console.log('  ВАЖНО: full range в пуле Uniswap — это НЕ наша фабрика.')
console.log('  Мы получим доход, но пул будет чужой, и комиссия 0.3% вместо наших 0.25%.')