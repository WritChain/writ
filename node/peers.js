// Peers. Nodes talk over WebSockets at /p2p on the same port as the site, so a node behind any web host can take part. Every message is the
// network's four magic bytes, one byte that names it, and its fields in the chain's own encoding.
//
// A node first asks for headers, which are cheap to check and carry all the work, then fetches the blocks of the heaviest chain of headers
// from every peer at once. New blocks travel as a header, new transactions as an id, and whoever lacks the rest asks for it.
import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { Writer, Reader, hex, unhex, equal } from '../lib/bytes.js';
import { HEADER_BYTES } from '../lib/header.js';
import { decodeTx } from '../lib/tx.js';
import { RuleError } from '../lib/rules.js';
import { Orphan, Early } from './chain.js';
import { acceptSocket, dial } from './ws.js';

const PROTOCOL = 1, MAX_HEADERS = 1_000, MAX_BLOCKS = 32, WINDOW = 64, BLOCK_WAIT = 30_000, MAX_IDS = 500, BAN = 3_600_000;
const M = { hello: 1, getHeaders: 2, headers: 3, getBlocks: 4, block: 5, haveTx: 6, getTx: 7, tx: 8, ping: 9, pong: 10, getPeers: 11, peers: 12, noBlock: 13, getFile: 14, file: 15 };
const now = () => Date.now();

// Addresses that peers pass on are only dialled when they point at the open internet, never into a private network.
const outside = (u) => { let h; try { const x = new URL(u); if (!/^wss?:$/.test(x.protocol) || u.length > 200 || x.username) return false; h = x.hostname.replace(/^\[|\]$/g, ''); } catch { return false; } return /[.:]/.test(h) && !/(^|\.)(localhost|local|internal|home|lan)$|^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)|^(::|f[cd]|fe80)/i.test(h); };

class Recent { constructor(max) { this.max = max; this.s = new Set(); } has(k) { return this.s.has(k); } add(k) { if (this.s.has(k)) return; this.s.add(k); if (this.s.size > this.max) this.s.delete(this.s.values().next().value); } }

export class Peers extends EventEmitter {
  constructor({ chain, pool, files = null, agent = 'writ', url = '', seeds = [], maxIn = 64, maxOut = 8, open = false, log = () => {} }) {
    super(); Object.assign(this, { chain, pool, files, agent, url, maxIn, maxOut, log }); this.dialable = open ? (u) => /^wss?:\/\/[^\s]+$/.test(u) : outside; this.P = chain.P; this.me = randomBytes(8); this.all = new Set(); this.asked = new Map(); this.banned = new Map();
    this.book = new Map(seeds.filter(Boolean).map((u) => [u, { seed: true, next: 0, fails: 0 }])); this.maxMessage = this.P.maxBlockBytes + 1_024;
    chain.on('tip', ({ added }) => this.#announce(added)); this.timer = setInterval(() => this.#tick(), 1_000); this.timer.unref?.(); setImmediate(() => this.#tick());
  }
  get ready() { return [...this.all].filter((p) => p.hello); }
  get synced() { const best = this.ready.reduce((w, p) => (p.work > w ? p.work : w), 0n); return this.chain.bestHeader === this.chain.tip && this.chain.tip.work >= best; }
  close() { clearInterval(this.timer); this.closed = true; for (const p of this.all) p.conn.close(); }

  // ---------- connections ----------
  upgrade(req, socket, head, host) {
    if (this.#isBanned(host) || [...this.all].filter((p) => !p.out).length >= this.maxIn) { socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n'); return; }
    const conn = acceptSocket(req, socket, head, { maxMessage: this.maxMessage }); if (conn) this.#adopt(conn, { out: false, host });
  }
  async connect(url) {
    const e = this.book.get(url) ?? { next: 0, fails: 0 }; this.book.set(url, e); e.busy = true;
    try { const conn = await dial(url); if (this.closed) return conn.close(); e.fails = 0; this.#adopt(conn, { out: true, host: url, url }); } catch { e.fails++; e.next = now() + Math.min(600_000, 5_000 * 2 ** Math.min(e.fails, 7)); if (!e.seed && e.fails > 6) this.book.delete(url); } finally { e.busy = false; }
  }
  #adopt(conn, o) {
    const p = { conn, ...o, hello: false, height: 0, work: 0n, agent: '', faults: 0, behind: 0, known: new Recent(5_000), since: now(), heard: now(), waiting: 0, in: 0, sent: 0, budget: 500, files: new Map(), wants: [] }; this.all.add(p);
    conn.onMessage = (b) => this.#receive(p, b); conn.onClose = () => this.#drop(p); this.#sayHello(p);
  }
  #drop(p, quiet = false) { if (!this.all.delete(p)) return; for (const [id, a] of this.asked) if (a.p === p) this.asked.delete(id); for (const ok of p.files.values()) ok(null); if (quiet) return; if (p.url) { const e = this.book.get(p.url); if (e) e.next = now() + 5_000; } if (p.hello) this.log(`peer left: ${p.url || p.host}`); }
  #fault(p, points, why) { p.faults += points; if (p.faults < 100) return; this.log(`peer ${p.url || p.host} cut off: ${why}`); this.banned.set(p.host, now() + BAN); p.conn.close(); this.#drop(p); }
  #isBanned(host) { const t = this.banned.get(host); if (!t) return false; if (t > now()) return true; this.banned.delete(host); return false; }

  // ---------- messages ----------
  #send(p, type, w = new Writer(0)) { if (p.conn.pending > 16 << 20) { this.log(`peer ${p.url || p.host} cut off: it does not read what it asks for`); p.conn.close(); return this.#drop(p); } const body = w.done ? w.done() : w, b = Buffer.allocUnsafe(5 + body.length); b.set(this.P.magic, 0); b[4] = type; b.set(body, 5); p.sent += b.length; p.conn.send(b); }
  #sayHello(p) { const t = this.chain.tip; this.#send(p, M.hello, new Writer().u32(PROTOCOL).raw(this.P.idHash).raw(unhex(this.chain.genesis.id)).u32(t.h).raw(unhex(t.work.toString(16).padStart(64, '0'))).raw(this.me).str(this.agent).str(this.url)); }
  #ids(type, p, ids) { const w = new Writer().count(ids.length); for (const id of ids) w.raw(unhex(id)); if (type === M.getBlocks || type === M.getTx) p.budget += ids.length; this.#send(p, type, w); }        // an answer to a question is not counted against a peer
  #askHeaders(p, locator = this.chain.locator()) { p.waiting = now(); p.asks = (p.asks ?? 0) + 1; this.#ids(M.getHeaders, p, locator); }

  #receive(p, b) {
    p.heard = now(); p.in += b.length; if (--p.budget < 0) return this.#fault(p, 100, 'too many messages');
    if (b.length < 5 || !equal(b.subarray(0, 4), this.P.magic)) return this.#fault(p, 100, 'it speaks for another network');
    const type = b[4], r = new Reader(b, 5); if (!p.hello && type !== M.hello) return this.#fault(p, 100, 'no greeting');
    try { const f = this.#on[type]; if (!f) return this.#fault(p, 10, 'unknown message'); f.call(this, p, r, b.subarray(5)); } catch (e) { if (e instanceof RuleError || e instanceof Orphan || e instanceof Early) this.#fault(p, 20, e.message); else this.#fault(p, 50, 'malformed message: ' + e.message); }
  }
  #on = {
    [M.hello](p, r) {
      if (p.hello) return this.#fault(p, 50, 'two greetings');
      if (r.u32() < 1 || !equal(r.raw(32), this.P.idHash) || hex(r.raw(32)) !== this.chain.genesis.id) return this.#fault(p, 100, 'it follows another chain');
      p.height = r.u32(); p.work = BigInt('0x' + hex(r.raw(32))); const who = r.raw(8); p.agent = r.str(64).replace(/[^\x20-\x7e]/g, ''); const url = r.str(200);
      const mine = equal(who, this.me), twin = mine ? p : [...this.all].find((q) => q !== p && q.hello && equal(q.who, who)), cut = (x) => { const e = this.book.get(x.url); if (e) { e.self = mine; e.next = now() + 600_000; } x.conn.close(); this.#drop(x, true); };
      if (twin) { const lower = Buffer.compare(this.me, who) < 0, keepNew = !mine && twin.out !== p.out && p.out === lower; cut(keepNew ? twin : p); if (!keepNew) return; }      // two nodes that dialled each other keep the line the lower id opened
      p.who = who; p.hello = true; if (url && this.dialable(url)) { p.says = url; if (!this.book.has(url) && this.book.size < 1_000) this.book.set(url, { next: now() + 60_000, fails: 0 }); }
      this.log(`peer joined: ${p.url || p.host} at block ${p.height}`); this.#askHeaders(p); this.#send(p, M.getPeers); if (this.pool.size) this.#ids(M.haveTx, p, [...this.pool.txs.keys()].slice(0, MAX_IDS));
    },
    [M.getHeaders](p, r) {
      const n = r.count(200), ids = []; for (let i = 0; i < n; i++) ids.push(hex(r.raw(32))); const list = this.chain.headersAfter(ids, MAX_HEADERS), w = new Writer(list.length * HEADER_BYTES + 8).count(list.length); for (const x of list) w.raw(x.head); this.#send(p, M.headers, w);
    },
    [M.headers](p, r) {
      const n = r.count(MAX_HEADERS); p.waiting = 0; let last = null; const held = this.chain.nodes.size;
      for (let i = 0; i < n; i++) {
        const raw = r.raw(HEADER_BYTES);
        try { last = this.chain.addHeader(raw); p.known.add(last.id); p.asks = 0; if (last.work > p.work) { p.work = last.work; p.height = last.h; } } catch (e) {
          if (e instanceof Orphan) { if (i === 0 && n <= 8) return this.#askHeaders(p); throw e; } if (e instanceof Early) { p.asks = 0; return; } return this.#fault(p, 100, 'a header that breaks a rule: ' + e.message);
        }
      }
      p.behind = last && last.work < this.chain.bestHeader.work ? p.behind + this.chain.nodes.size - held : 0; if (p.behind > 50_000) return this.#fault(p, 100, 'endless headers that never catch up');
      if (n === MAX_HEADERS && last) this.#askHeaders(p, [last.id, ...this.chain.locator()]); this.#fetch();
    },
    [M.getBlocks](p, r) { const n = r.count(MAX_BLOCKS); for (let i = 0; i < n; i++) p.wants.push(hex(r.raw(32))); if (p.wants.length > 4 * MAX_BLOCKS) return this.#fault(p, 100, 'it asks for more blocks than it takes'); this.#serve(p); },
    [M.noBlock](p, r) { const id = hex(r.raw(32)), a = this.asked.get(id); if (a?.p === p) { this.asked.delete(id); (p.lacks ??= new Recent(1_000)).add(id); } },
    [M.block](p, r, raw) {
      let node; try { node = this.chain.addBlock(raw); } catch (e) { if (e instanceof Orphan) return this.#askHeaders(p); if (e instanceof Early) return; return this.#fault(p, 100, 'a block that breaks a rule: ' + e.message); }
      finally { for (const [id, a] of this.asked) if (a.p === p && this.chain.has(id)) this.asked.delete(id); }
      p.known.add(node.id); if (node.work > p.work) { p.work = node.work; p.height = node.h; } p.open = Math.max(0, (p.open ?? 0) - 1); if (p.open <= MAX_BLOCKS / 2) this.#fetch();       // ask again by the half load, not block by block
    },
    [M.haveTx](p, r) { const n = r.count(MAX_IDS), want = []; for (let i = 0; i < n; i++) { const id = hex(r.raw(32)); p.known.add(id); if (!this.pool.has(id) && !this.chain.txAt.has(id) && !p.refused?.has(id)) want.push(id); } if (want.length) this.#ids(M.getTx, p, want); },
    [M.getTx](p, r) { const n = r.count(MAX_IDS); for (let i = 0; i < n; i++) { const e = this.pool.get(hex(r.raw(32))); if (e) this.#send(p, M.tx, e.tx.raw); } },
    // An id does not cover the signatures, so a spoiled copy carries the id of the real one. What is refused is refused from this peer only.
    [M.tx](p, r, raw) { const tx = decodeTx(this.P, raw); p.known.add(tx.id); if (this.pool.has(tx.id)) return; try { this.pool.add(tx); this.relay(tx.id); this.emit('tx', tx); } catch (e) { if (!(e instanceof RuleError)) throw e; (p.refused ??= new Recent(1_000)).add(tx.id); if (/signature does not verify/.test(e.message)) this.#fault(p, 50, e.message); } },
    [M.ping](p, r, raw) { this.#send(p, M.pong, raw.subarray(0, 8)); },
    [M.pong]() {},
    [M.getPeers](p) { const list = [...new Set([this.url, ...[...this.all].map((q) => q.says ?? (q.out ? q.url : '')), ...this.book.keys()])].filter((u) => u && u !== p.says).slice(0, 50), w = new Writer().count(list.length); for (const u of list) w.str(u); this.#send(p, M.peers, w); },
    [M.peers](p, r) { const n = r.count(50); for (let i = 0; i < n; i++) { const u = r.str(200); if (this.dialable(u) && u !== this.url && !this.book.has(u) && this.book.size < 1_000) this.book.set(u, { next: now(), fails: 0 }); } },
    [M.getFile](p, r) { const id = hex(r.raw(32)), f = this.files?.get(id); this.#send(p, M.file, f ? new Writer(f.length + 40).raw(unhex(id)).u8(1).raw(f) : new Writer().raw(unhex(id)).u8(0)); },
    [M.file](p, r, raw) { const id = hex(r.raw(32)), have = r.u8(), ok = p.files.get(id); p.files.delete(id); ok?.(have ? raw.subarray(33) : null); },
  };

  // Sends the blocks a peer has asked for as fast as it reads them, so a slow one cannot pile them up in this node's memory.
  #serve(p) {
    while (p.wants.length && p.conn.pending < 4 << 20) { const id = p.wants.shift(), x = this.chain.nodes.get(id); if (x?.body) { p.known.add(id); this.#send(p, M.block, this.chain.rawBlock(x)); if (x.work > p.work) { p.work = x.work; p.height = x.h; } } else this.#send(p, M.noBlock, new Writer().raw(unhex(id))); }
    if (p.wants.length && !p.later) p.later = setTimeout(() => { p.later = null; if (this.all.has(p)) this.#serve(p); }, 50);
  }

  // ---------- keeping up ----------
  // Spreads the blocks still missing over the peers that can have them.
  #fetch() {
    const peers = this.ready; if (!peers.length) return; const load = new Map(peers.map((p) => [p, []])), counts = new Map(); for (const a of this.asked.values()) counts.set(a.p, (counts.get(a.p) ?? 0) + 1);
    for (const n of this.chain.missing(WINDOW)) {
      if (this.asked.has(n.id)) continue; const can = peers.filter((p) => p.height >= n.h && !p.lacks?.has(n.id) && (counts.get(p) ?? 0) < MAX_BLOCKS).sort((a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0))[0]; if (!can) continue;
      this.asked.set(n.id, { p: can, at: now() }); counts.set(can, (counts.get(can) ?? 0) + 1); load.get(can).push(n.id);
    }
    for (const p of peers) p.open = counts.get(p) ?? 0; for (const [p, ids] of load) if (ids.length) this.#ids(M.getBlocks, p, ids);
  }
  #tick() {
    if (this.closed) return; const t = now(); this.beat = (this.beat ?? 0) + 1;
    for (const p of [...this.all]) {
      p.budget = Math.min(2_000, p.budget + 200); if (!p.hello && t - p.since > 15_000) { p.conn.close(); this.#drop(p); continue; } if (t - p.heard > 120_000) { p.conn.close(); this.#drop(p); continue; }
      if (p.hello && this.beat % 25 === 0) this.#send(p, M.ping, randomBytes(8)); if (p.hello && p.work > this.chain.bestHeader.work && t - p.waiting > 10_000) { if (p.asks > 5) this.#fault(p, 100, 'it claims more work than it shows'); else this.#askHeaders(p); }
    }
    for (const [id, a] of this.asked) if (t - a.at > BLOCK_WAIT) { this.asked.delete(id); this.#fault(a.p, 20, 'it does not deliver blocks'); } this.#fetch();
    const out = [...this.all].filter((p) => p.out).length; if (out < this.maxOut) for (const [u, e] of this.book) { if (e.busy || e.self || e.next > t || u === this.url || this.#isBanned(u) || [...this.all].some((p) => p.url === u || p.says === u)) continue; this.connect(u); break; }
  }
  // Passes the news of a block on as its header. A node that is still catching up has no news.
  #announce(added) {
    if (!added.length || this.chain.tip.time < this.chain.now() - 3_600) return; const last = added.slice(-8);
    for (const p of this.ready) { const news = last.filter((n) => !p.known.has(n.id)); if (!news.length) continue; const w = new Writer().count(news.length); for (const n of news) { w.raw(n.head); p.known.add(n.id); } this.#send(p, M.headers, w); }
  }
  relay(id) { for (const p of this.ready) if (!p.known.has(id)) { p.known.add(id); this.#ids(M.haveTx, p, [id]); } }
  // Asks peers, one after the other, for a file that a record names by its hash.
  async file(id) { for (const p of this.ready) { const b = await new Promise((ok) => { p.files.set(id, ok); this.#send(p, M.getFile, new Writer().raw(unhex(id))); setTimeout(() => { if (p.files.delete(id)) ok(null); }, 10_000).unref?.(); }); if (b) return b; } return null; }
  list() { return this.ready.map((p) => ({ address: p.out ? p.url : p.says || 'incoming', direction: p.out ? 'out' : 'in', height: p.height, agent: p.agent, seconds: Math.round((now() - p.since) / 1000), received: p.in, sent: p.sent })); }
}
