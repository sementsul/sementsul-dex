// Check which Uniswap V3 view functions our pool answers, and whether the
// SHAPES match. slot0 was fixed today; the question is what else differs.
// Run against a fresh local deploy (no fork needed for the shape check) and
// against the LIVE deployed pool for the byte-level answer check.
import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const RPC = 'https://bsc-rpc.publicnode.com'
const client = createPublicClient({ chain: bsc, transport: http(RPC, { timeout: 90_000 }) })

const POOL = '0x37c7702B589c69D1e4f4ad32E19f372ED6780278'
const PANCAKE = '0x36696169C63e42cd08ce11f5deeBbCeBae652050'

// Uniswap V3 pool ABI, the parts aggregators read
const PROBES = [
  { name: 'slot0()', sig: '0x3850c7bd', args: [], expectWords: 7 },
  { name: 'tickSpacing()', sig: '0xd0c93a7c', args: [], expectWords: 1 },
  { name: 'fee()', sig: '0xddca3f43', args: [], expectWords: 1 },
  { name: 'liquidity()', sig: '0x1a686502', args: [], expectWords: 1 },
  { name: 'token0()', sig: '0x0dfe1681', args: [], expectWords: 1 },
  { name: 'token1()', sig: '0xd21220a7', args: [], expectWords: 1 },
  { name: 'factory()', sig: '0xc45a0155', args: [], expectWords: 1 },
  { name: 'protocolFees()', sig: '0x1ad8b03b', args: [], expectWords: 2 },
  { name: 'feeGrowthGlobal0X128()', sig: '0xf3058399', args: [], expectWords: 1 },
  { name: 'feeGrowthGlobal1X128()', sig: '0x46141319', args: [], expectWords: 1 },
  // oracle family
  { name: 'observations(uint256)', sig: '0x252c09d7', args: [0n], expectWords: 5 },
  { name: 'observe(uint32[])', sig: '0x883bdbfd', args: [[0]], expectWords: 2 },
  { name: 'snapshotCumulativesInside(int24,int24)', sig: '0xa38807f2', args: [-10, 10], expectWords: 4 },
  // plugins / hooks that v3 pools optionally answer
  { name: 'liquidity() after mint', sig: '0x1a686502', args: [], expectWords: 1 },
]

function encode(sig, args) {
  let out = sig
  for (const a of args) {
    if (Array.isArray(a)) {
      // uint32[] dynamic
      out += (32).toString(16).padStart(64, '0') // offset
      out += (a.length).toString(16).padStart(64, '0')
      for (const v of a) out += BigInt(v).toString(16).padStart(64, '0')
    } else if (typeof a === 'number' && a < 0) {
      out += (BigInt(2) ** BigInt(256) + BigInt(a)).toString(16).padStart(64, '0')
    } else {
      out += BigInt(a).toString(16).padStart(64, '0')
    }
  }
  return out
}

async function probe(addr, label) {
  console.log('')
  console.log(`=== ${label} ===`)
  console.log(`  ${addr}`)
  console.log('')
  console.log('  function                                  status      words  expected  verdict')
  const rows = []
  for (const p of PROBES) {
    if (p.name === 'liquidity() after mint') continue
    let status = 'REVERT', words = 0, raw = '0x'
    try {
      raw = await client.call({ to: addr, data: encode(p.sig, p.args) })
      status = 'OK'
      const hex = typeof raw === 'string' ? raw : raw?.data ?? String(raw)
      words = hex === '0x' || hex.length <= 2 ? 0 : (hex.length - 2) / 64
    } catch (e) {
      status = 'REVERT'
    }
    const ok = status === 'OK' && words === p.expectWords
    const verdict = status !== 'OK' ? 'absent' : ok ? 'MATCH' : `WRONG SHAPE (${words} vs ${p.expectWords})`
    rows.push({ name: p.name, status, words, verdict })
    console.log(`  ${p.name.padEnd(42)} ${status.padEnd(11)} ${String(words).padStart(5)}  ${String(p.expectWords).padStart(8)}  ${verdict}`)
  }
  return rows
}

const ours = await probe(POOL, 'OUR POOL (deployed, 5-field slot0)')
const pancake = await probe(PANCAKE, 'PANCAKE V3 POOL (reference)')

console.log('')
console.log('=== SUMMARY ===')
const mismatched = ours.filter((r) => r.verdict !== 'MATCH')
console.log(`  our pool answers ${ours.filter((r) => r.status === 'OK').length}/${ours.length} probes`)
console.log(`  match shape: ${ours.filter((r) => r.verdict === 'MATCH').length}, mismatch: ${mismatched.length}`)
console.log('')
for (const m of mismatched) console.log(`    ${m.name.padEnd(42)} ${m.verdict}`)

console.log('')
console.log('=== WHAT THIS MEANS FOR AGGREGATORS ===')
console.log('  The deployed pool at this address still returns the OLD 5-field slot0,')
console.log('  because the fix exists only in source, not on chain. To benefit,')
console.log('  a NEW factory must be deployed and a NEW pool created from it.')
console.log('')
console.log('  Even then, observe() is absent by design: the contract has no oracle.')
console.log('  A quoter that needs TWAP for a multi-hop route will still skip us.')
console.log('  Single-pool direct routes read slot0 + liquidity only, so those')
console.log('  become readable - but readable is not the same as competitive.')