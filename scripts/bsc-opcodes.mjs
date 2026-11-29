import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

// Empirically test whether BSC executes a given opcode, using a state override
// so we do not have to deploy anything.
//
// Bytecode: TSTORE(0, 1) then STOP.
//   PUSH1 0x01  PUSH1 0x00  TSTORE  STOP
//   60 01        60 00        5d      00
// If the chain does not know TSTORE it returns "invalid opcode" / stack error.
const PROBE_ADDR = '0x000000000000000000000000000000000000dEaD'

async function probe(bytecode, label, callData = '0x') {
  try {
    const res = await client.request({
      method: 'eth_call',
      params: [
        { to: PROBE_ADDR, data: callData, gas: '0x1E8480' },
        'latest',
        { [PROBE_ADDR]: { code: bytecode } },
      ],
    })
    console.log(`  ${label.padEnd(34)} SUPPORTED   (returned ${res === '0x' ? 'empty' : res})`)
    return true
  } catch (e) {
    const msg = (e.details || e.message || '').toString()
    console.log(`  ${label.padEnd(34)} FAILED      ${msg.slice(0, 90)}`)
    return false
  }
}

console.log('=== opcode support on BSC, tested with state overrides ===')
console.log('')
await probe('0x600160005d00', 'TSTORE (EIP-1153, Cancun)')
await probe('0x600060005e00', 'MCOPY (EIP-5656, Cancun)')
await probe('0x5f00', 'PUSH0 (EIP-3855, Shanghai)')
await probe('0x600160005900', 'Control: MSTORE + STOP')
console.log('')

console.log('=== so what does this mean for the proposed patterns ===')
console.log('')
console.log('If TSTORE works, ReentrancyGuardTransient is available and saves gas.')
console.log('But our foundry.toml pins evm_version = "shanghai", so the compiler')
console.log('would not emit it even if the chain supports it.')
console.log('')

// Now the fee-market point, which is the fatal one
console.log('=== the fatal problem with the proposed MEV tax on BSC ===')
console.log('')
console.log('The proposed snippet:')
console.log('  priorityFee = tx.gasprice > block.basefee ? tx.gasprice - block.basefee : 0')
console.log('')
const b = await client.getBlock({ includeTransactions: true })
const prices = b.transactions.filter((t) => typeof t !== 'string').map((t) => Number(t.gasPrice ?? 0n))
const med = [...prices].sort((a, b2) => a - b2)[Math.floor(prices.length / 2)]
const mx = Math.max(...prices)
console.log(`  BSC baseFeePerGas  = ${b.baseFeePerGas} (literally zero)`)
console.log(`  median gasPrice    = ${(med / 1e9).toFixed(4)} gwei`)
console.log(`  computed priority  = ${(med / 1e9).toFixed(4)} gwei  <- the WHOLE gas price`)
console.log(`  max gasPrice       = ${(mx / 1e9).toFixed(1)} gwei  <- real MEV bidding exists`)
console.log('')
console.log('Two consequences:')
console.log('')
console.log('  1. basefee is 0, so "priorityFee" is not a priority fee - it is the')
console.log('     entire gas price. Multiplying it by taxMultiplier and charging it')
console.log('     in the INPUT TOKEN would charge a normal user a fee proportional to')
console.log('     how much they paid for gas. That is nonsense, and it is unbounded')
console.log('     in the wrong direction: a user in a hurry pays more tax.')
console.log('')
console.log('  2. The amount is negligible anyway. 0.05 gwei * 150k gas =')
console.log(`     $${(((med * 150000) / 1e18) * 553).toFixed(6)}. Even at the 336 gwei max it is`)
console.log(`     $${(((336e9 * 150000) / 1e18) * 553).toFixed(2)}, and that is the whole gas bill of a`)
console.log('     large MEV bot, not a surplus you can tax.')
console.log('')
console.log('The pattern needs a chain where basefee is real and priority fees are a')
console.log('meaningful auction. That is OP Stack (Base, Optimism). BSC sets basefee')
console.log('to zero by design, so the snippet degrades to "charge based on gas price".')
console.log('')

console.log('=== and the deeper point ===')
console.log('')
console.log('On BSC, MEV is extracted through the block builder, not through the')
console.log('mempool tip. BSC validators run a first-come-first-served ordering and')
console.log('sell blockspace off-chain. A pool contract cannot see or tax that.')
console.log('')
console.log('So "80-90% of the arb profit stays in the pool" is not achievable here.')
console.log('That figure comes from OP-Stack chains where priority ordering is')
console.log('enforced on-chain.')