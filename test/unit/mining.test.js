import test from 'node:test'; import assert from 'node:assert/strict'; import crypto from 'node:crypto';
import { jsKernel, wasmKernel, bestKernel, search } from '../../lib/pow.js';
import { headerId, meetsTarget, targetToBits, bitsToTarget, HEADER_BYTES, NONCE_AT } from '../../lib/header.js';
import { assemble, finish } from '../../node/assemble.js';
import { world } from '../helpers.js';

const twice = (b) => crypto.createHash('sha256').update(crypto.createHash('sha256').update(b).digest()).digest('hex');
const withNonce = (head, high, low) => { const h = Uint8Array.from(head), v = new DataView(h.buffer); v.setUint32(NONCE_AT, high); v.setUint32(NONCE_AT + 4, low); return h; };

test('a header id is SHA-256 twice, the same as OpenSSL gives', () => { for (let i = 0; i < 50; i++) { const h = new Uint8Array(crypto.randomBytes(HEADER_BYTES)); assert.equal(headerId(h), twice(h)); } });

test('both kernels find the first nonce that meets the target, and never skip one', () => {
  const kernels = [jsKernel(), wasmKernel()]; assert.equal(bestKernel().lanes, 4, 'this machine has SIMD');
  for (let round = 0; round < 12; round++) {
    const head = new Uint8Array(crypto.randomBytes(HEADER_BYTES)), high = crypto.randomBytes(4).readUInt32BE(0), start = round % 3 ? crypto.randomInt(2 ** 31) : 0, bits = targetToBits(1n << BigInt(256 - 8 - (round % 5)));
    let first = null; for (let n = start; n < start + 6_000; n++) if (meetsTarget(twice(withNonce(head, high, n)), bits)) { first = n; break; }
    for (const k of kernels) { const nonce = search(k, head, bits, high, start, 6_000), v = nonce && new DataView(nonce.buffer, nonce.byteOffset); if (first === null) assert.equal(nonce, null); else { assert.equal(v.getUint32(0), high); assert.equal(v.getUint32(4), first, `${k.name}, round ${round}`); } }
  }
});

test('a target the first word cannot decide is still judged by the whole hash', () => {
  const head = new Uint8Array(HEADER_BYTES).fill(7), k = wasmKernel(), easy = targetToBits(1n << 246n), found = search(k, head, easy, 1, 0, 1e6), id = twice(withNonce(head, 1, new DataView(found.buffer).getUint32(4))), exact = BigInt('0x' + id);
  const tight = targetToBits(exact); assert.ok(bitsToTarget(tight) < exact, 'packing rounds down, so the same hash now misses by a hair'); const next = search(k, head, tight, 1, 0, 3e6); if (next) assert.ok(meetsTarget(twice(withNonce(head, 1, new DataView(next.buffer).getUint32(4))), tight)); assert.notDeepEqual(next, found);
});

test('a block found by the kernel is a block to the chain', () => { const w = world(); w.tick(1); const t = assemble(w.chain, w.pool, w.miner.h20), nonce = search(bestKernel(), t.head, t.bits, 5, 0, 1_000); assert.ok(nonce); w.chain.addBlock(finish(t, nonce)); assert.equal(w.chain.height, 1); });
