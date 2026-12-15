import test from 'node:test'; import assert from 'node:assert/strict';
import { Writer, Reader, hex, unhex, utf8 } from '../../lib/bytes.js';
import { encodeBech32m, decodeBech32m, toAddress, fromAddress } from '../../lib/address.js';
import { merkleRoot, merklePath, rootFromPath } from '../../lib/merkle.js';
import { decodeTx } from '../../lib/tx.js';
import { decodeBlock, genesis } from '../../lib/block.js';
import { TESTNET, REGTEST } from '../../lib/params.js';
import { world, curve, hashOf, P, COIN } from '../helpers.js';

test('lengths have one form only', () => {
  for (const v of [0, 1, 127, 128, 300, 16_383, 16_384, 2_000_000]) assert.equal(new Reader(new Writer().count(v).done()).count(1e9), v);
  assert.throws(() => new Reader(Uint8Array.of(0x81, 0x00)).count(1e9), /shortest form/);
  assert.throws(() => new Reader(Uint8Array.of(200, 1)).count(100), /over its limit/);
  assert.throws(() => new Reader(Uint8Array.of(0xff, 0xff, 0xff, 0xff, 0xff, 0x01)).count(1e12), /too long/);
});

test('text that is not valid UTF-8 is refused', () => { assert.throws(() => new Reader(Uint8Array.of(2, 0xc3, 0x28)).str(10)); });

test('addresses follow bech32m and catch typos', () => {
  for (const s of ['A1LQFN3A', 'abcdef1l7aum6echk45nj3s0wdvt2fg8x9yrzpqzd3ryx', 'split1checkupstagehandshakeupstreamerranterredcaperredlc445v', '?1v759aa']) { const d = decodeBech32m(s); assert.equal(encodeBech32m(d.hrp, d.words), s.toLowerCase()); }
  for (const s of ['M1VUXWEZ', '16plkw9', '1p2gdwpf', 'qyrz8wqd2c9m', 'a1LQFN3A']) assert.throws(() => decodeBech32m(s));
  const a = toAddress(TESTNET, curve('x').h20); assert.equal(a.length, 43); assert.ok(a.startsWith('writ1')); assert.equal(fromAddress(TESTNET, a), curve('x').h20);
  for (let i = 5; i < a.length; i++) { const c = a[i] === 'q' ? 'p' : 'q'; assert.throws(() => fromAddress(TESTNET, a.slice(0, i) + c + a.slice(i + 1)), `typo at ${i}`); }
  assert.throws(() => fromAddress(TESTNET, 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0'), /not a writ1/);
});

test('every entry of a tree proves itself and nothing else does', () => {
  for (let n = 1; n <= 33; n++) {
    const ids = Array.from({ length: n }, (_, i) => hashOf(`${n}/${i}`)), root = merkleRoot(ids);
    ids.forEach((id, i) => {
      const path = merklePath(ids, i); assert.equal(rootFromPath(id, i, n, path), root);
      assert.notEqual(rootFromPath(hashOf('other'), i, n, path), root);
      if (n > 1) { const bad = [...path]; bad[0] = hashOf('bad'); assert.notEqual(rootFromPath(id, i, n, bad), root); assert.throws(() => rootFromPath(id, i, n, path.slice(1))); }
    });
  }
  const three = [hashOf('1'), hashOf('2'), hashOf('3')]; assert.notEqual(merkleRoot(three), merkleRoot([...three, three[2]]), 'a repeated last entry changes the root');
});

test('a transaction survives the trip through bytes, and changed bytes do not', () => {
  const w = world(), a = curve('a'); w.mine(4); w.fund([a]);
  const tx = w.build(a, { app: { type: 'propose', topic: 'notes/café'.replace('é', 'e'), text: 'Grüße, 世界 ✓', hash: hashOf('x'), expires: 9 } }), back = decodeTx(P, tx.raw);
  assert.equal(back.id, tx.id); assert.equal(back.full, tx.full); assert.deepEqual(back.app, tx.app); assert.equal(hex(back.raw), hex(tx.raw));
  assert.throws(() => decodeTx(P, Uint8Array.from([...tx.raw, 0])), /extra bytes/); assert.throws(() => decodeTx(P, tx.raw.slice(0, -1)), /ends early/);
  const sigless = tx.raw.slice(); sigless[sigless.length - 1] ^= 1; const t2 = decodeTx(P, sigless); assert.equal(t2.id, tx.id, 'a signature is not part of the id'); assert.notEqual(t2.full, tx.full, 'but it is part of the second id');
});

test('networks do not share ids, so nothing can be replayed between them', () => {
  const w = world(), a = curve('a'); w.mine(4); w.fund([a]); const tx = w.build(a, { pay: [{ to: a.h20, value: COIN }] });
  assert.notEqual(decodeTx(TESTNET, tx.raw).id, tx.id); assert.notEqual(genesis(TESTNET).id, genesis(REGTEST).id);
});

test('a block survives the trip through bytes', () => {
  const w = world(); w.mine(2); const raw = w.chain.rawBlock(w.chain.tip), b = decodeBlock(P, raw); assert.equal(b.id, w.chain.tip.id);
  assert.throws(() => decodeBlock(P, Uint8Array.from([...raw, 0])), /extra bytes/); assert.throws(() => unhex('zz')); assert.equal(hex(utf8('ab')), '6162');
});
