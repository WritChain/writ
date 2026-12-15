// The HTTP API, under /v1. Reading is free and open to every origin; whatever is written is checked by the same rules as a block's content.
import { hex, unhex, isHash, concat } from '../lib/bytes.js';
import { fromAddress, SCHEME } from '../lib/address.js';
import { decodeTx, decodeBody, bodyBytes, signatureBytes, KEY_TOPIC, KEY_TEXT } from '../lib/tx.js';
import { draftTx } from '../lib/wallet.js';
import { RuleError, topicOk, textOk } from '../lib/rules.js';
import { HEADER_BYTES } from '../lib/header.js';
import { encodeBlock } from '../lib/block.js';
import { PUB_BYTES, SIG_BYTES } from '../lib/keys.js';
import { assemble, finish } from './assemble.js';
import { Files, MAX_FILE } from './files.js';

export class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = (m) => new ApiError(400, m), missing = (m) => new ApiError(404, m);
const raw = (bytes, type = 'application/octet-stream') => ({ raw: bytes, type });

export function createApi(node) {
  const { chain, pool, peers, files, views, P } = node, routes = [], jobs = new Map(), add = (method, pattern, cost, run) => routes.push({ method, parts: pattern.split('/'), cost, run });
  const get = (pattern, run, cost = 1) => add('GET', pattern, cost, run), post = (pattern, run, cost = 5) => add('POST', pattern, cost, run);
  const int = (v, d, min, max, what) => { if (v === undefined || v === null || v === '') return d; const n = Number(v); if (!Number.isSafeInteger(n) || n < min) throw bad(`${what} is not a number this accepts`); return Math.min(n, max); };
  const address = (v) => { try { return fromAddress(P, v ?? ''); } catch (e) { throw bad(e.message); } };
  const hash = (v, what = 'id') => { const s = String(v ?? '').toLowerCase(); if (!isHash(s)) throw bad(`${what} must be 64 hex characters`); return s; };
  const topic = (q) => { const t = q.name ?? ''; if (!topicOk(P, t)) throw bad('name must be a topic: 1 to 128 bytes of a-z 0-9 . _ : / - that start with a letter or a digit'); return t; };
  const amount = (v, what) => { if (!/^\d{1,20}$/.test(String(v ?? ''))) throw bad(`${what} must be a whole number of units`); return BigInt(v); };
  const block = (ref) => { const n = /^\d{1,9}$/.test(ref) ? chain.main[Number(ref)] : chain.nodes.get(hash(ref, 'block')); if (!n || !n.body) throw missing('this node does not know that block'); return n; };
  // Walks a list of ids from the newest back. `before` is a place in the list, as the previous page named it.
  const page = (list, q, show, max = 100) => { const n = int(q.count, 25, 1, max, 'count'), items = []; let i = int(q.before, list.length, 0, list.length, 'before'), steps = 0; while (i > 0 && items.length < n && steps++ < 20_000) { const x = show(list[--i]); if (x) items.push(x); } return { items, next: i > 0 ? i : null, total: list.length }; };
  const you = (all, h20, text) => { const i = all.findIndex(([a]) => a === h20); return { address: text, blocks: i < 0 ? 0 : all[i][1], place: i < 0 ? null : i + 1 }; };
  const waiting = (want) => [...pool.txs.values()].filter((e) => e.tx.app?.type === want).map((e) => (want === 'propose' ? views.record(e.tx.id, pool.view) : views.attestation(e.tx.id, pool.view))).filter(Boolean).reverse();

  // ---------- the node ----------
  get('health', () => { const age = Math.max(0, chain.now() - chain.tip.time); return { ok: true, network: P.id, height: chain.height, synced: peers.synced, age }; });
  get('node', () => ({ software: 'writ', version: node.version, network: P.id, genesis: chain.genesis.id, tip: views.tip(), synced: peers.synced, peers: peers.ready.length, waiting: pool.size, uptime: Math.round((Date.now() - node.started) / 1000), mining: !!node.miner, hashrate: Math.round(node.miner?.rate ?? 0), address: node.key ? views.addr(node.key.h20) : null, clerk: node.clerk ? views.addr(node.clerk.key.h20) : null, files: { count: files.sizes.size, bytes: files.total }, token: node.token }));
  get('peers', () => ({ peers: peers.list() }));
  get('p2p', () => ({ protocol: 1, transport: 'websocket', path: '/p2p', magic: hex(P.magic), url: peers.url || null, incoming: peers.ready.filter((p) => !p.out).length, outgoing: peers.ready.filter((p) => p.out).length, known: peers.book.size }));
  get('metrics', () => raw(Buffer.from(metrics()), 'text/plain; version=0.0.4'));
  get('pulse', () => { const age = Math.max(0, chain.now() - chain.tip.time), recent = chain.main.slice(-20).map((n) => n.time), healthy = age < P.blockTime * 20; return { healthy, synced: peers.synced, height: chain.height, age, target: P.blockTime, average: recent.length > 2 ? (recent.at(-1) - recent[0]) / (recent.length - 1) : null, peers: peers.ready.length }; });
  get('tip', () => views.tip());
  get('stats', () => views.stats());
  get('rules', () => views.rules());
  get('miners', (q) => { const n = int(q.count, 20, 1, 100, 'count'), all = [...chain.miners].sort((a, b) => b[1] - a[1]); return { miners: all.length, blocks: chain.height, items: all.slice(0, n).map(([a, blocks], i) => ({ place: i + 1, address: views.addr(a), blocks })), you: q.address ? you(all, address(q.address), q.address) : null }; }, 3);
  get('state', () => ({ height: chain.height, id: chain.tip.id, fingerprint: chain.state.fingerprint() }), 50);

  // ---------- blocks and headers ----------
  get('headers/:from/:count', (q) => { const from = int(q.from, 0, 0, 1e9, 'from'), list = chain.main.slice(from, from + int(q.count, 100, 1, 2_000, 'count')); if ('raw' in q) { const out = new Uint8Array(list.length * HEADER_BYTES); list.forEach((n, i) => out.set(n.head, i * HEADER_BYTES)); return raw(out); } return { from, headers: list.map((n) => ({ height: n.h, id: n.id, header: hex(n.head) })), tip: chain.height }; }, 3);
  get('peaks/:size', (q) => { const size = int(q.size, 0, 1, chain.main.length, 'size'); return { size, peaks: chain.tree.peaks(size).map(hex) }; });
  get('path/:index/:size', (q) => { const size = int(q.size, 0, 1, chain.main.length, 'size'), index = int(q.index, 0, 0, size - 1, 'index'); return { index, size, id: chain.main[index].id, path: chain.tree.path(index, size) }; });
  get('blocks', (q) => { const n = int(q.count, 20, 1, 100, 'count'), top = int(q.before, chain.main.length, 0, chain.main.length, 'before'), items = []; for (let h = top - 1; h >= 0 && items.length < n; h--) items.push(views.block(chain.main[h])); return { items, next: top - n > 0 ? top - n : null, total: chain.main.length }; }, 3);
  get('block/:ref', (q) => views.block(block(q.ref), true), 2);
  get('block/:ref/raw', (q) => raw(chain.rawBlock(block(q.ref))), 2);

  // ---------- transactions ----------
  get('tx/:id', (q) => { const t = views.tx(hash(q.id)); if (!t) throw missing('this node does not know that transaction'); return t; }, 2);
  get('tx/:id/raw', (q) => { const f = views.find(hash(q.id)); if (!f) throw missing('this node does not know that transaction'); return raw(f.tx.raw); });
  get('proof/:id', (q) => { const p = views.proof(hash(q.id), int(q.at, chain.height, 0, 1e9, 'at')); if (!p) throw missing('no such transaction at or below that block'); return p; }, 2);
  get('pool', () => ({ count: pool.size, bytes: pool.bytes, items: [...pool.txs.values()].slice(-100).reverse().map((e) => ({ ...views.brief(e.tx, null), seconds: Math.round((Date.now() - e.at) / 1000) })) }), 2);
  get('pool/ids', () => ({ ids: [...pool.txs.keys()] }));
  post('submit', (q, body) => {
    let bytes; if (Buffer.isBuffer(body)) bytes = new Uint8Array(body);
    else if (body.body) { const scheme = typeof body.scheme === 'number' ? body.scheme : { 'slh-dsa-sha2-128s': SCHEME.HASH, secp256k1: SCHEME.CURVE }[body.scheme]; if (!PUB_BYTES[scheme]) throw bad('scheme must be slh-dsa-sha2-128s or secp256k1'); let pub, sig; try { pub = unhex(body.key); sig = unhex(body.signature); bytes = concat(unhex(body.body), signatureBytes({ scheme, pub, sig })); } catch { throw bad('body, key and signature must be hex'); } if (pub.length !== PUB_BYTES[scheme] || sig.length !== SIG_BYTES[scheme]) throw bad('key or signature has the wrong length'); }
    else try { bytes = unhex(body.tx); } catch { throw bad('send the transaction as bytes, or as { "tx": "hex" }'); }
    let tx; try { tx = decodeTx(P, bytes); } catch (e) { throw bad('this is not a transaction: ' + e.message); }
    const fresh = !pool.has(tx.id), e = pool.add(tx); if (fresh) { peers.relay(tx.id); node.heard(tx); } return { id: tx.id, fee: e.fee, size: tx.size, waiting: pool.size };
  }, 10);

  // ---------- drafts: the node does the counting, the key stays where it is ----------
  const draft = (body, app, pay = []) => {
    const from = address(body.from), bound = chain.state.get('k|' + from), scheme = bound ? SCHEME.HASH : body.scheme === 'secp256k1' ? SCHEME.CURVE : SCHEME.HASH, fee = body.fee === undefined ? 0n : amount(body.fee, 'fee'), lock = int(body.lock, 0, 0, 0xffffffff, 'lock');
    let d; try { d = draftTx(P, { coins: pool.coinsOf(from), from, scheme, app, pay, fee, lock, height: chain.height, all: !!body.all }); } catch (e) { throw new ApiError(409, e.message + (e.short ? ` (${e.short} units short)` : '')); }
    const bytes = bodyBytes(d.tx); return { id: d.id, body: hex(bytes), digest: hex(d.digest), fee: d.fee, scheme: scheme === SCHEME.HASH ? 'slh-dsa-sha2-128s' : 'secp256k1', sign: 'the 32-byte digest', send: { to: 'POST /v1/submit', fields: ['body', 'scheme', 'key', 'signature'] } };
  };
  post('draft/pay', (q, b) => draft(b, null, b.all ? [{ to: address(b.to) }] : [{ to: address(b.to), value: amount(b.value, 'value') }]));
  post('draft/propose', (q, b) => { if (!topicOk(P, b.topic)) throw bad('that is not a topic'); if (!textOk(P, b.text)) throw bad('text must be 1 to 512 bytes without control characters'); return draft(b, { type: 'propose', topic: b.topic, text: b.text, hash: b.hash ? hash(b.hash, 'hash') : Files.hash(Buffer.from(b.text)), expires: int(b.expires, views.epoch + 24 * 365, 0, 0xffffffff, 'expires') }); });
  post('draft/attest', (q, b) => draft({ ...b, fee: b.weight ?? b.fee }, { type: 'attest', record: hash(b.record, 'record'), score: Math.trunc(Number(b.score ?? 1)) | 0, confidence: int(b.confidence, 100, 0, 100, 'confidence') }));
  post('draft/key', (q, b) => draft(b, { type: 'propose', topic: KEY_TOPIC, text: KEY_TEXT, hash: hash(b.commitment, 'commitment'), expires: 0xffffffff }));

  // ---------- addresses ----------
  get('coins/:address', (q) => ({ address: q.address, height: chain.height, coins: views.coins(address(q.address)) }), 2);
  get('address/:address', (q) => views.address(address(q.address)), 2);
  get('address/:address/history', (q) => { const a = address(q.address), list = chain.history.get(a) ?? [], p = page(list, q, (id) => { const f = views.find(id); return f && views.brief(f.tx, f.node); }); return { ...p, waiting: [...pool.txs.values()].filter((e) => e.tx.from.includes(a) || e.tx.outputs.some((o) => o.to === a)).map((e) => views.brief(e.tx, null)).reverse() }; }, 3);
  get('key/:address', (q) => ({ address: q.address, ...views.key(address(q.address)) }));

  // ---------- records ----------
  get('topics', (q) => { const sort = q.sort ?? 'latest', by = { latest: (a, b) => b.last - a.last, weight: (a, b) => (b.weight > a.weight ? 1 : b.weight < a.weight ? -1 : 0), records: (a, b) => b.records - a.records, name: (a, b) => (a.name < b.name ? -1 : 1) }[sort]; if (!by) throw bad('sort is latest, weight, records or name'); const start = q.start ?? '', all = [...chain.topics.keys()].filter((t) => t.startsWith(start)).map((t) => views.topic(t)).sort(by), from = int(q.from, 0, 0, all.length, 'from'), n = int(q.count, 50, 1, 200, 'count'); return { items: all.slice(from, from + n), next: from + n < all.length ? from + n : null, total: all.length }; }, 5);
  get('topic', (q) => { const t = topic(q); return { ...views.topic(t), now: views.span(views.epoch), rank: views.rank(t, views.epoch), waiting: waiting('propose').filter((r) => r.topic === t) }; }, 2);
  get('topic/records', (q) => { const t = topic(q), by = q.by ? address(q.by) : null, p = page(chain.topics.get(t) ?? [], q, (id) => { const r = chain.state.get('r|' + id); return r && (!by || r.author === by) ? views.record(id) : null; }); return { ...p, waiting: waiting('propose').filter((r) => r.topic === t && (!by || r.by === q.by)) }; }, 3);
  get('topic/attestations', (q) => { const t = topic(q); return { ...page(chain.topics.get(t) ?? [], q, (id) => views.attestation(id)), waiting: waiting('attest').filter((a) => a.topic === t) }; }, 3);
  // Everything that happened in a topic, oldest first. Remember `next` and ask again from there. A place only means the same thing while
  // the block before it is still on the best chain, so `block` is there to compare.
  get('topic/events', (q) => { const t = topic(q), list = chain.topics.get(t) ?? [], from = int(q.from, 0, 0, 1e9, 'from'), ids = list.slice(from, from + int(q.count, 100, 1, 500, 'count')); return { items: ids.map((id, i) => { const r = views.record(id); return { place: from + i, ...(r ? { type: 'record', ...r } : { type: 'attestation', ...views.attestation(id) }), block: chain.main[chain.txAt.get(id).h].id }; }), next: from + ids.length, total: list.length }; }, 3);
  get('topic/rank', (q) => { const e = int(q.epoch, views.epoch, 0, 1e9, 'epoch'); return { name: topic(q), ...views.span(e), rank: views.rank(topic(q), e) }; }, 2);
  get('topic/window', (q) => { const t = topic(q), e = views.epoch; return { name: t, now: { ...views.span(e), rank: views.rank(t, e) }, last: e ? { ...views.span(e - 1), rank: views.rank(t, e - 1) } : null }; }, 2);
  // Records with everything needed to check them, for readers that trust no node.
  get('topic/proofs', (q) => { const t = topic(q), at = int(q.at, chain.height, 0, 1e9, 'at'), by = q.by ? address(q.by) : null; if (at > chain.height) throw missing('this node is not that far yet'); return { name: t, at, ...page(chain.topics.get(t) ?? [], q, (id) => { const r = chain.state.get('r|' + id) && (!by || chain.state.get('r|' + id).author === by) ? views.record(id) : null; return r && r.height <= at ? { ...views.proof(id, at), weight: r.weight, attestations: r.attestations, hidden: r.hidden } : null; }, 50) }; }, 8);
  get('records', (q) => { const by = q.by ? address(q.by) : null, start = q.start ?? ''; return { ...page(chain.records, q, (id) => { const r = chain.state.get('r|' + id); return (!by || r.author === by) && r.topic.startsWith(start) ? views.record(id) : null; }), waiting: waiting('propose').filter((r) => (!by || r.by === q.by) && r.topic.startsWith(start)) }; }, 3);
  get('attestations', (q) => ({ ...page(chain.attests, q, (id) => views.attestation(id)), waiting: waiting('attest') }), 3);
  get('record/:id', (q) => { const id = hash(q.id), r = views.record(id) ?? views.record(id, pool.view); if (!r) throw missing('this node does not know that record'); const a = chain.attestsOn.get(id) ?? []; return { ...r, latest: a.slice(-50).reverse().map((x) => views.attestation(x)), pending: waiting('attest').filter((x) => x.record === id) }; }, 2);
  get('record/:id/attestations', (q) => page(chain.attestsOn.get(hash(q.id)) ?? [], q, (id) => views.attestation(id)), 2);
  get('record/:id/proofs', (q) => { const id = hash(q.id), at = int(q.at, chain.height, 0, 1e9, 'at'), record = views.proof(id, at); if (!record || !chain.state.get('r|' + id)) throw missing('no such record at or below that block'); return { record, at, ...page(chain.attestsOn.get(id) ?? [], q, (x) => views.proof(x, at), 100) }; }, 10);
  get('hash/:hash', (q) => { const id = hash(q.hash, 'hash'); return { hash: id, file: files.has(id), records: (chain.byHash.get(id) ?? []).map((x) => views.record(x)), waiting: waiting('propose').filter((r) => r.hash === id) }; });

  // Rankings across topics: of the running epoch, of everything still open, and of all time.
  const heaviest = (list, weight, n) => { const top = []; for (const r of list) { const w = weight(r); if (w <= 0n || (top.length === n && w <= top[n - 1].w)) continue; top.push({ r, w }); top.sort((a, b) => (a.w === b.w ? a.r.n - b.r.n : a.w > b.w ? -1 : 1)); if (top.length > n) top.pop(); } return top.map(({ r, w }, i) => ({ place: i + 1, ...views.record(r.id), weight: w })); };
  const all = () => chain.records.map((id) => chain.state.get('r|' + id)), total = (r) => chain.state.get('s|' + r.id)?.weight ?? 0n;
  get('top/now', (q) => { const e = int(q.epoch, views.epoch, 0, 1e9, 'epoch'), rows = []; for (const t of chain.topics.keys()) for (const [id, w] of chain.state.get(`t|${e}|${t}`) ?? []) rows.push({ ...chain.state.get('r|' + id), w }); return { ...views.span(e), rank: heaviest(rows, (r) => r.w, int(q.count, 25, 1, 100, 'count')) }; }, 10);
  get('top/open', (q) => ({ rank: heaviest(all().filter((r) => r.expires >= views.epoch), total, int(q.count, 25, 1, 100, 'count')) }), 10);
  get('top/ever', (q) => ({ rank: heaviest(all(), total, int(q.count, 25, 1, 100, 'count')) }), 10);

  // ---------- mining ----------
  // A light job is a header and its target: find eight bytes, send them back. Whoever wants to choose the transactions takes the template.
  const note = (q) => Buffer.from(String(q.note ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, P.maxExtraBytes));
  const job = (q, fresh = false) => {
    if (!peers.synced && peers.ready.length) throw new ApiError(503, 'this node is still catching up'); const to = address(q.to), extra = note(q), k = `${to}|${extra}`, old = jobs.get(k);
    if (!fresh && old && old.prev === chain.tip.id && Date.now() - old.at < (old.seen === pool.size ? 8_000 : 2_000)) return old; const t = { ...assemble(chain, pool, to, { extra }), at: Date.now(), seen: pool.size }; t.job = hex(crypto.getRandomValues(new Uint8Array(8))); jobs.set(k, t); byJob.set(t.job, t); while (byJob.size > 2_000) byJob.delete(byJob.keys().next().value); while (jobs.size > 1_000) jobs.delete(jobs.keys().next().value); return t;
  }, byJob = new Map();
  get('work', (q) => { const t = job(q); return { job: t.job, height: t.height, prev: t.prev, header: hex(t.head), bits: t.bits, nonceAt: 108, reward: t.reward, fees: t.fees }; }, 2);
  post('work', (q, b) => { const t = byJob.get(b.job); if (!t) throw new ApiError(409, 'that job is not known here any more'); let nonce; try { nonce = unhex(b.nonce); } catch { throw bad('nonce must be 16 hex characters'); } if (nonce.length !== 8) throw bad('nonce must be 16 hex characters'); if (t.prev !== chain.tip.id) throw new ApiError(409, 'another block came first'); const n = chain.addBlock(finish(t, nonce)); return { accepted: chain.onMain(n), height: n.h, id: n.id, reward: t.reward + t.fees }; }, 10);
  get('template', (q) => { const t = job(q, true); return { height: t.height, prev: t.prev, bits: t.bits, time: t.time, earliest: chain.earliestTime(), reward: t.reward, fees: t.fees, header: hex(t.head), block: hex(encodeBlock(t.head, t.txs)) }; }, 10);
  post('block', (q, b) => { const bytes = Buffer.isBuffer(b) ? new Uint8Array(b) : unhex(b.block ?? ''); const n = chain.addBlock(bytes); return { height: n.h, id: n.id, main: chain.onMain(n) }; }, 10);

  // ---------- files ----------
  get('file/:hash', async (q) => { const id = hash(q.hash, 'hash'); if (node.hidden.has(id)) throw new ApiError(451, 'this node does not serve that file'); const b = await files.find(id, peers); if (!b) throw missing(chain.byHash.has(id) ? 'a record names this file, but neither this node nor its peers hold it' : 'no record names this file'); return { raw: b, type: 'application/octet-stream', headers: { 'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=31536000, immutable' } }; }, 3);
  post('file', (q, b) => { if (!Buffer.isBuffer(b)) throw bad('send the file as it is, with the type application/octet-stream'); try { return { hash: files.add(b), bytes: b.length }; } catch (e) { throw bad(e.message); } }, 20);
  get('files', () => ({ count: files.sizes.size, bytes: files.total, most: MAX_FILE }));

  // ---------- faucet, search ----------
  get('faucet', () => node.faucet?.status() ?? { open: false, reason: 'this node has no faucet' });
  post('faucet', (q, b, { ip }) => { if (!node.faucet) throw new ApiError(404, 'this node has no faucet'); const r = node.faucet.give(address(b.address), ip); if (r.error) throw new ApiError(r.status ?? 429, r.error); return r; }, 20);
  get('search/:q', (q) => {
    const s = q.q.trim(), out = []; if (/^\d{1,9}$/.test(s) && chain.main[Number(s)]) out.push({ kind: 'block', ref: s, title: `Block ${s}` });
    if (isHash(s.toLowerCase())) { const id = s.toLowerCase(); if (chain.state.get('r|' + id)) out.push({ kind: 'record', ref: id, title: views.record(id).text ?? 'Record' }); else if (views.find(id)) out.push({ kind: 'tx', ref: id, title: 'Transaction' }); if (chain.nodes.get(id)?.body) out.push({ kind: 'block', ref: id, title: `Block ${chain.nodes.get(id).h}` }); for (const r of chain.byHash.get(id) ?? []) out.push({ kind: 'record', ref: r, title: 'A record that names this hash' }); }
    try { fromAddress(P, s); out.push({ kind: 'address', ref: s.toLowerCase(), title: 'Address' }); } catch { /* not one */ }
    const t = s.toLowerCase(); if (topicOk(P, t)) { if (chain.topics.has(t)) out.push({ kind: 'topic', ref: t, title: t }); for (const name of chain.topics.keys()) if (name !== t && name.includes(t) && out.length < 12) out.push({ kind: 'topic', ref: name, title: name }); }
    if (s.length > 2) for (let i = chain.records.length - 1, seen = 0; i >= 0 && out.length < 20 && seen < 5_000; i--, seen++) { const r = views.record(chain.records[i]); if (r.text?.toLowerCase().includes(t)) out.push({ kind: 'record', ref: r.id, title: r.text }); } return { query: s, items: out };
  }, 10);

  // ---------- checks for anyone's transaction, without sending it ----------
  post('check', (q, b) => { let tx; try { tx = b.body ? decodeBody(P, unhex(b.body)) : decodeTx(P, unhex(b.tx)); } catch (e) { throw bad('this is not a transaction: ' + e.message); } const says = { id: tx.id, from: (tx.from ?? []).map((a) => views.addr(a)), outputs: tx.outputs.map((o) => ({ address: views.addr(o.to), value: o.value })), fee: tx.fee ?? 0n, app: tx.app ?? null }; if (!tx.sigs) return { ...says, signed: false }; try { pool.add(tx, { dry: true }); return { ...says, signed: true, valid: true }; } catch (e) { if (!(e instanceof RuleError)) throw e; return { ...says, signed: true, valid: false, reason: e.message }; } }, 10);
  if (P.id === 'writ-regtest') post('dev/mine', (q, b) => { const to = address(b.to), ids = []; for (let i = 0; i < int(b.count, 1, 1, 1_000, 'count'); i++) ids.push(node.mineNow(to)); return { height: chain.height, ids }; }, 0);

  function metrics() {
    const s = views.stats(), m = [['height', 'Height of the best block', s.height], ['tip_age_seconds', 'Seconds since the best block', s.age], ['difficulty', 'Hashes a block is expected to take', s.difficulty], ['hashrate', 'Hashes a second over the last 45 blocks', Math.round(s.hashrate)], ['peers', 'Connected peers', peers.ready.length], ['pool_transactions', 'Transactions waiting', pool.size], ['pool_bytes', 'Bytes waiting', pool.bytes], ['records', 'Records on the chain', s.records], ['attestations', 'Attestations on the chain', s.attestations], ['topics', 'Topics on the chain', s.topics], ['synced', 'Whether the node has caught up', peers.synced ? 1 : 0], ['files', 'Files this node keeps', s.files], ['mined_blocks', 'Blocks this process has mined', node.miner?.found ?? 0]];
    return m.map(([n, help, v]) => `# HELP writ_${n} ${help}\n# TYPE writ_${n} gauge\nwrit_${n} ${v}\n`).join('');
  }

  // Finds the route for a path below /v1. Returns { run, cost } or null; `allow` lists other methods when only the method is wrong.
  function match(method, parts, query) {
    const allow = new Set();
    for (const r of routes) {
      if (r.parts.length !== parts.length) continue; const q = { ...query }; if (!r.parts.every((p, i) => (p[0] === ':' ? ((q[p.slice(1)] = parts[i]), parts[i] !== '') : p === parts[i]))) continue;
      if (r.method !== method) { allow.add(r.method); continue; } return { cost: r.cost, run: (body, ctx) => r.run(q, body, ctx) };
    }
    return allow.size ? { allow: [...allow] } : null;
  }
  return { match, routes: routes.map((r) => `${r.method} /v1/${r.parts.join('/')}`) };
}
