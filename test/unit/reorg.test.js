import test from 'node:test'; import assert from 'node:assert/strict';
import { Chain } from '../../node/chain.js';
import { makeCoinbase } from '../../lib/tx.js';
import { rootsOf, decodeBlock } from '../../lib/block.js';
import { merkleRoot } from '../../lib/merkle.js';
import { encodeHeader, decodeHeader } from '../../lib/header.js';
import { assemble } from '../../node/assemble.js';
import { world, curve, solve, P, COIN } from '../helpers.js';

// Two worlds that share a start, then go their own way.
function fork() {
  const a = world(), b = world(), [x, y] = ['x', 'y'].map(curve); a.mine(5); a.fund([x, y]); a.mine();
  for (const n of a.chain.main.slice(1)) b.chain.addBlock(a.chain.rawBlock(n)); b.tick(a.time - b.time); assert.equal(a.chain.tip.id, b.chain.tip.id); return { a, b, x, y };
}
const feed = (from, to, start) => { for (const n of from.chain.main.slice(start)) to.chain.addBlock(from.chain.rawBlock(n)); };

test('the branch with more work wins, and everything on the losing one is undone', () => {
  const { a, b, x, y } = fork(), at = a.chain.height, before = a.chain.state.fingerprint();
  const r = a.propose(x, 'news', 'only on branch a'); a.mine(); a.attest(y, r.id, COIN); a.mine(); assert.ok(a.chain.state.get('r|' + r.id)); assert.ok(a.chain.state.get('s|' + r.id));
  b.mine(3, curve('other').h20); feed(b, a, at + 1); assert.equal(a.chain.tip.id, b.chain.tip.id); assert.equal(a.chain.state.fingerprint(), b.chain.state.fingerprint());
  assert.equal(a.chain.state.get('r|' + r.id), undefined); assert.equal(a.chain.records.length, 0); assert.equal(a.chain.topics.size, 0); assert.equal(a.pool.size, 2, 'both transactions wait again');
  a.mine(); assert.equal(a.chain.state.get('s|' + r.id).weight, COIN, 'and are mined again on the new branch'); assert.notEqual(before, a.chain.state.fingerprint());
});

test('undoing blocks gives back the exact state, entry by entry', () => {
  const { a, b, x, y } = fork(), at = a.chain.height, snap = new Map(a.chain.state.m), r = a.propose(x, 'undo/me', 'first'); a.mine(); for (let i = 0; i < 6; i++) { a.attest(y, r.id, COIN / 10n + BigInt(i)); if (i % 2) a.propose(x, 'undo/me', 'n' + i); a.mine(); } const peak = a.chain.state.fingerprint();
  b.mine(8, curve('other').h20); feed(b, a, at + 1); for (const [k, v] of snap) if (k[0] !== 'c') assert.deepEqual(a.chain.state.get(k), v, k); for (const k of a.chain.state.m.keys()) assert.ok(k[0] === 'c' || snap.has(k), `${k} was left behind`);
  assert.equal(a.chain.history.get(y.h20).length, 1); assert.notEqual(peak, a.chain.state.fingerprint()); assert.deepEqual([...a.chain.miners], [...b.chain.miners]);
});

test('equal work does not move the tip', () => { const { a, b } = fork(), at = a.chain.height; a.mine(2); b.mine(2, curve('o').h20); const tip = a.chain.tip; feed(b, a, at + 1); assert.equal(a.chain.tip, tip); b.mine(1, curve('o').h20); feed(b, a, at + 3); assert.equal(a.chain.tip.id, b.chain.tip.id); });

test('a heavier branch with a bad block inside is refused, and the old branch comes back whole', () => {
  const { a, b, x } = fork(), at = a.chain.height; a.propose(x, 'keep', 'this'); a.mine(2); const tip = a.chain.tip, state = a.chain.state.fingerprint(), good = b.mine(1, curve('o').h20), bad = makeBad(b);
  a.chain.addBlock(b.chain.rawBlock(good)); a.chain.addBlock(bad.one); assert.equal(a.chain.tip, tip, 'as a side branch only its header was judged');
  assert.throws(() => a.chain.addBlock(bad.two), /builds on a block that breaks a rule/); assert.equal(a.chain.tip, tip); assert.equal(a.chain.state.fingerprint(), state); assert.equal(a.chain.height, at + 2);
  assert.throws(() => a.chain.addBlock(bad.one), /are due/, 'the bad block is remembered'); assert.equal(a.chain.bestHeader, tip); a.mine(); assert.equal(a.chain.height, at + 3);
});
// Two blocks on top of b: the first breaks the reward rule, the second is fine in itself. Only the headers are checked while they are side blocks.
function makeBad(b) {
  const before = b.chain.main.map((n) => n.id), make = (value) => { b.tick(1); const t = assemble(b.chain, null, curve('o').h20); t.txs = [makeCoinbase(P, { height: before.length, to: curve('o').h20, value })]; t.head = encodeHeader({ ...decodeHeader(t.head), prev: before.at(-1), history: merkleRoot(before), ...rootsOf(t.txs) }); const raw = solve(t); before.push(decodeBlock(P, raw).id); return raw; };
  const one = make(P.reward * 2n), two = make(P.reward); return { one, two };
}

test('blocks can arrive in any order', () => {
  const w = world(); w.mine(12); const fresh = new Chain(P, { now: () => w.time + 10 }).open(), raws = w.chain.main.slice(1).map((n) => w.chain.rawBlock(n)); for (const r of raws) fresh.addHeader(r.slice(0, 116)); assert.equal(fresh.missing(100).length, 12); assert.equal(fresh.height, 0);
  for (const i of [3, 1, 11, 0, 2, 7, 5, 4, 6, 10, 9, 8]) fresh.addBlock(raws[i]); assert.equal(fresh.tip.id, w.chain.tip.id); assert.equal(fresh.state.fingerprint(), w.chain.state.fingerprint()); assert.equal(fresh.missing(10).length, 0);
});

test('a reorg deeper than the undo data starts over from block 0 and ends in the same state', () => {
  const a = world({ undoDepth: 4 }), b = world(), x = curve('x'); a.mine(5); a.fund([x]); for (const n of a.chain.main.slice(1)) b.chain.addBlock(a.chain.rawBlock(n)); b.tick(a.time - b.time); const at = a.chain.height; const r = a.propose(x, 'deep', 'x'); a.mine(9); b.mine(11, curve('o').h20);
  assert.equal(a.chain.undos.size, 4); feed(b, a, at + 1); assert.equal(a.chain.tip.id, b.chain.tip.id); assert.equal(a.chain.state.fingerprint(), b.chain.state.fingerprint()); assert.equal(a.chain.state.get('r|' + r.id), undefined); a.mine(2); assert.equal(a.chain.height, at + 13);
});
