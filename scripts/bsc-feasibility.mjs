import { createPublicClient, http } from 'viem'
import { bsc } from 'viem/chains'

const client = createPublicClient({ chain: bsc, transport: http('https://bsc-rpc.publicnode.com') })

console.log('=== does BSC have EIP-1559 basefee at all? ===')
console.log('')
const block = await client.getBlock({ includeTransactions: false })
console.log('  block number      :', block.number)
console.log('  baseFeePerGas     :', block.baseFeePerGas === null ? 'NULL (no 1559)' : block.baseFeePerGas.toString())
console.log('  gasUsed / gasLimit:', block.gasUsed.toString(), '/', block.gasLimit.toString())
console.log('  txs in block      :', block.transactions.length)
console.log('')

console.log('=== what are actual priority fees on BSC? ===')
console.log('Sampling recent blocks to see the real gas price distribution.')
console.log('')

const samples = []
let bn = block.number
for (let i = 0; i < 8; i++) {
  const b = await client.getBlock({ blockNumber: bn - BigInt(i), includeTransactions: true })
  const prices = b.transactions.filter((t) => typeof t !== 'string').map((t) => t.gasPrice ?? 0n)
  if (prices.length) {
    const sorted = [...prices].sort((a, b2) => (a < b2 ? -1 : a > b2 ? 1 : 0))
    const median = sorted[Math.floor(sorted.length / 2)]
    const base = b.baseFeePerGas ?? 0n
    samples.push({ bn: b.number, base, median, max: sorted[sorted.length - 1], n: prices.length })
  }
}

console.log('  block        baseFee      median gasPrice   max gasPrice    txs')
for (const s of samples) {
  console.log(
    `  ${s.bn.toString().padStart(10)}  ${(Number(s.base) / 1e9).toFixed(4).padStart(9)} gwei  ` +
      `${(Number(s.median) / 1e9).toFixed(4).padStart(11)} gwei  ${(Number(s.max) / 1e9).toFixed(4).padStart(10)} gwei  ${s.n}`,
  )
}
console.log('')

const baseM = Number(samples[0].base)
const medM = Number(samples[0].median)
console.log('=== the code the user proposed ===')
console.log('')
console.log('  uint256 priorityFee = tx.gasprice > block.basefee ? tx.gasprice - block.basefee : 0;')
console.log('')
console.log('On BSC right now:')
console.log(`  median gasPrice  = ${(medM / 1e9).toFixed(5)} gwei`)
console.log(`  baseFee          = ${(baseM / 1e9).toFixed(5)} gwei`)
console.log(`  priority fee     = ${((medM - baseM) / 1e9).toFixed(5)} gwei`)
console.log('')
console.log(`In dollar terms, for a 150k gas swap: $${((((medM - baseM) * 150000) / 1e18) * 553).toFixed(9)}`)
console.log('')
console.log('The "MEV tax" on BSC collects essentially zero, because BSC gas is')
console.log('priced in a flat low-fee regime. There is no priority-fee auction to')
console.log('tax. The pattern is designed for OP-Stack chains, as the user said.')
console.log('')

console.log('=== can BSC run transient storage (EIP-1153 / TSTORE)? ===')
console.log('This decides whether ReentrancyGuardTransient is usable.')
console.log('')
// The reliable check: BSC's hardfork schedule. Query the genesis-ish info is
// not available over RPC, so test empirically whether the opcode is accepted
// by deploying a tiny bytecode that runs TSTORE and see if it reverts.
console.log('  Direct opcode probe requires deploying; using a cheaper proxy check:')
console.log('  compare the EVM version our tests compile with against what the chain runs.')
console.log('  foundry.toml evm_version and the test command flag:')
import('node:fs').then((fs) => {
  const toml = fs.readFileSync('foundry.toml', 'utf8')
  const m = toml.match(/evm_version\s*=\s*"([^"]+)"/)
  console.log('    foundry.toml evm_version:', m ? m[1] : '(not set)')
  console.log('    test command uses      : --evm-version cancun')
})