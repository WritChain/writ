// Build on WRIT from a page or a script: no server, no account, no database.
//
//   import { connect } from './sdk.js';
//   const writ = await connect({ node: 'https://a-node.example' });
//   const entries = await writ.read('guestbook');                       // each one proven to this page, not taken on the node's word
//   const me = writ.wallet('twelve words …');
//   await writ.write(me, 'guestbook', 'Hello from my own page');
//   await writ.attest(me, entries[0].id, { weight: '0.5' });
import { NETWORKS, epochOf, networkId } from './params.js';
import { toAddress, fromAddress, isAddress, SCHEME } from './address.js';
import { newWords, wordsOk, walletKeys, curveKey, sign, keyCommitment } from './keys.js';
import { KEY_TOPIC, KEY_TEXT } from './tx.js';
import { draftTx, attachSignature } from './wallet.js';
import { topicOk, textOk } from './rules.js';
import { LightClient, CheckError } from './light.js';
import { sha256 } from './hash.js';
import { hex, unhex, utf8, isHash } from './bytes.js';

export { NETWORKS, newWords, wordsOk, walletKeys, isAddress, toAddress, fromAddress, keyCommitment, CheckError, SCHEME, hex, unhex, utf8, isHash, topicOk, textOk, epochOf };
export class NodeError extends Error { constructor(status, m) { super(m); this.name = 'NodeError'; this.status = status; } }

// "1.25" → 125000000n and back. Coins travel as whole units, never as floating point.
export function units(text) { const m = /^(\d{1,12})(?:\.(\d{1,8}))?$/.exec(String(text).trim().replace(/,/g, '')); if (!m) throw new Error('that is not an amount, write it like 1.25'); return BigInt(m[1]) * 100_000_000n + BigInt((m[2] ?? '').padEnd(8, '0')); }
export function coins(value, places = 8) { const v = BigInt(value), neg = v < 0n, a = neg ? -v : v, whole = (a / 100_000_000n).toString().replace(/\B(?=(\d{3})+$)/g, ','), part = (a % 100_000_000n).toString().padStart(8, '0').slice(0, places).replace(/0+$/, ''); return (neg ? '-' : '') + whole + (part ? '.' + part : ''); }
export const hashOf = (data) => hex(sha256(typeof data === 'string' ? utf8(data) : data));

// Something that can sign: an address, its kind of key, and a function from 32 bytes to a signature. Keys from words do it here; a wallet
// may do it in a worker, in an extension or on a device.
export const signer = (P, key, from = key.h20) => ({ h20: from, address: toAddress(P, from), scheme: key.scheme, sign: async (digest) => ({ scheme: key.scheme, pub: key.pub, sig: sign(key, digest) }) });

const browserStore = () => { try { const s = globalThis.localStorage; s.getItem('writ'); return { get: (k) => s.getItem(k), set: (k, v) => s.setItem(k, v) }; } catch { return null; } };

export async function connect({ node = '', network = 'testnet', store = browserStore(), fetch: get = (...a) => globalThis.fetch(...a), sync = true, anchor = null, onProgress } = {}) { const w = new Writ({ node, network, store, get, anchor, onProgress }); if (sync) { await w.hello(); await w.light.sync(); } return w; }

export class Writ {
  constructor({ node, network, store, get, anchor, onProgress }) { this.P = NETWORKS[network]; if (!this.P) throw new Error(`there is no network called ${network}`); this.base = node.replace(/\/$/, '') + '/v1/'; this.fetch = get; this.light = new LightClient(this.P, { ask: (p) => this.ask(p), store, anchor, onProgress }); this.seen = new Map(); }
  // ---------- the node's own answers, taken as they come ----------
  async ask(route, body) {
    const o = body === undefined ? {} : body instanceof Uint8Array ? { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v)) };
    let r; try { r = await this.fetch(this.base + route, o); } catch { throw new NodeError(0, 'the node does not answer'); } const type = r.headers.get('content-type') ?? ''; if (!r.ok) { let m = `the node answered ${r.status}`; try { m = (await r.json()).error ?? m; } catch { /* no reason given */ } throw new NodeError(r.status, m); }
    return /json/.test(type) ? r.json() : new Uint8Array(await r.arrayBuffer());
  }
  async hello() { const r = await this.ask('rules'); if (r.networkId !== networkId(this.P)) throw new Error(`that node runs ${r.network}, not ${this.P.id}`); return r; }
  address(a) { return this.ask(`address/${a}`); }
  async coins(h20) { return (await this.ask(`coins/${toAddress(this.P, h20)}`)).coins.map((c) => ({ ...c, value: BigInt(c.value) })); }

  // ---------- what this client has checked itself ----------
  // The tip this client stands on: the headers it has checked hold up to here.
  tip() { return this.light.tip; }
  #record({ id, tx, height, time, block, depth }) { const a = tx.app; return { id, topic: a.topic, text: a.text, hash: a.hash, expires: a.expires, by: toAddress(this.P, tx.from[0]), fee: tx.fee, height, time, block, depth, epoch: epochOf(this.P, height), checked: true }; }
  #attestation({ id, tx, height, time, block, depth }) { const a = tx.app; return { id, record: a.record, score: a.score, confidence: a.confidence, weight: tx.fee, by: toAddress(this.P, tx.from[0]), height, time, block, depth, epoch: epochOf(this.P, height), checked: true }; }
  // The records of a topic, newest first. Each is proven against headers this client checked; one that does not hold is never returned.
  // `weight` and `attestations` are the node's count, tally() proves them.
  async read(topic, { count = 25, before, by } = {}) {
    await this.light.sync(); const at = this.light.common, q = new URLSearchParams({ name: topic, count, at, ...(before != null ? { before } : {}), ...(by ? { by } : {}) }), r = await this.ask(`topic/proofs?${q}`);
    const list = r.items.map((p) => { const v = this.light.verify(p); if (v.tx.app?.type !== 'propose' || v.tx.app.topic !== topic) throw new CheckError('the node answered with a record of another topic'); return { ...this.#record(v), weight: BigInt(p.weight), attestations: p.attestations, hidden: p.hidden }; }); if (new Set(list.map((x) => x.id)).size !== list.length) throw new CheckError('the node listed a record twice');
    const out = by ? list.filter((x) => x.by === by) : list; out.next = r.next; out.total = r.total; return out;
  }
  // One record, attestation or payment by its id, proven.
  async check(id) { if (!isHash(id)) throw new Error('that is not an id'); await this.light.sync(); const v = this.light.verify(await this.ask(`proof/${id}?at=${this.light.common}`)); if (v.id !== id) throw new CheckError('the node answered with another transaction'); const a = v.tx.app; return a?.type === 'propose' ? { type: 'record', ...this.#record(v) } : a?.type === 'attest' ? { type: 'attestation', ...this.#attestation(v) } : { type: v.tx.kind === 0 ? 'reward' : 'payment', id, from: (v.tx.from ?? []).map((x) => toAddress(this.P, x)), outputs: v.tx.outputs.map((o) => ({ address: toAddress(this.P, o.to), value: o.value })), fee: v.tx.fee ?? 0n, height: v.height, time: v.time, block: v.block, depth: v.depth, checked: true }; }
  // A record with every attestation on it, each one proven, and the weights added up here.
  async tally(id) {
    await this.light.sync(); const at = this.light.common, votes = []; let record = null, before = null, total = 0;
    do { const r = await this.ask(`record/${id}/proofs?at=${at}&count=100${before != null ? `&before=${before}` : ''}`); if (!record) { const v = this.light.verify(r.record); if (v.id !== id || v.tx.app?.type !== 'propose') throw new CheckError('the node answered with something else'); record = this.#record(v); } total = r.total; for (const p of r.items) { if (!p) continue; const v = this.light.verify(p); if (v.tx.app?.type !== 'attest' || v.tx.app.record !== id) throw new CheckError('an attestation belongs to another record'); votes.push(this.#attestation(v)); } before = r.next; } while (before != null);
    if (new Set(votes.map((v) => v.id)).size !== votes.length) throw new CheckError('the node listed an attestation twice'); return { record, attestations: votes, weight: votes.reduce((n, v) => n + v.weight, 0n), claimed: total };
  }
  // A file that a record names by its hash, from any node that keeps it. Bytes that do not match the hash are thrown away.
  async file(hash) { const b = await this.ask(`file/${hash}`); if (hashOf(b) !== hash) throw new CheckError('the node sent another file than the record names'); return b; }

  // ---------- writing ----------
  wallet(words, kind = 'hash') { return signer(this.P, walletKeys(words, kind)[kind]); }
  key(secretHex) { return signer(this.P, curveKey(unhex(secretHex))); }
  // The node only says which coins there are. The fee stands in the signed body and has to add up with them, so a node that lies about a
  // coin gets a transaction nobody accepts, not a wallet that overpays.
  async #send(me, o) {
    const [coins, tip] = await Promise.all([this.coins(me.h20), this.ask('tip')]), draft = draftTx(this.P, { coins, from: me.h20, scheme: me.scheme, height: tip.height, ...o });
    const tx = attachSignature(this.P, draft, await me.sign(draft.digest, draft)), r = await this.ask('submit', tx.raw); if (r.id !== tx.id) throw new NodeError(0, 'the node answered for another transaction'); return { id: tx.id, fee: draft.fee, size: tx.size, tx };
  }
  send(me, to, amount, { all = false } = {}) { return this.#send(me, { pay: [{ to: fromAddress(this.P, to), ...(all ? {} : { value: typeof amount === 'bigint' ? amount : units(amount) }) }], all }); }
  // Writes a record. `hash` may be the SHA-256 of anything; left out, it is the hash of the text itself.
  async write(me, topic, text, { hash, epochs = 24 * 365, expires } = {}) { if (!topicOk(this.P, topic)) throw new Error('a topic is 1 to 128 bytes of a-z 0-9 . _ : / - and starts with a letter or a digit'); if (!textOk(this.P, text)) throw new Error('a text is 1 to 512 bytes without line breaks'); const tip = await this.ask('tip'); return this.#send(me, { app: { type: 'propose', topic, text, hash: hash ?? hashOf(text), expires: expires ?? epochOf(this.P, tip.height + 1) + epochs } }); }
  attest(me, record, { weight = '0.05', score = 1, confidence = 100 } = {}) { return this.#send(me, { app: { type: 'attest', record, score, confidence }, fee: typeof weight === 'bigint' ? weight : units(weight) }); }
  // Moves an address to a hash-based key. From the next block on, only that key can spend from it.
  moveKey(me, publicKey) { return this.#send(me, { app: { type: 'propose', topic: KEY_TOPIC, text: KEY_TEXT, hash: keyCommitment(publicKey), expires: 0xffffffff } }); }
  keep(bytes) { return this.ask('file', bytes); }
  // Waits until a transaction is in a block this client has checked.
  async settled(id, { depth = 1, timeout = 600_000, every = 3_000 } = {}) { const end = Date.now() + timeout; for (;;) { try { if (!(await this.ask(`tx/${id}`)).waiting) { const r = await this.check(id); if (r.depth >= depth) return r; } } catch (e) { if (!(e instanceof NodeError && e.status === 404)) throw e; } if (Date.now() > end) throw new Error('it is not in a block yet'); await new Promise((ok) => setTimeout(ok, every)); } }
  // Calls back on every new block and transaction. Returns a function that stops it.
  watch({ tip = () => {}, tx = () => {}, down = () => {} } = {}) { const s = new EventSource(this.base + 'live'); s.addEventListener('tip', (e) => tip(JSON.parse(e.data))); s.addEventListener('tx', (e) => tx(JSON.parse(e.data))); s.onerror = down; return () => s.close(); }
}
