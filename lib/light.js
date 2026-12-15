// The light client. It follows the chain by its headers alone, about a hundred bytes each, and redoes the node's work on them: every
// link, every target, every hash. After that a record needs no trust in whoever served it, only a short path to a header this client
// has already judged. Every header commits to all blocks before it, so the paths reach back to block 0 and old headers can be let go.
import { genesis, bodyRoot } from './block.js';
import { decodeHeader, headerId, checkHeader, workOf, contextSize, meetsTarget, HEADER_BYTES } from './header.js';
import { grow, peaksRoot, rootFromPath } from './merkle.js';
import { decodeBody } from './tx.js';
import { hex, unhex, isHash } from './bytes.js';

const HOLD = 200, PAGE = 2_000, SLICE = 150;                     // headers kept · fetched at once · checked without a pause, so a page stays smooth
const breathe = () => new Promise((ok) => setTimeout(ok, 0));

export class CheckError extends Error { constructor(m) { super(m); this.name = 'CheckError'; } }
const need = (ok, why) => { if (!ok) throw new CheckError(why); };

// ask(path) answers a node's route: an object, or bytes for a raw one. store is anything with get and set, localStorage in a browser.
// More than `jump` headers behind, the client skips ahead and checks the newest `window` of them in full.
export class LightClient {
  constructor(P, { ask, store = null, anchor = null, now = () => Math.floor(Date.now() / 1000), onProgress = () => {}, jump = 20_000, window = 5_760 }) {
    Object.assign(this, { P, ask, store, now, onProgress, jump, window }); this.anchor = anchor; this.slot = `writ.light.${P.id}.${genesis(P).id.slice(0, 12)}`; this.#begin(); this.#restore();
  }
  // heads[i] is the header of block base + i; `peaks` sum up every block below base.
  #begin() { const g = genesis(this.P); this.base = 0; this.peaks = []; this.heads = [this.#entry(g.head)]; this.from = 0; this.jumped = false; this.work = 0n; this.common = 0; }
  #entry(raw) { const h = decodeHeader(raw); return { raw, id: headerId(raw), prev: h.prev, root: h.root, history: h.history, time: h.time, bits: h.bits, version: h.version }; }
  get tip() { const h = this.heads.at(-1); return { height: this.base + this.heads.length - 1, id: h.id, time: h.time }; }
  at(height) { return this.heads[height - this.base] ?? null; }
  forget() { this.#begin(); try { this.store?.set(this.slot, 'null'); } catch { /* nothing was kept */ } }

  // ---------- what a browser keeps between visits ----------
  #restore() {
    try {
      const s = JSON.parse(this.store?.get(this.slot) ?? 'null'); if (!s || s.v !== 1) return; const raw = Uint8Array.from(atob(s.heads), (c) => c.charCodeAt(0)), heads = []; for (let i = 0; i < raw.length; i += HEADER_BYTES) heads.push(this.#entry(raw.slice(i, i + HEADER_BYTES)));
      const peaks = s.peaks.map(unhex); need(heads.length && peaksRoot(peaks) === heads[0].history, 'damaged'); heads.forEach((h, i) => need(meetsTarget(h.id, h.bits) && (!i || h.prev === heads[i - 1].id), 'damaged')); if (!s.base) need(heads[0].id === genesis(this.P).id, 'damaged');
      this.base = s.base; this.peaks = peaks; this.heads = heads; this.from = s.from; this.jumped = s.jumped; this.work = BigInt(s.work); this.common = this.tip.height;
    } catch { this.#begin(); }
  }
  #save() { try { let bin = ''; for (const h of this.heads) for (const b of h.raw) bin += String.fromCharCode(b); this.store?.set(this.slot, JSON.stringify({ v: 1, base: this.base, peaks: this.peaks.map(hex), heads: btoa(bin), from: this.from, jumped: this.jumped, work: this.work.toString() })); } catch { /* a full or closed store only costs time on the next visit */ } }
  #trim() { while (this.heads.length > HOLD * 2) { const gone = this.heads.splice(0, HOLD); for (const h of gone) { this.peaks = grow(this.peaks, this.base, h.id); this.work += workOf(h.bits); this.base++; } } }

  // ---------- following the chain ----------
  // Brings the client to the node's best block and returns the tip. Calls made at the same time share one run. `common` is the last block
  // the node and this client agree on: a node may be a little behind what another one showed before.
  sync() { return (this.running ??= this.#sync().finally(() => { this.running = null; })); }
  async #sync() {
    const far = await this.ask('tip'); need(Number.isSafeInteger(far.height) && isHash(far.id), 'the node gives no tip');
    if (this.at(far.height)?.id === far.id) { this.common = far.height; return this.tip; }
    if (far.height - this.tip.height > this.jump) await this.#jump(far.height); else await this.#join(far.height);
    while (this.tip.height < far.height) { const before = this.tip.height; await this.#take(await this.#headers(before + 1, PAGE), far.height); if (this.tip.height === before) break; this.#trim(); this.onProgress({ height: this.tip.height, target: far.height }); }
    this.common = this.tip.height; this.#save(); return this.tip;
  }
  async #headers(from, count) { const b = new Uint8Array(await this.ask(`headers/${from}/${count}?raw`)); need(b.length % HEADER_BYTES === 0, 'the node sent half a header'); const out = []; for (let i = 0; i < b.length; i += HEADER_BYTES) out.push(this.#entry(b.slice(i, i + HEADER_BYTES))); return out; }

  // Checks headers that follow the tip and adds them. `peaks` has to cover everything up to the tip.
  async #extend(heads, base, peaks, list, top = 0) {
    const n = contextSize(this.P); let p = peaks, k = 0;
    for (const h of list) { if (k && k % SLICE === 0) { if (top) this.onProgress({ height: base + heads.length - 1, target: top }); await breathe(); } k++; const last = heads.at(-1), height = base + heads.length; need(h.prev === last.id, 'the headers do not link up'); const why = checkHeader(this.P, h, h.id, heads.slice(-n), height - 1, peaksRoot(p)); need(!why, `block ${height}: ${why}`); need(h.time <= this.now() + this.P.maxDrift, `block ${height} is stamped in the future`); heads.push(h); p = grow(p, height, h.id); }
    return p;
  }
  #peaksAt(count) { let p = this.peaks; for (let i = 0; i < count; i++) p = grow(p, this.base + i, this.heads[i].id); return p; }              // over every block below base + count
  #take(list, top) { return this.#extend(this.heads, this.base, this.#peaksAt(this.heads.length), list, top); }

  // The node may be on another branch than the one this client knew. Finds the last block both share; a branch replaces the known one only
  // when it carries more work.
  async #join(top) {
    const from = this.base, theirs = await this.#headers(from, Math.min(PAGE, this.heads.length + 1)); let same = 0; while (same < this.heads.length && theirs[same]?.id === this.heads[same].id) same++;
    if (same === this.heads.length) return; const lighter = 'the node follows a branch with less work than the one this client knows';
    if (!same) {                                                      // nothing in common with what is held: judge the other branch from block 0
      const mine = this.#total(), { base, peaks, heads, jumped, work, common } = this, had = { base, peaks, heads, from: this.from, jumped, work, common }; this.#begin();
      try { while (this.tip.height < top) { const t = this.tip.height; await this.#take(await this.#headers(t + 1, PAGE), top); if (this.tip.height === t) break; this.#trim(); } need(this.#total() > mine, lighter); } catch (e) { Object.assign(this, had); throw e; } return;
    }
    const heads = this.heads.slice(0, same), sum = (l) => l.reduce((n, h) => n + workOf(h.bits), 0n), old = sum(this.heads.slice(same)); let peaks = this.#peaksAt(same); const list = theirs.slice(same); peaks = await this.#extend(heads, this.base, peaks, list);
    while (this.base + heads.length - 1 < top) { const more = await this.#headers(this.base + heads.length, PAGE); if (!more.length) break; peaks = await this.#extend(heads, this.base, peaks, more); } need(sum(heads.slice(same)) > old, lighter); this.heads = heads;
  }
  #total() { return this.heads.reduce((n, h) => n + workOf(h.bits), this.work); }

  // Far behind, the client does not read every header since its last visit. It checks the newest two days in full and has the node prove
  // that they grew out of what it already knew: every header carries the root over all earlier blocks, so one path settles that. What it
  // knew is taken a hundred blocks back, because the very last block it saw may have lost its place since.
  async #jump(top) {
    const start = top - this.window, n = contextSize(this.P), k = Math.max(0, this.heads.length - 100), known = { height: this.base + k, id: this.heads[k].id }, first = start - n, { peaks: named } = await this.ask(`peaks/${first}`), list = await this.#headers(first, PAGE); need(list.length > n, 'the node sent too few headers'); const peaks = named.map(unhex);
    need(peaksRoot(peaks) === list[0].history, 'the node\'s history does not match its headers'); let p = peaks; const heads = [];
    for (let i = 0; i < n; i++) { const h = list[i]; need(meetsTarget(h.id, h.bits) && h.history === peaksRoot(p) && (!i || h.prev === heads[i - 1].id), 'the node\'s headers do not hold together'); heads.push(h); p = grow(p, first + i, h.id); }     // too early to know their target, but not their work
    p = await this.#extend(heads, first, p, list.slice(n), top); const tip = first + heads.length - 1;
    for (const a of [known, this.anchor].filter(Boolean)) { if (a.height >= tip) continue; const { path } = await this.ask(`path/${a.height}/${tip}`); need(rootFromPath(a.id, a.height, tip, path) === heads.at(-1).history, `the node's chain does not contain block ${a.height} as this client knows it`); }
    Object.assign(this, { base: first, peaks, heads, from: start, jumped: true, work: 0n });
  }

  // ---------- checking ----------
  // Checks a node's proof for one transaction against the headers above. Returns what the transaction says and where it stands; throws
  // when anything does not hold.
  verify(proof) {
    const top = this.at(proof.at); need(top, 'the proof ends at a block this client has not checked'); let tx; try { tx = decodeBody(this.P, unhex(proof.body)); } catch (e) { throw new CheckError('the node sent something that is not a transaction: ' + e.message); }
    const raw = unhex(proof.header); need(raw.length === HEADER_BYTES, 'the proof holds no header'); const head = this.#entry(raw); let txRoot; try { txRoot = rootFromPath(tx.id, proof.index, proof.count, proof.path); } catch (e) { throw new CheckError(e.message); }
    need(isHash(proof.sigRoot) && bodyRoot(txRoot, proof.sigRoot) === head.root, 'the transaction is not in that block');
    if (proof.height === proof.at) need(head.id === top.id, 'the block is not on the chain'); else { let h; try { h = rootFromPath(head.id, proof.height, proof.at, proof.link); } catch (e) { throw new CheckError(e.message); } need(h === top.history, 'the block is not on the chain'); }
    return { id: tx.id, tx, height: proof.height, time: head.time, block: head.id, depth: this.tip.height - proof.height + 1, index: proof.index };
  }
}
