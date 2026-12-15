// What the chain knows at its tip: coins, records, attestations, rankings and key moves, all as entries in one map. A block is applied
// through a view and leaves behind the entries it replaced, so taking it off again restores every one of them exactly.
import { createHash } from 'node:crypto';
import { COINBASE, KEY_TOPIC } from '../lib/tx.js';
import { checkShape, checkAgainst, RuleError } from '../lib/rules.js';
import { epochOf, rewardAt } from '../lib/params.js';

// Keys
//   c|tx|out          a coin            { value, to, height, mined }
//   r|id              a record          { id, n, topic, hash, text, expires, height, epoch, fee, author }
//   a|id              an attestation    { id, record, topic, score, confidence, weight, height, epoch, author }
//   w|epoch|topic|id  weight a record gathered in one epoch
//   t|epoch|topic     the ranking of that epoch: the 25 heaviest records, [id, weight, n]
//   s|id              a record's weight and attestation count over all epochs
//   d|topic           a topic's totals
//   k|address         the key an address moved to
//   n                 how many records and attestations there are
export class State {
  constructor() { this.m = new Map(); this.coinsOf = new Map(); }
  get(k) { return this.m.get(k); }
  put(k, v) {
    if (k[0] === 'c') {                                             // keep the coins of each address at hand for wallets
      const old = this.m.get(k); if (old) { const s = this.coinsOf.get(old.to); s.delete(k); if (!s.size) this.coinsOf.delete(old.to); }
      if (v) { let s = this.coinsOf.get(v.to); if (!s) this.coinsOf.set(v.to, s = new Set()); s.add(k); }
    }
    if (v === undefined) this.m.delete(k); else this.m.set(k, v);
  }
  undo(log) { for (let i = log.length - 1; i >= 0; i--) this.put(log[i][0], log[i][1]); }
  // One hash over everything the state holds. Two nodes on the same block give the same one.
  fingerprint() { const h = createHash('sha256'); for (const k of [...this.m.keys()].sort()) h.update(k + '=' + plain(this.m.get(k)) + '\n'); return h.digest('hex'); }
}
const plain = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x + 'n' : x));

export class View {
  constructor(base) { this.base = base; this.d = new Map(); }
  get(k) { return this.d.has(k) ? this.d.get(k) : this.base.get(k); }
  put(k, v) { this.d.set(k, v); }
  // Writes the changes down and returns what they replaced.
  commit() { const log = []; for (const [k, v] of this.d) { log.push([k, this.base.get(k)]); this.base.put(k, v); } this.d.clear(); return log; }
}

const byWeight = (a, b) => (a[1] === b[1] ? a[2] - b[2] : a[1] > b[1] ? -1 : 1);       // heaviest first, the older record wins a tie
function rank(P, view, epoch, topic, id, n, add) {
  const k = `w|${epoch}|${topic}|${id}`, weight = (view.get(k) ?? 0n) + add; view.put(k, weight);
  const tk = `t|${epoch}|${topic}`, top = (view.get(tk) ?? []).filter((e) => e[0] !== id); top.push([id, weight, n]); top.sort(byWeight); view.put(tk, top.slice(0, P.topK));
}

export function applyTx(P, view, tx, height, { fee, author }) {
  if (tx.kind !== COINBASE) for (const i of tx.inputs) view.put(`c|${i.tx}|${i.out}`, undefined);
  tx.outputs.forEach((o, i) => { if (o.value > 0n) view.put(`c|${tx.id}|${i}`, { value: o.value, to: o.to, height, mined: tx.kind === COINBASE }); });
  const a = tx.app; if (!a) return;
  const epoch = epochOf(P, height), all = view.get('n') ?? { records: 0, attests: 0 };
  if (a.type === 'propose') {
    const n = all.records + 1; view.put('n', { ...all, records: n });
    view.put('r|' + tx.id, { id: tx.id, n, topic: a.topic, hash: a.hash, text: a.text, expires: a.expires, height, epoch, fee, author });
    const d = view.get('d|' + a.topic) ?? { records: 0, attests: 0, weight: 0n, first: height, last: height }; view.put('d|' + a.topic, { ...d, records: d.records + 1, last: height });
    rank(P, view, epoch, a.topic, tx.id, n, 0n);
    if (a.topic === KEY_TOPIC) view.put('k|' + author, { commit: a.hash, record: tx.id, height });
  } else {
    const r = view.get('r|' + a.record); view.put('n', { ...all, attests: all.attests + 1 });
    view.put('a|' + tx.id, { id: tx.id, record: r.id, topic: r.topic, score: a.score, confidence: a.confidence, weight: fee, height, epoch, author });   // the fee is the weight
    const s = view.get('s|' + r.id) ?? { weight: 0n, count: 0 }; view.put('s|' + r.id, { weight: s.weight + fee, count: s.count + 1 });
    const d = view.get('d|' + r.topic); view.put('d|' + r.topic, { ...d, attests: d.attests + 1, weight: d.weight + fee, last: height });
    rank(P, view, epoch, r.topic, r.id, r.n, fee);
  }
}

// Checks a transaction against a view and applies it there. Throws a RuleError and changes nothing when it breaks a rule.
export function acceptTx(P, view, tx, height, opts) { checkShape(P, tx); const r = checkAgainst(P, view, tx, height, opts); applyTx(P, view, tx, height, r); return r; }

// Everything in a block's body, in order. The header and the roots were checked before this.
export function applyBlock(P, state, txs, height, { known = () => false } = {}) {
  const view = new View(state), seen = new Set(), cb = txs[0], notes = [{ fee: 0n }]; let fees = 0n;
  if (!cb || cb.kind !== COINBASE) throw new RuleError('the first transaction is not a coinbase');
  if (cb.height !== height) throw new RuleError('the coinbase names another height');
  checkShape(P, cb);
  for (let i = 1; i < txs.length; i++) {
    const tx = txs[i]; if (tx.kind === COINBASE) throw new RuleError('a second coinbase'); if (seen.has(tx.id)) throw new RuleError('the same transaction twice'); seen.add(tx.id);
    const r = acceptTx(P, view, tx, height, { signaturesKnown: known(tx) }); notes.push(r); fees += r.fee;
  }
  const due = rewardAt(P, height) + fees; if (cb.outputs[0].value !== due) throw new RuleError(`the coinbase pays ${cb.outputs[0].value} units and ${due} are due`);
  applyTx(P, view, cb, height, { fee: 0n, author: cb.outputs[0].to });
  return { undo: view.commit(), fees, notes };
}
