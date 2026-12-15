// The node's own miner: worker threads that search, and this side that hands them fresh headers and turns a nonce into a block.
import { EventEmitter } from 'node:events';
import { Worker } from 'node:worker_threads';
import { assemble, finish } from './assemble.js';
import { utf8 } from '../lib/bytes.js';

export class Miner extends EventEmitter {
  constructor({ chain, pool, to, threads = 1, duty = 1, tag = '', ready = () => true, log = () => {} }) {
    super(); Object.assign(this, { chain, pool, to, duty, log, ready }); this.tag = utf8(tag).slice(0, chain.P.maxExtraBytes); this.job = 0; this.found = 0; this.counts = []; this.fees = 0n; this.at = 0;
    this.threads = Array.from({ length: threads }, () => { const w = new Worker(new URL('./mine-worker.js', import.meta.url), { workerData: { duty } }); w.on('message', (m) => this.#hear(m)); w.on('error', (e) => log('mining thread stopped: ' + e.message)); return w; });
    this.onTip = () => this.#next(); chain.on('tip', this.onTip); this.timer = setInterval(() => { if (!this.template || Date.now() - this.at > 15_000 || this.#paysMore()) this.#next(); }, 2_000); this.#next();
  }
  // New transactions are worth a new header, but not for every one of them at once.
  #paysMore() { return Date.now() - this.at > 3_000 && this.pool.size > 0 && this.pool.size !== this.seen; }
  #next() {
    if (this.stopped) return; if (!this.ready()) { this.template = null; for (const w of this.threads) w.postMessage({}); return; }          // a node that is still catching up would only mine on an old block
    this.template = assemble(this.chain, this.pool, this.to, { extra: this.tag }); this.seen = this.pool.size; this.at = Date.now(); const id = ++this.job;
    for (const w of this.threads) w.postMessage({ id, head: this.template.head, bits: this.template.bits });
  }
  #hear(m) {
    if (m.hashes) { const t = Date.now(); this.counts.push([t, m.hashes]); while (this.counts.length && this.counts[0][0] < t - 60_000) this.counts.shift(); return; }
    if (m.id !== this.job || !this.template) return;
    try { const n = this.chain.addBlock(finish(this.template, m.nonce)); this.found++; this.emit('block', n); this.log(`mined block ${n.h} ${n.id.slice(0, 16)}`); } catch (e) { this.log('a mined block was refused: ' + e.message); this.#next(); }
  }
  // Hashes a second over the last minute.
  get rate() { if (!this.counts.length) return 0; const span = Math.max(1_000, Date.now() - this.counts[0][0] + 1_000); return this.counts.reduce((n, c) => n + c[1], 0) / (span / 1_000); }
  async stop() { this.stopped = true; clearInterval(this.timer); this.chain.off('tip', this.onTip); await Promise.all(this.threads.map((w) => w.terminate())); }
}
