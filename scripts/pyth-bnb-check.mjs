import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

const PYTH = '0x4D7E825f80bDf85e913E0DD2A2D54927e9dE1594'
// Pyth feed id for BNB/USD (Crypto.BNB/USD)
const BNB_USD_ID = '0x2f95862b045670cd22bee3114c39763a4a08beeb663b145d283c31d7d1101c4f'
const BTC_USD_ID = '0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43'

const PYTH_ABI = [
  {
    name: 'getPriceNoOlderThan',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'id', type: 'bytes32' }, { name: 'age', type: 'uint256' }],
    outputs: [{
      name: 'price', type: 'tuple', components: [
        { name: 'price', type: 'int64' },
        { name: 'conf', type: 'uint64' },
        { name: 'expo', type: 'int32' },
        { name: 'publishTime', type: 'uint256' },
      ],
    }],
  },
  {
    name: 'getPriceUnsafe',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'id', type: 'bytes32' }],
    outputs: [{
      name: 'price', type: 'tuple', components: [
        { name: 'price', type: 'int64' },
        { name: 'conf', type: 'uint64' },
        { name: 'expo', type: 'int32' },
        { name: 'publishTime', type: 'uint256' },
      ],
    }],
  },
  {
    name: 'getValidTimePeriod',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint256' }],
  },
]

console.log('=== 1. is Pyth on BSC actually populated? ===')
console.log('')

async function readUnsafe(id, label) {
  try {
    const p = await client.readContract({
      address: PYTH, abi: PYTH_ABI, functionName: 'getPriceUnsafe', args: [id],
    })
    const ageS = Math.floor(Date.now() / 1000) - Number(p.publishTime)
    // Pyth prices are int64 scaled by 10^expo
    const real = Number(p.price) * 10 ** Number(p.expo)
    const confReal = Number(p.conf) * 10 ** Number(p.expo)
    console.log(`  ${label}`)
    console.log(`    raw price   : ${p.price.toString()}   expo: ${p.expo}`)
    console.log(`    real price  : ${real.toFixed(6)}   (This is what you get after applying expo)`)
    console.log(`    conf        : ${confReal.toFixed(6)}  = ${((confReal / real) * 100).toFixed(4)}% of price`)
    console.log(`    publishTime : ${new Date(Number(p.publishTime) * 1000).toISOString()}`)
    console.log(`    AGE         : ${ageS} seconds`)
    return { p, ageS, real, confReal }
  } catch (e) {
    console.log(`  ${label} -> FAILED: ${(e.shortMessage || e.message).slice(0, 100)}`)
    return null
  }
}

const bnb = await readUnsafe(BNB_USD_ID, 'BNB/USD')
console.log('')
const btc = await readUnsafe(BTC_USD_ID, 'BTC/USD')
console.log('')

console.log('=== 2. does getPriceNoOlderThan(s, 3) work, as the proposal assumes? ===')
console.log('')
for (const age of [3, 60, 3600, 86400]) {
  try {
    const p = await client.readContract({
      address: PYTH, abi: PYTH_ABI, functionName: 'getPriceNoOlderThan', args: [BNB_USD_ID, BigInt(age)],
    })
    console.log(`  age<=${String(age).padStart(6)}s : OK  price ${(Number(p.price) * 10 ** Number(p.expo)).toFixed(4)}`)
  } catch (e) {
    console.log(`  age<=${String(age).padStart(6)}s : REVERT  ${(e.shortMessage || e.message).slice(0, 70)}`)
  }
}
console.log('')
console.log('If the 3-second read reverts, the proposed MAX_PRICE_AGE = 3 makes the')
console.log('pool unusable unless a keeper pushes EVERY 3 seconds, forever.')
console.log('')

console.log('=== 3. the expo bug in the proposed code ===')
console.log('')
if (bnb) {
  console.log(`  proposed:  fairPrice = uint256(uint64(p.price))`)
  console.log(`  actual raw int64 price on BSC: ${bnb.p.price.toString()}`)
  console.log(`  correct value after expo (${bnb.p.expo}):  ${bnb.real.toFixed(6)}`)
  console.log('')
  console.log(`  Using the raw value gives a number ${(bnb.real / Number(bnb.p.price)).toExponential(2)}x too big,`)
  console.log('  and there is no expo handling anywhere in the snippet. Every')
  console.log('  arithmetic step after it is wrong by that factor.')
  console.log('')
  console.log('  Also: p.price is int64 and can be NEGATIVE. Casting to uint64 and')
  console.log('  then uint256 turns -1 into 1.8e19, not a revert.')
}
console.log('')

console.log('=== 4. Binance Oracle on BSC - does it exist? ===')
console.log('')
// Binance Oracle runs on BNB Chain. Probe a few known-ish entry points is
// unreliable, so instead note what we CAN verify.
console.log('  I can confirm Pyth is live on BSC (above). Binance Oracle is a')
console.log('  separate product; I cannot confirm its BSC contract address from RPC')
console.log('  without the official registry. Treat it as unverified.')
console.log('')

console.log('=== 5. the real competitor, measured ===')
console.log('')
const POOL = '0x36696169C63e42cd08ce11f5deeBbCeBae652050' // Pancake WBNB/USDT 0.05%
const SLOT0 = [{
  name: 'slot0', type: 'function', stateMutability: 'view', inputs: [],
  outputs: [
    { name: 'sqrtPriceX96', type: 'uint160' }, { name: 'tick', type: 'int24' },
    { name: 'observationIndex', type: 'uint16' }, { name: 'observationCardinality', type: 'uint16' },
    { name: 'observationCardinalityNext', type: 'uint16' }, { name: 'feeProtocol', type: 'uint8' },
    { name: 'unlocked', type: 'bool' }],
}]
const LIQ = [{ name: 'liquidity', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint128' }] }]

const s = await client.readContract({ address: POOL, abi: SLOT0, functionName: 'slot0' })
const liq = await client.readContract({ address: POOL, abi: LIQ, functionName: 'liquidity' })
console.log(`  Pancake WBNB/USDT 0.05% pool ${POOL}`)
console.log(`    sqrtPriceX96 : ${s[0].toString()}`)
console.log(`    liquidity    : ${(Number(liq) / 1e18).toFixed(2)}`)
console.log('')
console.log('  This is the pool an oracle-anchored PMM at 0.02% would have to beat.')
console.log('  It is not a price-quoting problem - it is a DEPTH problem.')
console.log('')