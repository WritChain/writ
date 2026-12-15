import { createHash } from 'node:crypto';
import { Chain } from '../node/chain.js';
import { Pool } from '../node/pool.js';
import { assemble, finish } from '../node/assemble.js';
import { REGTEST } from '../lib/params.js';
import { curveKey, hashKey } from '../lib/keys.js';
import { headerId, meetsTarget, NONCE_AT } from '../lib/header.js';
import { draftTx, signDraft } from '../lib/wallet.js';
import { Files } from '../node/files.js';
import { Views } from '../node/views.js';
import { createApi } from '../node/api.js';

export const P = REGTEST, COIN = 100_000_000n;
export const seed = (s, n = 32) => { let out = Buffer.alloc(0); for (let i = 0; out.length < n; i++) out = Buffer.concat([out, createHash('sha256').update(s + i).digest()]); return new Uint8Array(out.subarray(0, n)); };
export const curve = (name) => curveKey(seed(name));
let cached = {}; export const hashed = (name) => (cached[name] ??= hashKey(seed(name, 48)));        // these take a moment to make
export const hashOf = (s) => createHash('sha256').update(s).digest('hex');

export function solve(template) {
  const head = Uint8Array.from(template.head), nonce = new Uint8Array(8), view = new DataView(nonce.buffer);
  for (let n = 0; ; n++) { view.setUint32(4, n); head.set(nonce, NONCE_AT); if (meetsTarget(headerId(head), template.bits)) return finish(template, nonce); }
}
// A chain in memory whose clock the test moves, with a pool and a way to make blocks.
export function world(opts = {}) {
  let t = P.genesis.time + 10; const chain = new Chain(opts.P ?? P, { now: () => t, ...opts }).open(), pool = new Pool(chain), miner = curve(opts.miner ?? 'miner');
  const w = {
    chain, pool, miner, tick: (s) => (t += s), get time() { return t; },
    mine(n = 1, to = miner.h20) { let node; for (let i = 0; i < n; i++) { t += 1; node = chain.addBlock(solve(assemble(chain, pool, to))); } return node; },
    raw(to = miner.h20) { t += 1; return solve(assemble(chain, pool, to)); },
    coins: (k) => pool.coinsOf(k.h20),
    balance: (k) => pool.coinsOf(k.h20).reduce((n, c) => n + c.value, 0n),
    build: (key, o) => signDraft(chain.P, draftTx(chain.P, { coins: pool.coinsOf(o.from ?? key.h20), from: key.h20, scheme: key.scheme, height: chain.height, ...o }), key),
    send(key, o) { const tx = w.build(key, o); pool.add(tx); return tx; },
    propose: (key, topic, text, o = {}) => w.send(key, { app: { type: 'propose', topic, text, hash: o.hash ?? hashOf(text), expires: o.expires ?? 1_000 }, ...o.tx }),
    attest: (key, record, weight, o = {}) => w.send(key, { app: { type: 'attest', record, score: o.score ?? 1, confidence: o.confidence ?? 100 }, fee: weight }),
    fund(keys, each = 5n * COIN) { while (w.coins(miner).filter((c) => !c.mined || chain.height + 1 - c.height >= chain.P.maturity).reduce((n, c) => n + c.value, 0n) < each * BigInt(keys.length) + COIN) w.mine(); w.send(miner, { pay: keys.map((k) => ({ to: k.h20, value: each })) }); w.mine(); },
  };
  return w;
}

// A node's API without the network around it: the same routes, called directly.
export function served(w) {
  const none = { synced: true, ready: [], book: new Map(), list: () => [], relay() {} }, files = new Files({ chain: w.chain }), hidden = new Set(), node = { P: w.chain.P, chain: w.chain, pool: w.pool, peers: none, files, hidden, version: 'test', started: Date.now(), heard() {}, token: null }; node.views = new Views({ chain: w.chain, pool: w.pool, files, hidden });
  const api = createApi(node), ask = async (route, body) => {
    const u = new URL('http://x/' + route), m = api.match(body === undefined ? 'GET' : 'POST', u.pathname.slice(1).split('/').map(decodeURIComponent), Object.fromEntries(u.searchParams)); if (!m || m.allow) throw new Error('no such route: ' + route); ask.calls.push(route);
    const r = await m.run(body instanceof Uint8Array ? Buffer.from(body) : body ?? {}, { ip: 'test' }); return r?.raw ? new Uint8Array(r.raw) : JSON.parse(JSON.stringify(r, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
  }; ask.calls = []; return { ask, node };
}
