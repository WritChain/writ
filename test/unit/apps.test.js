import test from 'node:test'; import assert from 'node:assert/strict';
import { weekOf, shift, parse, calls, closing, settle } from '../../lib/apps/calls.js';
import * as guestbook from '../../lib/apps/guestbook.js'; import * as pages from '../../lib/apps/pages.js'; import { manifest, proofOf, belongs, cleanPath, describe } from '../../lib/apps/files.js';
import { median, quote, entry, Clerk } from '../../node/clerk.js'; import { hashOf as sha, connect, toAddress } from '../../lib/sdk.js';
import { world, served, curve, hashOf, COIN } from '../helpers.js';

const at = (s) => Date.parse(s) / 1000, id = (s) => hashOf(s);

test('weeks follow ISO 8601, also around New Year', () => {
  for (const [day, name] of [['2026-12-14', '2026-w51'], ['2026-12-20', '2026-w51'], ['2026-12-21', '2026-w52'], ['2026-12-31', '2026-w53'], ['2027-01-03', '2026-w53'], ['2027-01-04', '2027-w01'], ['2024-12-30', '2025-w01'], ['2021-01-03', '2020-w53']]) assert.equal(weekOf(Date.parse(day)).name, name, day);
  const w = weekOf(Date.parse('2026-12-16T13:00Z')); assert.equal(new Date(w.opens).toISOString(), '2026-12-14T00:00:00.000Z'); assert.equal(new Date(w.closes).toISOString(), '2026-12-18T00:00:00.000Z'); assert.equal(new Date(w.settles).toISOString(), '2026-12-21T00:00:00.000Z'); assert.equal(w.settles, shift(w, 1).opens, 'a week is settled the moment the next one opens'); assert.equal(shift(w, 1).name, '2026-w52'); assert.equal(shift(w, 3).name, '2027-w01'); assert.equal(shift(w, -1).name, '2026-w50');
});

test('calls: the last one in time counts, late ones do not, the closest wins', () => {
  const w = weekOf(Date.parse('2026-12-16')), r = (n, by, text, time) => ({ id: id('r' + n), number: n, topic: w.topic, by, text, height: n, time: at(time) });
  const list = [r(1, 'a', 'BTC 100000', '2026-12-14T10:00Z'), r(2, 'b', 'BTC 104000', '2026-12-15T10:00Z'), r(3, 'a', 'BTC 103000.50', '2026-12-16T10:00Z'), r(4, 'c', 'BTC 103500', '2026-12-18T00:00Z'), r(5, 'd', 'to the moon', '2026-12-15T10:00Z'), r(6, 'b', 'ETH 4000', '2026-12-15T11:00Z'), r(7, 'e', 'BTC 102000', '2026-12-17T23:59Z')], c = calls(w, [...list].reverse());
  assert.deepEqual(c.calls.map((x) => [x.by, x.coin, x.price]), [['b', 'BTC', 104000], ['a', 'BTC', 103000.5], ['b', 'ETH', 4000], ['e', 'BTC', 102000]]); assert.equal(c.late.length, 1);
  const feed = [{ id: id('f1'), by: 'feed', text: 'BTC-USD 103100.00 at 2026-12-21T00:00Z, median of coinbase, kraken' }, { id: id('f2'), by: 'feed', text: 'BTC-USD 99000.00 at 2026-12-20T00:00Z, median of coinbase, kraken' }, { id: id('f0'), by: 'liar', text: 'BTC-USD 1.00 at 2026-12-21T00:00Z, median of me' }], end = closing(w, 'BTC', feed, 'feed'); assert.equal(end.price, 103100); assert.equal(closing(w, 'ETH', feed, 'feed'), null); assert.equal(closing(w, 'BTC', feed, 'nobody'), null); assert.deepEqual(settle(c.calls, 'BTC', end.price).map((x) => x.by), ['a', 'b', 'e']);
  for (const bad of ['BTC', 'btc 100', 'BTC 0', 'BTC 1e5', 'BTC 100 usd', 'DOGE 1', 'BTC  5', null]) assert.equal(parse(bad), null, String(bad));
});

test('the guestbook threads replies under what they answer', () => { const r = (n, text, h) => ({ id: id('g' + n), topic: 'guestbook', text, height: h }), a = r(1, 'first', 5), b = r(2, guestbook.reply(a, 'answer two'), 8), c = r(3, guestbook.reply(a, 'answer one'), 7), d = r(4, '>ffffffff to nobody', 9), book = guestbook.read([d, b, c, a, { ...a, id: id('x'), topic: 'other' }]); assert.deepEqual(book.map((e) => e.text), ['>ffffffff to nobody', 'first']); assert.deepEqual(book[1].replies.map((e) => e.words), ['answer one', 'answer two']); });

test('a name belongs to whoever took it first, and shows their newest version', () => {
  const r = (n, by, hash) => ({ id: id('p' + n), by, hash, text: 'v' + n, height: n, time: n }), p = pages.page([r(4, 'thief', id('evil')), r(3, 'owner', id('new')), r(2, 'thief', id('evil')), r(1, 'owner', id('old'))]); assert.equal(p.owner, 'owner'); assert.equal(p.hash, id('new')); assert.equal(p.versions.length, 2); assert.equal(pages.page([]), null); assert.equal(pages.page([{ ...r(1, 'a', id('x')), height: null }]), null, 'a waiting record owns nothing yet');
  for (const n of ['a', 'my-page', '0x', 'a'.repeat(40)]) assert.ok(pages.nameOk(n)); for (const n of ['', '-a', 'a-', 'A', 'a b', 'a/b', 'a'.repeat(41)]) assert.ok(!pages.nameOk(n), n); const e = new TextEncoder(); assert.equal(pages.kindOf(e.encode('<!doctype html><p>x')), 'text/html'); assert.equal(pages.kindOf(e.encode('# notes')), 'text/plain'); assert.equal(pages.kindOf(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1)), 'image/png'); assert.equal(pages.kindOf(Uint8Array.of(0xff, 0xfe, 0)), 'application/octet-stream');
});

test('a folder has one hash whatever order its files come in, and proves its files one by one', () => {
  const f = ['b.txt', 'a/z.csv', 'a/b.csv', 'ü.md'].map((path) => ({ path, size: path.length, hash: hashOf(path) })), m = manifest(f), again = manifest([...f].reverse().map((x) => ({ ...x, path: './' + x.path.replace(/\//g, '\\') }))); assert.equal(m.root, again.root); for (const x of f) assert.ok(belongs(proofOf(m, x.path), m.root)); const p = proofOf(m, 'b.txt'); assert.ok(!belongs({ ...p, file: { ...p.file, hash: hashOf('other') } }, m.root)); assert.ok(!belongs({ ...p, file: { ...p.file, path: 'c.txt' } }, m.root));
  assert.notEqual(manifest(f.slice(1)).root, m.root); assert.throws(() => manifest([f[0], f[0]]), /two files/); assert.throws(() => manifest([]), /no file/); assert.throws(() => cleanPath('../x')); assert.equal(describe('set', 4, 2048), 'set, 4 files, 2.0 KB'); assert.equal(manifest([f[0]]).count, 1);
});

test('the price clerk takes the middle of what agrees, once an hour, and writes nothing when sources disagree', async () => {
  assert.equal(median([3, 1, 2]), 2); assert.equal(median([1, 2, 3, 4]), 2.5); const says = (o) => async (u) => { const [name, v] = Object.entries(o).find(([k]) => u.includes(k)) ?? []; if (v === undefined) throw new Error('down'); return { ok: true, json: async () => (name === 'kraken' ? { result: { X: { c: [String(v)] } } } : name === 'coinbase' ? { price: String(v) } : { last: String(v) }) }; };
  assert.deepEqual(await quote('BTC', { get: says({ coinbase: 100, kraken: 101, bitstamp: 100.5, gemini: 900 }) }), { price: 100.5, sources: { bitstamp: 100.5, coinbase: 100, kraken: 101 } }); assert.equal(await quote('BTC', { get: says({ coinbase: 100 }) }), null); assert.equal(await quote('BTC', { get: says({ coinbase: 100, kraken: 200 }) }), null);
  const e = entry('BTC', Date.parse('2026-12-20T00:00Z'), { price: 103100, sources: { a: 1, b: 2 } }); assert.equal(e.text, 'BTC-USD 103100.00 at 2026-12-20T00:00Z, median of a, b'); assert.equal(e.hash, sha(e.detail)); assert.equal(e.topic, 'feed/btc-usd');
  const w = world(), key = curve('clerk'); w.mine(6, key.h20); w.mine(5); const clerk = new Clerk({ chain: w.chain, pool: w.pool, key, send: (tx) => w.pool.add(tx), get: says({ coinbase: 100, kraken: 101, bitstamp: 100.5 }) }), now = Date.parse('2026-12-14T10:02Z'); await clerk.tick(now + 900_000); assert.equal(w.pool.size, 0, 'too late for this hour'); await clerk.tick(now); assert.equal(w.pool.size, 2); w.mine(); await clerk.tick(now + 60_000); assert.equal(w.pool.size, 0); clerk.last.clear(); await clerk.tick(now + 60_000); assert.equal(w.pool.size, 0, 'a restarted clerk reads the chain first'); await clerk.tick(now + 3_600_000); assert.equal(w.pool.size, 2); clerk.stop(); assert.match(w.chain.state.get('r|' + w.chain.records[0]).text, /^BTC-USD 100\.50 at 2026-12-14T10:00Z/);
});

test('writing a hundred records into somebody\'s name does not take it from them', async () => {
  const w = world(), { ask } = served(w), [owner, thief] = [curve('page-owner'), curve('page-thief')]; w.fund([owner, thief], 60n * COIN);
  w.propose(owner, 'page/shop', 'My shop', { hash: id('v1') }); w.mine(); for (let i = 0; i < 100; i++) { w.propose(thief, 'page/shop', 'Mine now ' + i, { hash: id('evil' + i) }); if (i % 20 === 19) w.mine(); } w.propose(owner, 'page/shop', 'My shop, new season', { hash: id('v2') }); w.mine();
  const c = await connect({ network: 'regtest', store: null, fetch: async (u) => { const r = await ask(u.replace('/v1/', '')), b = r instanceof Uint8Array ? r : JSON.stringify(r); return new Response(b, { headers: { 'content-type': r instanceof Uint8Array ? 'application/octet-stream' : 'application/json' } }); } });
  const p = await pages.look(c, 'shop'), addr = toAddress(w.chain.P, owner.h20); assert.equal(p.owner, addr); assert.equal(p.hash, id('v2')); assert.equal(p.title, 'My shop, new season'); assert.equal(p.versions.length, 2); assert.equal(p.since, w.chain.main[w.chain.state.get('r|' + p.versions[1].id).height].time);
  assert.equal(await pages.look(c, 'free'), null); const one = await c.read('page/shop', { by: toAddress(w.chain.P, thief.h20), count: 50 }); assert.equal(one.length, 50); assert.ok(one.every((r) => r.by !== addr));
});

test('a feed that missed the closing hour settles the week with its next price, and not a day later', () => {
  const w = weekOf(Date.parse('2026-12-16T12:00:00Z')), rec = (n, at, price, by = 'feed') => ({ id: id('late' + n), by, number: n, text: `BTC-USD ${price}.00 at ${at}, median of coinbase, kraken` }), before = rec(1, '2026-12-20T23:00Z', 90000), two = rec(2, '2026-12-21T02:00Z', 91000), three = rec(3, '2026-12-21T03:00Z', 92000), twice = rec(4, '2026-12-21T02:00Z', 95000), late = rec(5, '2026-12-22T00:00Z', 96000);
  assert.equal(closing(w, 'BTC', [before], 'feed'), null); assert.equal(closing(w, 'BTC', [late, before], 'feed'), null); for (const order of [[before, two, three, twice, late], [late, twice, three, two, before]]) assert.equal(closing(w, 'BTC', order, 'feed').record, two.id);
  assert.equal(closing(w, 'BTC', [rec(6, '2026-12-21T00:00Z', 1, 'liar'), three], 'feed').price, 92000); assert.equal(closing(w, 'BTC', [{ id: id('x'), by: 'feed', text: 'BTC-USD 1.00 at 2026-99-99T00:00Z, median of x' }], 'feed'), null);
});
