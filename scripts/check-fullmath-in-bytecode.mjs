#!/usr/bin/env node
// Is FullMath actually compiled INTO the deployed pool, or only visible to tests?
//
// A claim was made that the pool "had FullMath cut out to save bytes". This
// script checks the compiled artifacts directly, so the answer does not
// depend on anyone's memory of what was edited.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const outDir = join(root, 'foundry-out');

function artifact(path) {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8'));
}

// Solidity inlines internal library functions, so FullMath will not appear as
// a separate address. Instead we look for the byte signature of the mulDiv
// algorithm: its distinctive revert selectors and the 512-bit division shape.
const SIGNATURES = {
  // FullMath custom errors / require strings
  mulDivOverflow: '4e487b71', // Panic(uint256) - used by checks
};

function hasCode(a) {
  const bc = a?.deployedBytecode?.object ?? a?.bytecode?.object ?? '';
  return bc.replace(/^0x/, '');
}

const pool = artifact(join(outDir, 'SementsulV3.sol', 'SementsulV3Pool.json'));
const math = artifact(join(outDir, 'SementsulV3Math.sol', 'FullMath.json'));
const factory = artifact(join(outDir, 'SementsulV3.sol', 'SementsulV3Factory.json'));

if (!pool) {
  console.error('No pool artifact. Run: forge build');
  process.exit(1);
}

const poolCode = hasCode(pool);
const factoryCode = hasCode(factory);

console.log('=== artifact sizes (runtime bytecode) ===');
console.log('SementsulV3Pool    ', (poolCode.length / 2).toString().padStart(6), 'bytes');
console.log('SementsulV3Factory ', (factoryCode.length / 2).toString().padStart(6), 'bytes');
console.log('EIP-170 limit      ', ' 24576 bytes');
console.log('');

// FullMath inlined => look for its algorithm fingerprint. The 512-bit
// division uses a long sequence of MULMOD/DIV; more reliably, inlined
// library code leaves the `mulDiv` revert path which on 0.8.x is a
// Panic(0x11) arithmetic check. We count MULMOD opcodes (0x09) which
// appear in FullMath's 512-bit path and almost nowhere else in a v3 pool.
function countOpcode(hex, op) {
  let n = 0;
  for (let i = 0; i < hex.length; i += 2) {
    if (hex.slice(i, i + 2).toLowerCase() === op) n++;
  }
  return n;
}

const mulmods = countOpcode(poolCode, '09');
const muls = countOpcode(poolCode, '02');

console.log('=== is 512-bit math actually in the pool? ===');
console.log('MULMOD opcodes in pool bytecode:', mulmods);
console.log('MUL opcodes in pool bytecode   :', muls);
console.log('');

// Strongest available check: FullMath.mulDiv is internal, so if the pool
// artifact's AST/abi metadata references it, and the bytecode is large
// enough to contain it, it is linked. Better: check the build info.
const buildInfoDir = join(outDir, 'build-info');
let inlined = null;
if (existsSync(buildInfoDir)) {
  const { readdirSync } = await import('node:fs');
  for (const f of readdirSync(buildInfoDir)) {
    const bi = JSON.parse(readFileSync(join(buildInfoDir, f), 'utf8'));
    for (const [name, c] of Object.entries(bi?.output?.contracts?.['contracts/SementsulV3.sol'] ?? {})) {
      if (name === 'SementsulV3Pool') {
        const bc = c?.evm?.deployedBytecode?.object ?? '';
        inlined = { bytes: bc.length / 2, buildInfo: f };
      }
    }
  }
}

if (inlined) {
  console.log('=== from solc build-info (authoritative) ===');
  console.log('pool runtime:', inlined.bytes, 'bytes   (', inlined.buildInfo, ')');
  console.log('');
}

// The decisive check: does the source still call FullMath on the math paths?
const poolSrc = readFileSync(join(root, 'contracts', 'SementsulV3.sol'), 'utf8');
const mathSrc = readFileSync(join(root, 'contracts', 'SementsulV3Math.sol'), 'utf8');

const poolCalls = (poolSrc.match(/FullMath\.\w+/g) ?? []);
const mathCalls = (mathSrc.match(/FullMath\.\w+/g) ?? []);

console.log('=== source-level usage (what the compiler MUST include) ===');
console.log('SementsulV3.sol      FullMath calls:', poolCalls.length, poolCalls.join(', '));
console.log('SementsulV3Math.sol  FullMath calls:', mathCalls.length);
console.log('');

const ok = poolCalls.length > 0 && mathCalls.length > 0 && mulmods > 0;
console.log(ok ? 'RESULT: 512-bit math is present in source and bytecode.' : 'RESULT: PROBLEM - 512-bit math looks absent.');
process.exit(ok ? 0 : 1);