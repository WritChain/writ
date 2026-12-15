// The chain: every header and block the node has seen, the branch with the most work, and the state at its tip.
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { genesis, decodeBlock, rootsOf } from '../lib/block.js';
import { decodeHeader, headerId, checkHeader, contextSize, bitsToTarget, workOf, nextBits, medianTime } from '../lib/header.js';
import { grow, peaksRoot } from '../lib/merkle.js';
import { RuleError } from '../lib/rules.js';
import { unhex, hex } from '../lib/bytes.js';
import { State, applyBlock } from './state.js';
import { BlockLog, MemoryLog, BLOCK, CONNECTED } from './log.js';
import { Tree } from './tree.js';

export class Orphan extends Error {}                       // its parent is not known yet
export class Early extends Error {}                        // stamped further ahead than this node's clock allows, may be fine later

const clock = () => Math.floor(Date.now() / 1000);

export class Chain extends EventEmitter {
  constructor(P, { dir = null, undoDepth = 2_000, now = clock } = {}) {
    super(); this.P = P; this.now = now; this.undoDepth = undoDepth;
    this.log = dir ? new BlockLog(path.join(dir, `${P.id}.blocks`), P.maxBlockBytes + 1024) : new MemoryLog();
    this.nodes = new Map(); this.waiting = new Map(); this.candidates = new Set(); this.knownSigs = new Set(); this.cache = new Map(); this.cached = 0;
    const g = genesis(P), node = { id: g.id, prev: null, h: 0, head: g.head, time: g.header.time, bits: g.header.bits, target: bitsToTarget(g.header.bits), work: workOf(g.header.bits), body: 'genesis', whole: true, ok: true, bad: null, peaks: null };
    this.genesis = node; this.nodes.set(g.id, node); this.bestHeader = node; this.#clear(); this.opened = false;
  }

  #clear() { this.state = new State(); this.undos = new Map(); this.main = [this.genesis]; this.tree = new Tree(); this.tree.push(this.genesis.id); this.txAt = new Map([[genesis(this.P).txs[0].id, { h: 0, i: 0, fee: 0n }]]); this.history = new Map(); this.topics = new Map(); this.records = []; this.attests = []; this.attestsOn = new Map(); this.miners = new Map(); this.byHash = new Map(); }

  get tip() { return this.main[this.main.length - 1]; }
  get height() { return this.main.length - 1; }
  onMain(node) { return this.main[node.h] === node; }

  // Reads the log back. Blocks this node connected before are applied without checking their signatures a second time.
  open() {
    const ids = [];
    this.log.replay((type, body, at) => {
      if (type === CONNECTED) { const n = this.nodes.get(hex(body)); if (n) n.ok = true; return; }
      if (type !== BLOCK) return;
      const head = body.subarray(0, 116); let node; try { node = this.addHeader(head, { fromDisk: true }); } catch { return; }
      if (!node.body) { node.body = { at, len: body.length }; ids.push(node); }
    });
    for (const n of ids) this.#whole(n); this.opened = true; this.#activate(); return this;
  }
  close() { this.log.close(); }

  // ---------- headers ----------
  // The headers that end at a node, oldest first: what the difficulty and the median time are worked out from.
  recent(node, n = contextSize(this.P)) { const out = []; for (let x = node; x && out.length < n; x = x.prev) out.push(x); return out.reverse(); }
  nextBits(node = this.tip) { return nextBits(this.P, this.recent(node), node.h); }
  earliestTime(node = this.tip) { return medianTime(this.P, this.recent(node)) + 1; }

  // The peaks of the tree over every block up to and including a node. For the best chain the tree knows them; a branch carries its own.
  #peaks(node) {
    const todo = []; let n = node; while (!n.peaks && !this.onMain(n)) { todo.push(n); n = n.prev; } let peaks = n.peaks ?? this.tree.peaks(n.h + 1);
    for (let i = todo.length - 1; i >= 0; i--) todo[i].peaks = peaks = grow(peaks, todo[i].h, todo[i].id); return peaks;
  }
  historyAfter(node) { return peaksRoot(this.#peaks(node)); }          // what the header built on a node has to carry

  addHeader(raw, { fromDisk = false } = {}) {
    const id = headerId(raw), have = this.nodes.get(id); if (have) { if (have.bad) throw new RuleError(have.bad); return have; }
    const h = decodeHeader(raw), prev = this.nodes.get(h.prev); if (!prev) throw new Orphan(h.prev);
    if (prev.bad) throw new RuleError('it builds on a block that breaks a rule');
    if (!fromDisk) { const why = checkHeader(this.P, h, id, this.recent(prev), prev.h, this.historyAfter(prev)); if (why) throw new RuleError(why); }     // the log holds only headers that passed
    if (!fromDisk && h.time > this.now() + this.P.maxDrift) throw new Early('the block is stamped too far in the future');
    const node = { id, prev, h: prev.h + 1, head: Uint8Array.from(raw), time: h.time, bits: h.bits, target: bitsToTarget(h.bits), work: prev.work + workOf(h.bits), body: null, whole: false, ok: false, bad: null, peaks: null };
    this.nodes.set(id, node); if (node.work > this.bestHeader.work) this.bestHeader = node;
    return node;
  }

  // ---------- blocks ----------
  // Takes a block in its wire form. Returns its node; throws RuleError, Orphan or Early.
  addBlock(raw) {
    let b; try { b = decodeBlock(this.P, raw); } catch (e) { throw new RuleError('malformed block: ' + e.message); }
    const node = this.addHeader(b.head); if (node.body) return node;
    if (rootsOf(b.txs).root !== b.header.root) throw new RuleError('the body does not match its header');      // a wrong copy says nothing about the block itself, so the block is not marked
    node.body = this.log.append(BLOCK, raw); this.#remember(node, b); this.#whole(node); this.#activate();
    if (node.bad) throw new RuleError(node.bad); return node;
  }
  has(id) { const n = this.nodes.get(id); return !!(n && n.body); }
  rawBlock(node) { return node.body === 'genesis' ? genesis(this.P).raw : this.log.read(node.body); }
  block(node) {
    let b = this.cache.get(node.id); if (b) return b;
    b = node.body === 'genesis' ? { ...genesis(this.P), size: genesis(this.P).raw.length } : decodeBlock(this.P, this.rawBlock(node)); this.#remember(node, b); return b;
  }
  // The last blocks stay decoded: 256 of them, or fewer when they are large.
  #remember(node, b) {
    if (this.cache.has(node.id)) return; this.cache.set(node.id, b); this.cached += b.size;
    for (const [id, old] of this.cache) { if (this.cache.size <= 256 && this.cached <= 32 << 20) break; if (id === node.id) break; this.cache.delete(id); this.cached -= old.size; }
  }

  // A block can be used once every block under it is here. Marks it, and everything that was waiting on it.
  #whole(node) {
    if (!node.prev.whole) { const w = this.waiting.get(node.prev.id) ?? []; w.push(node); this.waiting.set(node.prev.id, w); return; }
    const todo = [node];
    while (todo.length) { const n = todo.pop(); n.whole = true; if (!n.bad && n.work > this.tip.work) this.candidates.add(n); const w = this.waiting.get(n.id); if (w) { this.waiting.delete(n.id); todo.push(...w); } }
  }

  // ---------- choosing the branch ----------
  // Moves to the branch with the most work. A branch that breaks a rule on the way is marked and the search goes on.
  #activate() {
    if (!this.opened) return;
    const before = this.tip, dropped = [], added = [];
    for (;;) {
      let best = null; for (const c of this.candidates) { if (c.bad || c === this.tip) { this.candidates.delete(c); continue; } if (c.work > (best ? best.work : this.tip.work)) best = c; }
      if (!best) break;
      const path = []; let fork = best; while (!this.onMain(fork)) { path.push(fork); fork = fork.prev; } path.reverse();
      if (fork !== this.tip) {
        this.candidates.add(this.tip);                          // the way back, should the new branch fail
        if (this.tip.h - fork.h > this.undos.size) this.#rebuild(fork); else while (this.tip !== fork) { dropped.unshift(this.#disconnect()); added.pop(); }       // oldest first, so a record goes back before what rests on it
      }
      for (let i = 0; i < path.length; i++) {
        try { this.#connect(path[i]); added.push(path[i]); } catch (e) {
          if (!(e instanceof RuleError)) throw e;
          this.#condemn(path[i], e.message); break;
        }
      }
    }
    for (const c of this.candidates) if (c.work <= this.tip.work) this.candidates.delete(c);
    if (this.tip !== before) this.emit('tip', { tip: this.tip, before, dropped, added });
  }

  // Marks a block that breaks a rule, and every header and block built on it. Parents come before children in `nodes`.
  #condemn(node, why) {
    node.bad = why; for (const n of this.nodes.values()) if (n.prev?.bad) n.bad ??= 'it builds on a block that breaks a rule';
    if (this.bestHeader.bad) { this.bestHeader = this.genesis; for (const n of this.nodes.values()) if (!n.bad && n.work > this.bestHeader.work) this.bestHeader = n; }
  }

  #connect(node) {
    const b = this.block(node), known = node.ok ? () => true : (tx) => this.knownSigs.has(tx.full);
    const { undo, notes } = applyBlock(this.P, this.state, b.txs, node.h, { known });
    this.undos.set(node.h, undo); this.undos.delete(node.h - this.undoDepth); this.main.push(node); this.tree.push(node.id); node.peaks = null;
    b.txs.forEach((tx, i) => this.#index(tx, i, node.h, notes[i].fee)); for (const tx of b.txs) this.knownSigs.delete(tx.full);
    const by = b.txs[0].outputs[0].to; this.miners.set(by, (this.miners.get(by) ?? 0) + 1);
    if (!node.ok) { node.ok = true; this.log.append(CONNECTED, unhex(node.id)); }
  }
  #disconnect() {
    const node = this.tip, b = this.block(node); this.state.undo(this.undos.get(node.h)); this.undos.delete(node.h); this.main.pop(); this.tree.pop();
    for (let i = b.txs.length - 1; i >= 0; i--) this.#unindex(b.txs[i]);
    const by = b.txs[0].outputs[0].to, n = this.miners.get(by) - 1; if (n) this.miners.set(by, n); else this.miners.delete(by);
    return b;
  }
  // For a branch that forks below the undo data this node still holds: start from block 0 and apply every block again.
  #rebuild(fork) { const keep = this.main.slice(1, fork.h + 1); this.#clear(); for (const n of keep) this.#connect(n); }

  // ---------- lists for the explorer, wallets and apps; no rule reads them ----------
  #index(tx, i, h, fee) {
    this.txAt.set(tx.id, { h, i, fee });
    for (const who of touched(tx)) { const l = this.history.get(who); if (l) l.push(tx.id); else this.history.set(who, [tx.id]); }
    if (!tx.app) return;
    const topic = this.state.get((tx.app.type === 'propose' ? 'r|' : 'a|') + tx.id).topic, l = this.topics.get(topic); if (l) l.push(tx.id); else this.topics.set(topic, [tx.id]);
    if (tx.app.type === 'propose') { this.records.push(tx.id); const l = this.byHash.get(tx.app.hash); if (l) l.push(tx.id); else this.byHash.set(tx.app.hash, [tx.id]); } else { this.attests.push(tx.id); const a = this.attestsOn.get(tx.app.record); if (a) a.push(tx.id); else this.attestsOn.set(tx.app.record, [tx.id]); }
  }
  #unindex(tx) {
    this.txAt.delete(tx.id); const pop = (map, k) => { const l = map.get(k); l.pop(); if (!l.length) map.delete(k); };
    for (const who of touched(tx)) pop(this.history, who);
    if (!tx.app) return;
    const r = tx.app.type === 'propose' ? tx.app : this.state.get('r|' + tx.app.record), topic = r?.topic ?? [...this.topics].find(([, l]) => l[l.length - 1] === tx.id)[0]; pop(this.topics, topic);
    if (tx.app.type === 'propose') { this.records.pop(); pop(this.byHash, tx.app.hash); } else { this.attests.pop(); pop(this.attestsOn, tx.app.record); }
  }
  tx(id) { const at = this.txAt.get(id); return at ? { ...at, tx: this.block(this.main[at.h]).txs[at.i], node: this.main[at.h] } : null; }

  // ---------- for peers ----------
  locator() { const out = []; let step = 1; for (let h = this.bestHeader; h; ) { out.push(h.id); if (out.length > 10) step *= 2; let k = step; while (k-- && h) h = h.prev; } if (out[out.length - 1] !== this.genesis.id) out.push(this.genesis.id); return out; }
  headersAfter(locator, max) { const from = locator.map((id) => this.nodes.get(id)).find((n) => n && this.onMain(n)) ?? this.genesis; return this.main.slice(from.h + 1, from.h + 1 + max); }
  // Blocks the best chain of headers still needs, lowest first.
  missing(max) {
    if (this.ahead?.best !== this.bestHeader) { const list = []; for (let n = this.bestHeader; n && !n.whole; n = n.prev) list.push(n); this.ahead = { best: this.bestHeader, list: list.reverse(), at: 0 }; }
    const { list } = this.ahead, out = []; while (this.ahead.at < list.length && list[this.ahead.at].whole) this.ahead.at++;
    for (let i = this.ahead.at; i < list.length && out.length < max; i++) if (!list[i].body) out.push(list[i]); return out;
  }
}

const touched = (tx) => new Set([...tx.outputs.map((o) => o.to), ...(tx.from ?? [])]);
