import test from 'node:test'; import assert from 'node:assert/strict';
import { LightClient, CheckError } from '../../lib/light.js';
import { decodeHeader, encodeHeader, headerId, meetsTarget, nextBits, workOf, NONCE_AT } from '../../lib/header.js';
import { unhex, hex } from '../../lib/bytes.js';
import { bodyBytes } from '../../lib/tx.js';
import { world, served, curve, hashed, hashOf, P, COIN } from '../helpers.js';

// A network whose difficulty really moves, so that the client has something to work out.
const Moving = { ...P, retarget: true, lwmaWindow: 45, blockTime: 4, startBits: 0x2000ffff, powLimit: 0x207fffff };
const client = (w, ask, o = {}) => new LightClient(w.chain.P, { ask, now: () => w.time, ...o });
const memory = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), m }; };
const fails = (p, why) => assert.rejects(p, (e) => e instanceof CheckError && why.test(e.message), why);
function busy(o = {}) { const w = world(o), a = curve('a'), b = curve('b'); w.mine(5); w.fund([a, b], 20n * COIN); return { w, a, b }; }

test('a client checks every header from block 0 and ends where the node is', async () => {
  const w = world({ P: Moving }); for (let i = 0; i < 160; i++) { w.tick((i * i * 7) % 11); w.mine(); } const { ask } = served(w), c = client(w, ask); const bits = new Set(w.chain.main.map((n) => n.bits)); assert.ok(bits.size > 40, `the difficulty moved ${bits.size} times`);
  const tip = await c.sync(); assert.equal(tip.height, 160); assert.equal(tip.id, w.chain.tip.id); w.mine(3); await c.sync(); assert.equal(c.tip.height, 163); assert.ok(ask.calls.filter((x) => x.startsWith('headers')).length <= 4);
});

test('a record is proven from any block, new or old, and the client names who wrote it and what it weighs', async () => {
  const { w, a, b } = busy(), r = w.propose(a, 'proof', 'an old record'); w.mine(); const t = w.attest(b, r.id, 2n * COIN, { score: 7, confidence: 80 }); w.mine(40); const { ask } = served(w), c = client(w, ask); await c.sync();
  const v = c.verify(await ask(`proof/${r.id}`)); assert.equal(v.tx.app.text, 'an old record'); assert.equal(v.tx.from[0], a.h20); assert.equal(v.depth, 41); assert.equal(v.time, w.chain.main[v.height].time);
  const x = c.verify(await ask(`proof/${t.id}`)); assert.equal(x.tx.fee, 2n * COIN); assert.equal(x.tx.app.score, 7); const cb = c.verify(await ask(`proof/${w.chain.block(w.chain.tip).txs[0].id}`)); assert.equal(cb.depth, 1, 'the newest block needs no link');
});

test('a proof that was touched anywhere is refused', async () => {
  const { w, a } = busy(); const r = w.propose(a, 'proof', 'true words'), others = [w.send(w.miner, { pay: [{ to: a.h20, value: COIN }] })]; assert.ok(others); w.mine(9); const { ask } = served(w), c = client(w, ask); await c.sync(); const good = await ask(`proof/${r.id}`); c.verify(good); const no = (o, why) => assert.throws(() => c.verify({ ...good, ...o }), (e) => e instanceof CheckError && why.test(e.message), why);
  const tx = c.verify(good).tx; no({ body: hex(bodyBytes({ ...tx, app: { ...tx.app, text: 'false words' } })) }, /not in that block/); no({ body: hex(bodyBytes({ ...tx, from: [curve('someone else').h20] })) }, /not in that block/); no({ body: hex(bodyBytes({ ...tx, fee: tx.fee + 1n })) }, /not in that block/); no({ body: good.body.slice(2) }, /not a transaction/);
  no({ index: good.index === 0 ? 1 : 0 }, /not in that block/); no({ count: 99 }, /wrong length/); no({ path: good.path.map(() => hashOf('x')) }, /not in that block/); no({ sigRoot: hashOf('x') }, /not in that block/); no({ link: good.link.map(() => hashOf('x')) }, /not on the chain/); no({ link: good.link.slice(1) }, /wrong length/); no({ height: good.height + 1 }, /not on the chain|wrong length/); no({ at: good.at + 5 }, /has not checked/);
  // a block somebody made up around a false record, with honest work of its own but outside the chain
  const lie = encodeHeader({ ...decodeHeader(unhex(good.header)), time: decodeHeader(unhex(good.header)).time + 1 }); no({ header: hex(lie) }, /not on the chain/);
});

test('a node cannot pass off headers with too little work, broken links or false targets', async () => {
  const w = world({ P: Moving }); for (let i = 0; i < 60; i++) { w.tick(i % 3); w.mine(); } const { ask } = served(w), raw = await ask('headers/0/100?raw'), bend = (i, f) => async (route) => { if (!route.startsWith('headers')) return ask(route); const from = Number(route.split('/')[1]), b = raw.slice(from * 116); const k = (i - from) * 116; if (k >= 0) b.set(f(decodeHeader(b.slice(k, k + 116))), k); return b; };
  const weak = (h) => { for (let n = 0; ; n++) { const nonce = new Uint8Array(8); new DataView(nonce.buffer).setUint32(0, n); const x = encodeHeader({ ...h, nonce }); if (!meetsTarget(headerId(x), h.bits)) return x; } };
  await fails(client(w, bend(60, weak)).sync(), /does not meet the target/); await fails(client(w, bend(60, (h) => encodeHeader({ ...h, bits: 0x207fffff }))).sync(), /difficulty is not/); await fails(client(w, bend(30, (h) => encodeHeader({ ...h, prev: hashOf('x') }))).sync(), /do not link up/); await fails(client(w, bend(30, (h) => encodeHeader({ ...h, time: h.time - 500 }))).sync(), /difficulty|target|median/);
  const solve = (h) => { for (let n = 0; ; n++) { const nonce = new Uint8Array(8); new DataView(nonce.buffer).setUint32(NONCE_AT - 104, n); const x = encodeHeader({ ...h, nonce }); if (meetsTarget(headerId(x), h.bits)) return x; } }; await fails(client(w, bend(60, (h) => solve({ ...h, history: hashOf('x') }))).sync(), /history root/);
  assert.equal(nextBits(Moving, w.chain.recent(w.chain.tip.prev), 59), w.chain.tip.bits);
});

test('the client follows a reorg to the branch with more work and refuses one with less', async () => {
  const a = world(), b = world(); a.mine(30); for (const n of a.chain.main.slice(1)) b.chain.addBlock(a.chain.rawBlock(n)); b.tick(a.time - b.time); a.mine(3); b.mine(5, curve('o').h20); const A = served(a), B = served(b); let at = A.ask; const c = new LightClient(P, { ask: (r) => at(r), now: () => b.time });
  await c.sync(); assert.equal(c.tip.id, a.chain.tip.id); at = B.ask; await c.sync(); assert.equal(c.tip.id, b.chain.tip.id); assert.equal(c.tip.height, 35); at = A.ask; await fails(c.sync(), /branch with less work/); assert.equal(c.tip.id, b.chain.tip.id, 'it keeps what it knew');
  const gone = a.chain.block(a.chain.tip).txs[0].id; const p = await A.ask(`proof/${gone}`); assert.throws(() => c.verify({ ...p, at: 33 }), /not on the chain/);
});
test('a node that is a few blocks behind is still good enough to ask', async () => { const a = world(), b = world(); a.mine(12); for (const n of a.chain.main.slice(1, 10)) b.chain.addBlock(a.chain.rawBlock(n)); const A = served(a), B = served(b); let at = A.ask; const c = new LightClient(P, { ask: (r) => at(r), now: () => a.time }); await c.sync(); at = B.ask; await c.sync(); assert.equal(c.tip.height, 12); assert.equal(c.common, 9); const id = b.chain.block(b.chain.main[4]).txs[0].id; assert.equal(c.verify(await B.ask(`proof/${id}?at=${c.common}`)).height, 4); });

test('what a browser keeps between visits is checked again and replaced when it is damaged', async () => {
  const w = world(), store = memory(); w.mine(700); const { ask } = served(w); await client(w, ask, { store }).sync(); assert.equal(store.m.size, 1); const key = [...store.m.keys()][0], kept = JSON.parse(store.m.get(key)); assert.ok(kept.base > 0 && store.m.get(key).length < 80_000, `${store.m.get(key).length} characters`);
  ask.calls.length = 0; w.mine(2); const again = client(w, ask, { store }); assert.equal(again.tip.height, 700); await again.sync(); assert.equal(again.tip.height, 702); const old = w.chain.block(w.chain.main[3]).txs[0].id; assert.equal(again.verify(await ask(`proof/${old}`)).depth, 700, 'blocks whose headers it let go can still be proven');
  for (const bad of ['{', JSON.stringify({ ...kept, peaks: kept.peaks.slice(1) }), JSON.stringify({ ...kept, heads: 'AAAA' + kept.heads.slice(4) }), JSON.stringify({ ...kept, v: 9 })]) { store.m.set(key, bad); const c = client(w, ask, { store }); assert.equal(c.tip.height, 0); await c.sync(); assert.equal(c.tip.id, w.chain.tip.id); }
});

test('far behind, the client jumps: it checks the newest headers in full and has their history proven', async () => {
  const w = world({ P: Moving }); w.mine(3); const { ask } = served(w), c = client(w, ask, { jump: 100, window: 60 }); await c.sync(); const orphan = { ...c.heads.at(-1), id: hashOf('orphan') }; c.heads.push(...Array.from({ length: 2 }, () => orphan)); for (let i = 0; i < 300; i++) { w.tick(i % 5); w.mine(); } const old = w.chain.block(w.chain.main[120]).txs[0].id; ask.calls.length = 0; await c.sync(); assert.equal(c.tip.id, w.chain.tip.id); assert.ok(c.jumped); assert.ok(c.heads.length < 120); assert.equal(c.verify(await ask(`proof/${old}`)).height, 120);
  const other = world({ P: Moving, miner: 'another' }); for (let i = 0; i < 500; i++) { other.tick(i % 5); other.mine(); } const O = served(other), first = client(w, ask, { jump: 100, window: 60 }); await first.sync(); first.ask = O.ask; first.now = () => other.time + 1e4; await fails(first.sync(), /does not contain block/);
  const fresh = client(w, ask, { jump: 100, window: 60, anchor: { height: 200, id: hashOf('not this') } }); await fails(fresh.sync(), /does not contain block 200/); const fine = client(w, ask, { jump: 100, window: 60, anchor: { height: 200, id: w.chain.main[200].id } }); await fine.sync(); assert.equal(fine.tip.height, 303); assert.ok(workOf(w.chain.tip.bits) > 1n);
});

test('a hash-based record is proven without its signature', async () => { const w = world(), q = hashed('q1'); w.mine(5); w.fund([q]); const r = w.propose(q, 'pq', 'small proof'); w.mine(2); const { ask } = served(w), c = client(w, ask); await c.sync(); const p = await ask(`proof/${r.id}`), bytes = JSON.stringify(p).length; assert.ok(bytes < 1_600, `${bytes} characters for a transaction of ${r.size} bytes`); assert.equal(c.verify(p).tx.from[0], q.h20); });
