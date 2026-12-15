// Transactions waiting for a block. They are kept in the order they arrived, on top of a view of the chain, so a transaction may spend a
// coin or attest to a record that is itself still waiting. When the tip moves, the view is rebuilt and whatever no longer holds is dropped.
import { View, acceptTx } from './state.js';
import { RuleError } from '../lib/rules.js';
import { COINBASE, KEY_TOPIC } from '../lib/tx.js';

const MAX_TXS = 5_000, MAX_BYTES = 40 << 20, MAX_DEPTH = 25;

export class Pool {
  constructor(chain) {
    this.chain = chain; this.P = chain.P; this.txs = new Map(); this.bytes = 0; this.view = new View(chain.state);
    chain.on('tip', ({ dropped }) => this.#rebuild(dropped));
  }
  get(id) { return this.txs.get(id); }
  has(id) { return this.txs.has(id); }
  get size() { return this.txs.size; }

  // Checks a transaction as if the next block held it and everything already waiting. Returns its entry; throws RuleError. `dry` only checks.
  add(tx, { dry = false } = {}) {
    if (tx.kind === COINBASE) throw new RuleError('a coinbase cannot wait in the pool');
    if (this.txs.has(tx.id)) return this.txs.get(tx.id);
    if (this.chain.txAt.has(tx.id)) throw new RuleError('it is already in a block');
    if (this.txs.size >= MAX_TXS || this.bytes + tx.size > MAX_BYTES) throw new RuleError('the waiting list is full, try again after the next block');
    for (const i of tx.inputs) { const k = `c|${i.tx}|${i.out}`; if (this.view.get(k) === undefined && this.chain.state.get(k)) throw new RuleError('a coin it spends is already used by a waiting transaction'); }
    return this.#take(tx, false, dry);
  }

  #take(tx, signaturesKnown, dry = false) {
    const parents = this.#parents(tx), depth = 1 + Math.max(0, ...parents.map((id) => this.txs.get(id).depth));
    if (depth > MAX_DEPTH) throw new RuleError(`it rests on more than ${MAX_DEPTH - 1} waiting transactions, wait for the next block`);
    const trial = new View(this.view), { fee, author } = acceptTx(this.P, trial, tx, this.chain.height + 1, { signaturesKnown });
    const e = { tx, fee, author, parents, depth, at: Date.now() }; if (dry) return e; trial.commit();
    this.txs.set(tx.id, e); this.bytes += tx.size; this.chain.knownSigs.add(tx.full); return e;
  }
  // Waiting transactions this one has to come after: makers of the coins it spends, the record it attests to, and key moves of the addresses
  // it spends from. A key move itself comes after everything its address still has waiting under the old key.
  #parents(tx) {
    const out = new Set(tx.inputs.map((i) => i.tx)); if (tx.app?.type === 'attest') out.add(tx.app.record);
    for (const a of tx.from) { const k = this.view.get('k|' + a); if (k) out.add(k.record); }
    if (tx.app?.type === 'propose' && tx.app.topic === KEY_TOPIC) for (const [id, e] of this.txs) if (e.tx.from.includes(tx.from[0])) out.add(id);
    return [...out].filter((id) => this.txs.has(id));
  }

  #rebuild(dropped = []) {
    const back = dropped.flatMap((b) => b.txs.slice(1)).map((tx) => ({ tx, returned: true })), all = [...back, ...this.txs.values()];
    this.txs = new Map(); this.bytes = 0; this.view = new View(this.chain.state);
    for (const e of all) {
      const id = e.tx.id; if (this.txs.has(id)) continue;
      if (!this.chain.txAt.has(id)) { try { const t = this.#take(e.tx, e.returned || this.chain.knownSigs.has(e.tx.full)); if (e.at) t.at = e.at; continue; } catch (x) { if (!(x instanceof RuleError)) throw x; } }
      this.chain.knownSigs.delete(e.tx.full);
    }
  }

  // The best-paying set that fits in a block, parents before children, checked once more against the tip.
  select(maxBytes, maxTxs) {
    const left = [...this.txs.values()].sort((a, b) => { const x = a.fee * BigInt(b.tx.size), y = b.fee * BigInt(a.tx.size); return x === y ? 0 : x > y ? -1 : 1; });
    const view = new View(this.chain.state), taken = new Set(), out = []; let bytes = 0, fees = 0n, moved = true;
    while (moved && out.length < maxTxs) {
      moved = false;
      for (let i = 0; i < left.length && out.length < maxTxs; i++) {
        const e = left[i]; if (!e || bytes + e.tx.size > maxBytes || !e.parents.every((p) => taken.has(p) || !this.txs.has(p))) continue;
        left[i] = null; const trial = new View(view);
        try { acceptTx(this.P, trial, e.tx, this.chain.height + 1, { signaturesKnown: true }); } catch (x) { if (x instanceof RuleError) continue; throw x; }
        trial.commit(); taken.add(e.tx.id); out.push(e.tx); bytes += e.tx.size; fees += e.fee; moved = true;
      }
    }
    return { txs: out, fees };
  }
  // Coins of an address as they will stand once everything waiting is mined.
  coinsOf(h20) {
    const keys = new Set(this.chain.state.coinsOf.get(h20) ?? []);
    for (const { tx } of this.txs.values()) tx.outputs.forEach((o, i) => o.to === h20 && keys.add(`c|${tx.id}|${i}`));
    const out = []; for (const k of keys) { const c = this.view.get(k); if (c) { const [, tx, i] = k.split('|'); out.push({ tx, out: +i, ...c, waiting: this.txs.has(tx) }); } } return out;
  }
}
