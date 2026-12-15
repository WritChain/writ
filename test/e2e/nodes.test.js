import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path';
import { connect, coins } from '../../lib/sdk.js'; import { decodeTx, sealTx, makeCoinbase } from '../../lib/tx.js'; import { decodeBlock, encodeBlock, rootsOf } from '../../lib/block.js'; import { encodeHeader, headerId, meetsTarget } from '../../lib/header.js'; import { hex, unhex, Writer } from '../../lib/bytes.js';
import { draftTx, signDraft } from '../../lib/wallet.js'; import { node, person, until, folder, sleep, P, COIN } from './kit.js';

const same = (a, b) => until('both nodes to agree', async () => { const [x, y] = await Promise.all([a.tip(), b.tip()]); return x.id === y.id && x; });
const state = async (n) => (await n.get('state')).fingerprint;

test('two nodes: the second catches up, transactions and blocks travel both ways, and both hold the same state', async (t) => {
  const a = await node(t, 8391), me = person('me'), you = person('you'); await a.mine(me.address, 1_500); const b = await node(t, 8392, { peers: [8391] }); await same(a, b); assert.equal((await b.get('health')).height, 1_500); assert.equal(await state(a), await state(b));
  const A = await connect({ node: a.base, network: 'regtest', store: null }), B = await connect({ node: b.base, network: 'regtest', store: null });
  const sent = await B.send(me, you.address, '3.5'); await until('the payment to reach the other node', async () => (await a.get('pool')).items.some((x) => x.id === sent.id)); await a.mine(me.address); await same(a, b); assert.equal((await b.get(`address/${you.address}`)).balance, '350000000');
  const r = await A.write(you, 'two/nodes', 'written on the first, read on the second'); await until('the record to reach the second node', async () => (await b.get('pool')).count === 1); await b.mine(me.address); await same(a, b); const [x] = await B.read('two/nodes'); assert.equal(x.id, r.id); assert.equal(x.by, you.address); assert.equal(await state(a), await state(b));
  const [pa, pb] = [await a.get('peers'), await b.get('peers')]; assert.equal(pa.peers.length, 1); assert.equal(pb.peers.length, 1); assert.equal(pb.peers[0].direction, 'out'); assert.equal((await a.get('p2p')).incoming, 1);
});

test('two branches: when the nodes meet, the one with less work gives way and its transactions wait again', async (t) => {
  const me = person('me'), other = person('other'), da = folder(t), db = folder(t); let a = await node(t, 8391, { dir: da }); await a.mine(me.address, 20); let b = await node(t, 8392, { dir: db, peers: [8391] }); await same(a, b); await b.stop(); b = await node(t, 8392, { dir: db });           // apart now
  const A = await connect({ node: a.base, network: 'regtest', store: null }), r = await A.write(me, 'lost/and/found', 'on the short branch'); await a.mine(me.address, 3); assert.equal((await a.get(`tx/${r.id}`)).height, 21); await b.mine(other.address, 6); const before = await a.tip(); assert.equal(before.height, 23);
  await b.stop(); b = await node(t, 8392, { dir: db, peers: [8391] }); const tip = await same(a, b); assert.equal(tip.height, 26); const now = await a.get(`tx/${r.id}`); assert.equal(now.waiting, true, 'its record waits again'); assert.equal(await state(a), await state(b)); assert.equal((await a.get(`block/${before.id}`)).main, false);
  await b.mine(other.address); await same(a, b); const back = await a.get(`tx/${r.id}`); assert.equal(back.waiting || back.height === 27, true); await a.mine(me.address); await same(a, b); assert.ok((await b.get(`record/${r.id}`)).depth >= 1); assert.equal(await state(a), await state(b));
});

test('a node comes back after a stop and after a crash with the same chain, and goes on from there', async (t) => {
  const dir = folder(t), me = person('me'); let a = await node(t, 8391, { dir }); await a.mine(me.address, 30); const A = await connect({ node: a.base, network: 'regtest', store: null }), r = await A.write(me, 'disk', 'still here'); await a.mine(me.address, 2); await A.attest(me, r.id, { weight: '0.4' }); await a.mine(me.address); const tip = await a.tip(), print = await state(a), mine = (await a.get('faucet')).address; await a.stop('SIGTERM');
  a = await node(t, 8391, { dir }); assert.deepEqual(await a.tip(), tip); assert.equal(await state(a), print); assert.equal((await a.get('faucet')).address, mine, 'it keeps its own key'); await a.mine(me.address, 5); const last = await a.tip(), p2 = await state(a); await a.stop('SIGKILL');
  a = await node(t, 8391, { dir }); assert.deepEqual(await a.tip(), last); assert.equal(await state(a), p2); await a.stop('SIGKILL'); const file = path.join(dir, 'writ-regtest.blocks'); fs.appendFileSync(file, Buffer.from('57520100000000', 'hex'));      // a write the crash cut short
  a = await node(t, 8391, { dir }); assert.deepEqual(await a.tip(), last); assert.match(a.out.join(''), /damaged bytes/); await a.mine(me.address); assert.equal((await a.tip()).height, last.height + 1); assert.equal((await a.get(`record/${r.id}`)).weight, '40000000');
});

test('three nodes in a line pass blocks on, and a node learns of peers it was never told about', async (t) => {
  const me = person('me'), a = await node(t, 8391), b = await node(t, 8392, { peers: [8391] }), c = await node(t, 8393, { peers: [8392] }); await until('the line to form', async () => (await b.get('peers')).peers.length >= 2); await a.mine(me.address, 5); await same(a, c); await c.mine(me.address, 2); await same(a, c); await same(a, b);
  await until('the ends to find each other', async () => (await a.get('peers')).peers.length === 2 && (await c.get('peers')).peers.length === 2, 40_000); for (const n of [a, b, c]) assert.equal(new Set((await n.get('peers')).peers.map((p) => p.address)).size, 2, 'one line between two nodes');
});

test('a peer that sends nonsense is cut off and the node carries on', async (t) => {
  const a = await node(t, 8391), me = person('me'); await a.mine(me.address, 8); const open = () => new Promise((ok, no) => { const ws = new WebSocket('ws://127.0.0.1:8391/p2p'); ws.binaryType = 'arraybuffer'; ws.onopen = () => ok(ws); ws.onerror = () => no(new Error('refused')); }), closed = (ws) => new Promise((ok) => { if (ws.readyState === 3) ok(); ws.onclose = ok; });
  const ws = await open(); ws.send(new Uint8Array(200).fill(7)); await closed(ws); await assert.rejects(open(), /refused/, 'and stays out for a while'); assert.equal((await a.get('health')).height, 8); await a.mine(me.address); assert.equal((await a.tip()).height, 9);
});

test('a forged block and a forged transaction are refused over the wire', async (t) => {
  const a = await node(t, 8391), me = person('me'); await a.mine(me.address, 10); const A = await connect({ node: a.base, network: 'regtest', store: null }), r = await A.write(me, 'forge', 'mine'), raw = (await a.call(`tx/${r.id}/raw`)).body, tx = decodeTx(P, raw); await a.mine(me.address, 1);
  const bent = raw.slice(); bent[bent.length - 1] ^= 1; const x = await a.call('submit', bent); assert.equal(x.status, 422); const fake = sealTx(P, { ...tx, inputs: [{ tx: (await a.get(`block/5`)).txs[0].id, out: 0 }], app: { ...tx.app, text: 'not mine' } }), y = await a.call('submit', { tx: hex(fake.raw) }); assert.equal(y.status, 422); assert.match(y.body.error, /signature does not verify|do not balance|exceed|larger/);
  // blocks with honest work but a false body: too large a reward, a signature that does not hold, a body that is not the one the header names
  const build = async (edit) => { const b = decodeBlock(P, unhex((await a.get(`template?to=${me.address}`)).block)), txs = edit(b.txs), head = { ...b.header, root: rootsOf(txs).root }; for (let i = 0; ; i++) { const nonce = new Uint8Array(8); nonce[7] = i; nonce[6] = i >> 8; const h = encodeHeader({ ...head, nonce }); if (meetsTarget(headerId(h), head.bits)) return encodeBlock(h, txs); } };
  const no = async (raw, why) => { const z = await a.call('block', raw); assert.equal(z.status, 422, JSON.stringify(z.body)); assert.match(z.body.error, why); assert.equal((await a.tip()).height, 11); };
  await no(await build(([cb]) => [makeCoinbase(P, { height: cb.height, to: me.h20, value: cb.outputs[0].value + 1n })]), /are due/); const pay = await A.send(me, person('you').address, '1'); await no(await build(([cb, p]) => [cb, sealTx(P, { ...p, sigs: [{ ...p.sigs[0], sig: p.sigs[0].sig.map((v, i) => (i === 9 ? v ^ 1 : v)) }] })]), /signature does not verify/);
  const good = await build((txs) => txs), torn = good.slice(); torn[torn.length - 5] ^= 1; await no(torn, /does not match its header/); const ok = await a.post('block', good); assert.equal(ok.height, 12); assert.equal((await a.get(`tx/${pay.id}`)).height, 12); assert.equal(coins(COIN), '1');
});

test('a copy of a transaction with a spoiled signature does not stop the real one from travelling', async (t) => {
  const a = await node(t, 8391), me = person('me'), you = person('you'); await a.mine(me.address, 10); const b = await node(t, 8392, { peers: [8391] }); await same(a, b);
  const tip = await b.tip(), coinsNow = (await a.get(`coins/${me.address}`)).coins.map((c) => ({ ...c, value: BigInt(c.value) })), draft = draftTx(P, { coins: coinsNow, from: me.h20, scheme: me.scheme, height: tip.height, pay: [{ to: you.h20, value: 2n * COIN }] }), real = signDraft(P, draft, me.key);
  const spoiled = real.raw.slice(); spoiled[spoiled.length - 1] ^= 1; assert.equal(decodeTx(P, spoiled).id, real.id, 'the id does not cover the signature');
  // a stranger greets the second node like a peer and hands it the spoiled copy first
  const ws = await new Promise((ok, no) => { const s = new WebSocket('ws://127.0.0.1:8392/p2p'); s.binaryType = 'arraybuffer'; s.onopen = () => ok(s); s.onerror = () => no(new Error('refused')); }), say = (type, body) => { const m = new Uint8Array(5 + body.length); m.set(P.magic); m[4] = type; m.set(body, 5); ws.send(m); };
  say(1, new Writer().u32(1).raw(P.idHash).raw(unhex((await b.get('block/0')).id)).u32(0).raw(new Uint8Array(32)).raw(new Uint8Array(8).fill(9)).str('stranger').str('').done()); await sleep(300); say(8, spoiled);
  await until('the node to refuse the copy', async () => (await b.get('peers')).peers.length === 2 && !(await b.get('pool')).items.length); await sleep(500); assert.equal((await b.get('pool')).count, 0);
  // the real one reaches the first node and is passed on as an id: the second node still asks for it
  assert.equal((await a.post('submit', { tx: hex(real.raw) })).id, real.id); await until('the real transaction to reach the second node', async () => (await b.get('pool')).items.some((x) => x.id === real.id), 10_000); ws.close();
  await b.mine(me.address); await same(a, b); assert.equal((await a.get(`address/${you.address}`)).balance, String(2n * COIN));
});
