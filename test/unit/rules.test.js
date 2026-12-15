import test from 'node:test'; import assert from 'node:assert/strict';
import { sealTx, decodeTx, makeCoinbase, signingDigest, bodyId, COINBASE } from '../../lib/tx.js';
import { sign } from '../../lib/keys.js';
import { rootsOf, encodeBlock } from '../../lib/block.js';
import { encodeHeader, decodeHeader } from '../../lib/header.js';
import { assemble, finish } from '../../node/assemble.js';
import { RuleError } from '../../lib/rules.js';
import { world, curve, solve, hashOf, P, COIN } from '../helpers.js';

const start = () => { const w = world(), a = curve('a'), b = curve('b'); w.mine(5); w.fund([a, b]); return { w, a, b }; };
const refused = (w, tx, why) => assert.throws(() => w.pool.add(tx), (e) => e instanceof RuleError && why.test(e.message), why);
// Signs whatever it is given, so that a test can break one rule at a time.
const resign = (o, key) => { const tx = { version: 1, kind: 1, from: [key.h20], fee: 10_000n, lock: 0, app: null, ...o }, id = bodyId(P, tx); return sealTx(P, { ...tx, sigs: [{ scheme: key.scheme, pub: key.pub, sig: sign(key, signingDigest(id)) }] }); };
// A block that holds exactly these transactions, with a coinbase of the given value.
function blockWith(w, txs, { value, to = w.miner.h20, height = w.chain.height + 1, edit = (x) => x } = {}) {
  w.tick(1); const t = assemble(w.chain, null, to), cb = makeCoinbase(P, { height, to, value: value ?? t.reward }); t.txs = edit([cb, ...txs]); const r = rootsOf(t.txs); t.head = encodeHeader({ ...decodeHeader(t.head), ...r }); return solve(t);
}

test('a plain payment moves coins and pays its fee to the miner', () => {
  const { w, a, b } = start(), before = w.balance(a), tx = w.send(a, { pay: [{ to: b.h20, value: COIN }] }); const m = curve('m2'); w.mine(1, m.h20);
  const fee = 10_000n; assert.equal(w.balance(a), before - COIN - fee); assert.equal(w.balance(b), 6n * COIN); assert.equal(w.balance(m), 1_250_000_000n + fee); assert.equal(w.chain.tx(tx.id).fee, fee);
});

test('a forged signature is refused, in the pool and in a block', () => {
  const { w, a, b } = start(), good = w.build(a, { pay: [{ to: b.h20, value: COIN }] });
  const bad = sealTx(P, { ...good, sigs: [{ ...good.sigs[0], sig: good.sigs[0].sig.map((x, i) => (i === 10 ? x ^ 1 : x)) }] }); assert.equal(bad.id, good.id); refused(w, bad, /signature does not verify/);
  const thief = curve('thief'); refused(w, sealTx(P, { ...good, sigs: [{ scheme: 1, pub: thief.pub, sig: sign(thief, signingDigest(good.id)) }] }), /public key does not belong/);
  const tip = w.chain.tip; assert.throws(() => w.chain.addBlock(blockWith(w, [bad], { value: 1_250_010_000n })), /signature does not verify/); assert.equal(w.chain.tip, tip, 'the chain did not move');
  w.chain.addBlock(blockWith(w, [good], { value: 1_250_010_000n })); assert.equal(w.balance(b), 6n * COIN, 'the honest copy still goes through');
});

test('nothing in a signed transaction can be changed', () => {
  const { w, a, b } = start(), tx = w.build(a, { pay: [{ to: b.h20, value: COIN }] });
  refused(w, sealTx(P, { ...tx, outputs: [{ value: COIN, to: curve('thief').h20 }, tx.outputs[1]] }), /signature does not verify/);
  refused(w, sealTx(P, { ...tx, app: { type: 'propose', topic: 'x', text: 'planted', hash: hashOf('x'), expires: 99 }, fee: COIN / 4n, outputs: [tx.outputs[0], { ...tx.outputs[1], value: tx.outputs[1].value + tx.fee - COIN / 4n }] }), /signature does not verify/);
  refused(w, sealTx(P, { ...tx, fee: tx.fee + COIN, outputs: [tx.outputs[0], { ...tx.outputs[1], value: tx.outputs[1].value - COIN }] }), /signature does not verify/);
});

test('a coin is spent once: in the pool, across blocks and inside one block', () => {
  const { w, a, b } = start(), one = w.build(a, { pay: [{ to: b.h20, value: COIN }] }), two = w.build(a, { pay: [{ to: a.h20, value: 2n * COIN }] });
  w.pool.add(one); refused(w, two, /already used by a waiting transaction/); w.mine(); refused(w, two, /already spent/); assert.throws(() => w.chain.addBlock(blockWith(w, [two], { value: 1_250_010_000n })), /already spent/);
  const x = w.build(a, { pay: [{ to: b.h20, value: COIN }] }), y = w.build(a, { pay: [{ to: a.h20, value: COIN }] }); assert.throws(() => w.chain.addBlock(blockWith(w, [x, y], { value: 1_250_020_000n })), /already spent/);
  const same = sealTx(P, { ...x, inputs: [x.inputs[0], x.inputs[0]] }); refused(w, same, /same coin is spent twice/);
});

test('fees have a floor: 0.0001 for a payment, 0.25 for a record, 0.05 for an attestation', () => {
  const { w, a } = start(), coin = w.coins(a)[0], spend = (fee, app) => resign({ inputs: [{ tx: coin.tx, out: coin.out }], outputs: [{ value: coin.value - fee, to: a.h20 }], fee, app }, a);
  const rec = { type: 'propose', topic: 'fees', text: 'hi', hash: hashOf('hi'), expires: 50 };
  refused(w, spend(9_999n, null), /below the minimum/); refused(w, spend(24_999_999n, rec), /below the minimum/); const r = spend(25_000_000n, rec); w.pool.add(r); w.mine();
  const c2 = w.coins(a)[0], att = (fee) => resign({ inputs: [{ tx: c2.tx, out: c2.out }], outputs: [{ value: c2.value - fee, to: a.h20 }], fee, app: { type: 'attest', record: r.id, score: 1, confidence: 50 } }, a);
  refused(w, att(4_999_999n), /below the minimum/); w.pool.add(att(5_000_000n)); w.mine(); assert.equal(w.chain.state.get('s|' + r.id).weight, 5_000_000n);
});

test('a transaction cannot make coins', () => {
  const { w, a } = start(), c = w.coins(a)[0]; const spend = (o) => resign({ inputs: [{ tx: c.tx, out: c.out }], ...o }, a);
  refused(w, spend({ outputs: [{ value: c.value + 1n, to: a.h20 }] }), /exceed inputs/); refused(w, spend({ outputs: [{ value: c.value, to: a.h20 }] }), /outputs and fee exceed inputs/);
  refused(w, spend({ outputs: [{ value: c.value - 20_000n, to: a.h20 }] }), /inputs are larger/); refused(w, spend({ outputs: [{ value: 2n ** 63n, to: a.h20 }, { value: 2n ** 63n, to: a.h20 }] }), /exceed the supply/); refused(w, spend({ outputs: [{ value: COIN, to: a.h20 }], fee: 2n ** 64n - 1n }), /exceeds the supply/);
  refused(w, spend({ inputs: [{ tx: hashOf('nowhere'), out: 0 }], outputs: [{ value: COIN, to: a.h20 }] }), /does not exist/);
  refused(w, spend({ outputs: [{ value: 9_999n, to: a.h20 }] }), /below 0.0001/);
});

test('the spenders a transaction names are the owners of its coins', () => {
  const { w, a, b } = start(), c = w.coins(a)[0], d = w.coins(b)[0], o = { inputs: [{ tx: c.tx, out: c.out }], outputs: [{ value: c.value - 10_000n, to: b.h20 }] };
  refused(w, resign({ ...o, from: [b.h20] }, b), /not the owners of its coins/); refused(w, resign({ ...o, from: [a.h20, a.h20] }, a), /named twice/); refused(w, resign({ ...o, from: [] }, a), /no spender/);
  // two owners, two signatures, in the order their coins come
  const both = { version: 1, kind: 1, inputs: [{ tx: c.tx, out: c.out }, { tx: d.tx, out: d.out }], from: [a.h20, b.h20], outputs: [{ value: c.value + d.value - 10_000n, to: b.h20 }], fee: 10_000n, lock: 0, app: null };
  const signed = (tx, keys) => { const id = bodyId(P, tx); return sealTx(P, { ...tx, sigs: keys.map((k) => ({ scheme: k.scheme, pub: k.pub, sig: sign(k, signingDigest(id)) })) }); };
  refused(w, signed({ ...both, from: [b.h20, a.h20] }, [b, a]), /not the owners/); refused(w, signed(both, [b, a]), /does not belong/); refused(w, signed(both, [a, a]), /does not belong/); w.pool.add(signed(both, [a, b])); w.mine(); assert.equal(w.balance(a), 0n);
});

test('a block reward waits before it can be spent', () => {
  const w = world(), m = curve('fresh'); w.mine(1, m.h20); const c = w.coins(m)[0], spend = () => resign({ inputs: [{ tx: c.tx, out: c.out }], outputs: [{ value: c.value - 10_000n, to: m.h20 }] }, m);
  refused(w, spend(), /block reward can be spent/); w.mine(P.maturity - 2); refused(w, spend(), /block reward can be spent/); w.mine(1); w.pool.add(spend()); w.mine();
});

test('a transaction can name the first block it is valid in', () => {
  const { w, a } = start(), tx = w.build(a, { pay: [{ to: a.h20, value: COIN }], lock: w.chain.height + 3 }); refused(w, tx, /not valid before block/); w.mine(2); w.pool.add(tx); w.mine(); assert.ok(w.chain.tx(tx.id));
});

test('records keep to their limits', () => {
  const { w, a } = start(), p = (o) => w.build(a, { app: { type: 'propose', topic: 'ok', text: 'ok', hash: hashOf('1'), expires: 50, ...o } });
  for (const topic of ['', 'Upper', 'has space', '-first', 'emoji✓', 'x'.repeat(129)]) assert.throws(() => w.pool.add(p({ topic })), topic);
  for (const text of ['', '    ', 'line\nbreak', 'x'.repeat(513), '世'.repeat(171), 'bell\u0007']) assert.throws(() => w.pool.add(p({ text })), JSON.stringify(text.slice(0, 12)));
  refused(w, p({ hash: '0'.repeat(64) }), /all zero/); w.pool.add(p({ topic: 'x'.repeat(128), text: '世'.repeat(170) + 'ab' })); w.mine(); assert.equal(w.chain.records.length, 1);
});

test('attestations need a living record', () => {
  const { w, a, b } = start(); refused(w, w.build(a, { app: { type: 'attest', record: hashOf('none'), score: 1, confidence: 1 } }), /does not exist/);
  const r = w.propose(a, 'short', 'gone soon', { expires: 0 }); w.mine(); assert.equal(w.chain.height < P.epochLen, true); w.attest(b, r.id, 5_000_000n); w.mine();
  while (w.chain.height + 1 < P.epochLen) w.mine(); refused(w, w.build(b, { app: { type: 'attest', record: r.id, score: 1, confidence: 1 } }), /stopped taking attestations/);
  refused(w, w.build(a, { app: { type: 'propose', topic: 'late', text: 'x', hash: hashOf('x'), expires: 0 } }), /already over/); refused(w, w.build(b, { app: { type: 'attest', record: r.id, score: 1, confidence: 101 } }), /0 to 100/);
});

test('an attestation may follow a record that is still waiting, and both land in one block', () => {
  const { w, a, b } = start(), r = w.propose(a, 'fast', 'just said'), t = w.attest(b, r.id, COIN); w.mine(); assert.equal(w.chain.tx(r.id).h, w.chain.tx(t.id).h); assert.equal(w.chain.state.get('s|' + r.id).weight, COIN);
});

test('blocks that break a rule are refused and the chain stays where it was', () => {
  const { w, a } = start(), tip = w.chain.tip, no = (raw, why) => { assert.throws(() => w.chain.addBlock(raw), why); assert.equal(w.chain.tip, tip); };
  no(blockWith(w, [], { value: 1_250_000_001n }), /are due/); no(blockWith(w, [], { value: 1_249_999_999n }), /are due/); no(blockWith(w, [], { height: 99 }), /another height/);
  const extra = makeCoinbase(P, { height: w.chain.height + 1, to: a.h20, value: COIN }); no(blockWith(w, [extra]), /second coinbase/); assert.equal(extra.kind, COINBASE);
  const tx = w.build(a, { pay: [{ to: a.h20, value: COIN }] }); no(blockWith(w, [tx, tx], { value: 1_250_020_000n }), /twice|already spent/); no(blockWith(w, [tx], { edit: ([cb, t]) => [t, cb], value: 1_250_010_000n }), /not a coinbase/);
  const t = assemble(w.chain, null, a.h20); no(finish({ ...t, head: encodeHeader({ ...decodeHeader(t.head), bits: 0x207ffffe }) }, new Uint8Array(8)), /difficulty/);
  no(solve({ ...t, head: encodeHeader({ ...decodeHeader(t.head), time: w.chain.earliestTime() - 1 }) }), /median/); no(solve({ ...t, head: encodeHeader({ ...decodeHeader(t.head), time: w.time + P.maxDrift + 5 }) }), /too far in the future/);
  no(solve({ ...t, head: encodeHeader({ ...decodeHeader(t.head), version: 2 }) }), /version/); no(solve({ ...t, head: encodeHeader({ ...decodeHeader(t.head), prev: hashOf('x') }) }), /^Orphan|[0-9a-f]{64}/);
});

test('a header whose hash misses its target is refused', () => {
  const w = world(), t = assemble(w.chain, null, w.miner.h20); let n = 0, seen = 0; for (; n < 60; n++) { const nonce = new Uint8Array(8); nonce[7] = n; try { new (w.chain.constructor)(P, { now: () => w.time }).open().addBlock(finish(t, nonce)); } catch (e) { assert.match(e.message, /does not meet the target/); seen++; } } assert.ok(seen > 10 && seen < 50, `${seen} of 60`);
});

test('a tampered body is thrown away without condemning the block', () => {
  const { w, a } = start(), good = blockWith(w, [w.build(a, { pay: [{ to: a.h20, value: COIN }] })], { value: 1_250_010_000n }), bad = good.slice(); bad[bad.length - 1] ^= 1;      // the last byte of a signature
  assert.throws(() => w.chain.addBlock(bad), /body does not match its header/); const n = w.chain.addBlock(good); assert.equal(w.chain.tip, n);
});

test('a block over two megabytes is refused', () => { const w = world(), raw = w.raw(), big = new Uint8Array(P.maxBlockBytes + 1); big.set(raw); assert.throws(() => w.chain.addBlock(big), /too large/); });
test('a pool transaction is the same transaction after a round trip', () => { const { w, a } = start(), tx = w.build(a, { pay: [{ to: a.h20, value: COIN }] }); w.pool.add(decodeTx(P, tx.raw)); assert.ok(w.pool.has(tx.id)); });
