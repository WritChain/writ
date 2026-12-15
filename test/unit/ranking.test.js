import test from 'node:test'; import assert from 'node:assert/strict';
import { world, curve, P, COIN } from '../helpers.js';

const top = (w, topic, epoch = Math.floor(w.chain.height / P.epochLen)) => (w.chain.state.get(`t|${epoch}|${topic}`) ?? []).map(([id, weight]) => [id, weight]);
const toEpoch = (w) => { do w.mine(); while (w.chain.height % P.epochLen !== 0); };

test('weight is the fee paid, whatever the score says', () => {
  const w = world(), [a, b, c] = ['a', 'b', 'c'].map(curve); w.mine(5); w.fund([a, b, c]); toEpoch(w);
  const x = w.propose(a, 'bets', 'x'), y = w.propose(b, 'bets', 'y'); w.mine(); w.attest(b, y.id, COIN / 20n, { score: 1_000_000, confidence: 100 }); w.attest(c, x.id, COIN, { score: -5, confidence: 0 }); w.mine();
  assert.deepEqual(top(w, 'bets'), [[x.id, COIN], [y.id, COIN / 20n]]); const t = w.chain.state.get('a|' + w.chain.attestsOn.get(x.id)[0]); assert.equal(t.score, -5); assert.equal(t.confidence, 0); assert.equal(t.weight, COIN); assert.equal(t.author, c.h20);
});

test('a new record enters at zero, and the older one wins a tie', () => {
  const w = world(), keys = ['a', 'b', 'c'].map(curve); w.mine(5); w.fund(keys); toEpoch(w); const r = keys.map((k, i) => w.propose(k, 'ties', 'n' + i)); w.mine(); const order = r.map((t) => w.chain.state.get('r|' + t.id)).sort((p, q) => p.n - q.n).map((x) => x.id); assert.deepEqual(top(w, 'ties').map((e) => e[0]), order); assert.ok(top(w, 'ties').every((e) => e[1] === 0n));
  w.attest(keys[0], order[2], COIN); w.mine(); assert.deepEqual(top(w, 'ties').map((e) => e[0]), [order[2], order[0], order[1]]);
});

test('every epoch starts its ranking from nothing', () => {
  const w = world(), [a, b] = ['a', 'b'].map(curve); w.mine(5); w.fund([a, b], 20n * COIN); toEpoch(w); const r = w.propose(a, 'daily', 'one'), e = Math.floor((w.chain.height + 1) / P.epochLen); w.mine(); w.attest(b, r.id, 2n * COIN); w.mine(); toEpoch(w);
  assert.deepEqual(top(w, 'daily'), [], 'no row until somebody attests'); w.attest(b, r.id, COIN); w.mine(); assert.deepEqual(top(w, 'daily'), [[r.id, COIN]]); assert.deepEqual(top(w, 'daily', e), [[r.id, 2n * COIN]], 'the old epoch keeps its result'); assert.equal(w.chain.state.get('s|' + r.id).weight, 3n * COIN);
});

test('a ranking keeps the 25 heaviest, and one that fell off can come back', () => {
  const P2 = { ...P, epochLen: 1_000 }, w = world({ P: P2 }), keys = Array.from({ length: 30 }, (_, i) => curve('k' + i)), rich = curve('rich'); w.mine(40); w.fund([...keys, rich], 10n * COIN);
  const ids = keys.map((k, i) => w.propose(k, 'crowd', 'r' + i).id); w.mine(); const list = () => w.chain.state.get('t|0|crowd'); assert.equal(list().length, 25);
  const listed = new Set(list().map((e) => e[0])), off = ids.filter((id) => !listed.has(id)); assert.equal(off.length, 5); w.attest(rich, off[0], COIN); w.mine(); assert.equal(list()[0][0], off[0]); assert.equal(list().length, 25);
  keys.slice(0, 26).forEach((k, i) => w.attest(k, ids[i], COIN + BigInt(i + 1) * 1_000_000n)); w.mine(); const now = list(); assert.equal(now.length, 25); assert.ok(now.every((e, i) => i === 0 || e[1] <= now[i - 1][1]), 'heaviest first');
  // the stored list is what sorting every weight of the epoch from scratch gives
  const all = [...w.chain.state.m].filter(([k]) => k.startsWith('w|0|crowd|')).map(([k, v]) => [k.split('|')[3], v, w.chain.state.get('r|' + k.split('|')[3]).n]).sort((p, q) => (p[1] === q[1] ? p[2] - q[2] : p[1] > q[1] ? -1 : 1)).slice(0, 25); assert.deepEqual(now, all);
});

test('topics do not mix', () => {
  const w = world(), [a, b] = ['a', 'b'].map(curve); w.mine(5); w.fund([a, b]); w.propose(a, 'one', 'x'); w.propose(b, 'one/two', 'y'); w.mine(); assert.equal(top(w, 'one').length, 1); assert.equal(top(w, 'one/two').length, 1); assert.deepEqual([...w.chain.topics.keys()].sort(), ['one', 'one/two']); assert.equal(w.chain.state.get('d|one').records, 1);
});
