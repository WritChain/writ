import test from 'node:test'; import assert from 'node:assert/strict';
import { merkleRoot, merklePath, rootFromPath, grow, peaksRoot } from '../../lib/merkle.js';
import { Tree } from '../../node/tree.js';
import { decodeHeader, encodeHeader } from '../../lib/header.js';
import { assemble } from '../../node/assemble.js';
import { Chain } from '../../node/chain.js';
import { world, curve, solve, hashOf, P } from '../helpers.js';

const ids = Array.from({ length: 70 }, (_, i) => hashOf('b' + i));

test('three ways to the same root: the whole list, the growing peaks, the stored tree', () => {
  const tree = new Tree(); let peaks = [];
  assert.equal(peaksRoot([]), merkleRoot([]));
  ids.forEach((id, i) => { peaks = grow(peaks, i, id); tree.push(id); const root = merkleRoot(ids.slice(0, i + 1)); assert.equal(peaksRoot(peaks), root); assert.equal(peaksRoot(tree.peaks(i + 1)), root); });
  for (const size of [1, 2, 3, 7, 8, 9, 31, 32, 33, 64, 70]) for (let i = 0; i < size; i++) { const path = tree.path(i, size); assert.deepEqual(path, merklePath(ids.slice(0, size), i)); assert.equal(rootFromPath(ids[i], i, size, path), merkleRoot(ids.slice(0, size))); }
  assert.throws(() => tree.path(70)); assert.throws(() => tree.path(1, 71));
});

test('entries can be taken off the tree and replaced', () => {
  for (const keep of [1, 5, 31, 32, 33, 47, 63]) { const tree = new Tree(), list = ids.slice(0, keep); ids.slice(0, 64).forEach((id) => tree.push(id)); while (tree.size > keep) tree.pop(); for (let i = 0; i < 40; i++) { const id = hashOf('new' + i); tree.push(id); list.push(id); assert.equal(peaksRoot(tree.peaks(list.length)), merkleRoot(list), `${keep} kept, ${i} added`); } assert.deepEqual(tree.path(3 % keep, list.length), merklePath(list, 3 % keep)); }
});

test('every header vouches for all blocks before it', () => {
  const w = world(); w.mine(20); const main = w.chain.main.map((n) => n.id);
  for (const n of w.chain.main) { const h = decodeHeader(n.head); assert.equal(h.history, merkleRoot(main.slice(0, n.h))); for (const i of [0, n.h >> 1, n.h - 1]) if (i >= 0 && i < n.h) assert.equal(rootFromPath(main[i], i, n.h, w.chain.tree.path(i, n.h)), h.history); }
});

test('a header with the wrong history is refused', () => {
  const w = world(); w.mine(3); w.tick(1); const t = assemble(w.chain, null, w.miner.h20), h = decodeHeader(t.head);
  for (const history of [hashOf('x'), merkleRoot(w.chain.main.slice(0, -1).map((n) => n.id)), merkleRoot([])]) assert.throws(() => w.chain.addBlock(solve({ ...t, head: encodeHeader({ ...h, history }) })), /history root does not match/);
  w.chain.addBlock(solve(t)); assert.equal(w.chain.height, 4);
});

test('the history follows a reorg, headers that run ahead of their blocks, and a restart of the branch', () => {
  const a = world(), b = world(); a.mine(5); for (const n of a.chain.main.slice(1)) b.chain.addBlock(a.chain.rawBlock(n)); b.tick(a.time - b.time); a.mine(3); b.mine(9, curve('o').h20);
  for (const n of b.chain.main.slice(6)) a.chain.addHeader(n.head); assert.equal(a.chain.height, 8); assert.equal(a.chain.bestHeader.h, 14);
  for (const n of b.chain.main.slice(6)) a.chain.addBlock(b.chain.rawBlock(n)); assert.equal(a.chain.tip.id, b.chain.tip.id); assert.deepEqual(a.chain.tree.path(6), b.chain.tree.path(6)); a.tick(20); a.mine(2); assert.equal(decodeHeader(a.chain.tip.head).history, merkleRoot(a.chain.main.slice(0, -1).map((n) => n.id)));
  const late = new Chain(P, { now: () => a.time }).open(); for (const n of a.chain.main.slice(1)) late.addHeader(n.head); assert.equal(late.bestHeader.h, 16); for (const n of a.chain.main.slice(1)) late.addBlock(a.chain.rawBlock(n)); assert.equal(late.tip.id, a.chain.tip.id);
});
