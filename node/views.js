// What the node answers, as plain objects. Amounts are strings of units (100,000,000 units are one coin), so no reader rounds them.
import { hex } from '../lib/bytes.js';
import { toAddress, SCHEME_NAME } from '../lib/address.js';
import { COINBASE, KEY_TOPIC } from '../lib/tx.js';
import { decodeHeader, bitsToTarget, workOf } from '../lib/header.js';
import { epochOf, rewardAt, emittedAt, maxSupply } from '../lib/params.js';
import { rootsOf } from '../lib/block.js';
import { merklePath } from '../lib/merkle.js';

export class Views {
  constructor({ chain, pool, files, hidden }) { Object.assign(this, { chain, pool, files, hidden }); this.P = chain.P; this.paths = new Map(); }
  addr(h20) { return toAddress(this.P, h20); }
  get state() { return this.chain.state; }
  get epoch() { return epochOf(this.P, this.chain.height + 1); }                   // the epoch the next block falls in: what is written now counts there
  time(height) { return this.chain.main[height]?.time ?? null; }
  depth(height) { return this.chain.height - height + 1; }

  tip() { const t = this.chain.tip; return { height: t.h, id: t.id, time: t.time, bits: t.bits, work: t.work, epoch: epochOf(this.P, t.h) }; }

  block(node, full = false) {
    const b = this.chain.block(node), h = decodeHeader(node.head), cb = b.txs[0], onMain = this.chain.onMain(node), out = {
      height: node.h, id: node.id, prev: h.prev, time: node.time, bits: node.bits, difficulty: workOf(node.bits), size: b.size, count: b.txs.length, miner: node.h ? this.addr(cb.outputs[0].to) : null,
      reward: rewardAt(this.P, node.h), fees: cb.outputs[0].value - rewardAt(this.P, node.h), epoch: epochOf(this.P, node.h), depth: onMain ? this.depth(node.h) : 0, main: onMain,
    };
    if (!full) return out;
    return { ...out, root: h.root, history: h.history, nonce: hex(h.nonce), work: node.work, header: hex(node.head), note: printable(cb.extra), next: onMain ? this.chain.main[node.h + 1]?.id ?? null : null, txs: b.txs.map((t) => this.brief(t, node)) };
  }

  kind(tx) { if (tx.kind === COINBASE) return 'reward'; if (!tx.app) return 'payment'; return tx.app.type === 'attest' ? 'attestation' : tx.app.topic === KEY_TOPIC ? 'key' : 'record'; }
  topicOf(tx) { return tx.app ? tx.app.topic ?? this.state.get('r|' + tx.app.record)?.topic ?? this.pool.view.get('r|' + tx.app.record)?.topic ?? null : null; }
  // One line of a list.
  brief(tx, node) {
    const to = tx.outputs.filter((o) => !tx.from?.includes(o.to)), sum = (tx.kind === COINBASE || !to.length ? tx.outputs : to).reduce((n, o) => n + o.value, 0n);
    return { id: tx.id, kind: this.kind(tx), from: tx.from?.map((a) => this.addr(a)) ?? [], to: [...new Set((to.length ? to : tx.outputs).map((o) => o.to))].slice(0, 4).map((a) => this.addr(a)), value: sum, fee: tx.fee ?? 0n, size: tx.size, topic: this.topicOf(tx), text: tx.app?.text ? this.text(tx.id, tx.from[0], tx.app.hash, tx.app.text) : null, record: tx.app?.record ?? null, height: node?.h ?? null, time: node?.time ?? null, waiting: !node };
  }
  find(id) { const m = this.chain.tx(id); if (m) return { tx: m.tx, node: m.node, index: m.i }; const w = this.pool.get(id); return w ? { tx: w.tx, node: null, at: w.at } : null; }
  tx(id) {
    const f = this.find(id); if (!f) return null; const { tx, node } = f;
    const inputs = (tx.inputs ?? []).map((i) => { const o = this.find(i.tx)?.tx.outputs[i.out]; return { tx: i.tx, out: i.out, address: o ? this.addr(o.to) : null, value: o?.value ?? null }; });
    return {
      ...this.brief(tx, node), full: tx.full, block: node?.id ?? null, index: f.index ?? null, depth: node ? this.depth(node.h) : 0, lock: tx.lock ?? 0, inputs, outputs: tx.outputs.map((o, i) => ({ address: this.addr(o.to), value: o.value, spent: node ? !this.state.get(`c|${tx.id}|${i}`) && o.value > 0n : false })),
      app: tx.app ? { ...tx.app } : null, signatures: (tx.sigs ?? []).map((s) => ({ kind: SCHEME_NAME[s.scheme], key: hex(s.pub), bytes: s.sig.length })), note: tx.kind === COINBASE ? printable(tx.extra) : null,
    };
  }

  isHidden(...ids) { return ids.some((x) => x && this.hidden.has(x)); }
  text(id, author, hash, text) { return this.isHidden(id, author, hash) ? null : text; }
  record(id, view = this.state) {
    const r = view.get('r|' + id); if (!r) return null; const waiting = !this.state.get('r|' + id), s = view.get('s|' + id), hidden = this.isHidden(id, r.author, r.hash);
    return { id, number: r.n, topic: r.topic, text: hidden ? null : r.text, hash: r.hash, by: this.addr(r.author), fee: r.fee, height: waiting ? null : r.height, time: waiting ? null : this.time(r.height), epoch: r.epoch, expires: r.expires, open: this.epoch <= r.expires, weight: s?.weight ?? 0n, attestations: s?.count ?? 0, depth: waiting ? 0 : this.depth(r.height), waiting, hidden, file: this.files?.has(r.hash) ?? false };
  }
  attestation(id, view = this.state) {
    const a = view.get('a|' + id); if (!a) return null; const waiting = !this.state.get('a|' + id);
    return { id, record: a.record, topic: a.topic, score: a.score, confidence: a.confidence, weight: a.weight, by: this.addr(a.author), height: waiting ? null : a.height, time: waiting ? null : this.time(a.height), epoch: a.epoch, depth: waiting ? 0 : this.depth(a.height), waiting };
  }
  rank(topic, epoch) { return (this.state.get(`t|${epoch}|${topic}`) ?? []).map(([id, weight], i) => ({ place: i + 1, ...this.record(id), weight, total: this.state.get('s|' + id)?.weight ?? 0n })); }
  span(epoch) { const from = epoch * this.P.epochLen, to = from + this.P.epochLen - 1, left = Math.max(0, to - this.chain.height); return { epoch, from, to, left, final: this.chain.height >= to }; }
  topic(name) { const d = this.state.get('d|' + name); return { name, records: d?.records ?? 0, attestations: d?.attests ?? 0, weight: d?.weight ?? 0n, first: d?.first ?? null, last: d?.last ?? null, lastTime: d ? this.time(d.last) : null }; }

  address(h20) {
    const coins = this.pool.coinsOf(h20), next = this.chain.height + 1, ripe = (c) => !c.mined || next - c.height >= this.P.maturity, sum = (l) => l.reduce((n, c) => n + c.value, 0n), key = this.key(h20);
    return { address: this.addr(h20), balance: sum(coins), spendable: sum(coins.filter(ripe)), maturing: sum(coins.filter((c) => !ripe(c))), waiting: sum(coins.filter((c) => c.waiting)), coins: coins.length, transactions: this.chain.history.get(h20)?.length ?? 0, mined: this.chain.miners.get(h20) ?? 0, key, hidden: this.isHidden(h20) };
  }
  key(h20) { const k = this.state.get('k|' + h20); return k ? { moved: true, commitment: k.commit, record: k.record, height: k.height } : { moved: false, commitment: null, record: null, height: null }; }
  coins(h20) { return this.pool.coinsOf(h20).map((c) => ({ tx: c.tx, out: c.out, value: c.value, to: h20, height: c.height, mined: !!c.mined, waiting: !!c.waiting, ripe: !c.mined ? null : c.height + this.P.maturity })); }

  // Everything a reader needs to check one transaction against a header it already trusts, at height `at`.
  proof(id, at = this.chain.height) {
    const f = this.chain.tx(id); if (!f || f.h > at || at > this.chain.height) return null;
    let t = this.paths.get(f.node.id); if (!t) { const b = this.chain.block(f.node); t = { ids: b.txs.map((x) => x.id), ...rootsOf(b.txs) }; this.paths.set(f.node.id, t); if (this.paths.size > 200) this.paths.delete(this.paths.keys().next().value); }
    return { id, body: hex(f.tx.raw.subarray(0, f.tx.bodySize)), index: f.i, count: t.ids.length, path: merklePath(t.ids, f.i), sigRoot: t.sigRoot, header: hex(f.node.head), height: f.h, at, link: f.h < at ? this.chain.tree.path(f.h, at) : [] };
  }

  stats() {
    const { P, chain } = this, t = chain.tip, back = chain.main[Math.max(0, t.h - P.lwmaWindow)], secs = Math.max(1, t.time - back.time), day = chain.main.length > 1 ? this.#since(86_400) : 0, n = this.state.get('n') ?? { records: 0, attests: 0 };
    return {
      height: t.h, id: t.id, time: t.time, age: Math.max(0, chain.now() - t.time), bits: t.bits, difficulty: workOf(t.bits), next: workOf(chain.nextBits()), hashrate: t.h > 1 ? Number(t.work - back.work) / secs : 0, blockTime: t.h > 1 ? secs / Math.max(1, t.h - back.h) : null, target: P.blockTime, blocksToday: day,
      epoch: this.span(this.epoch), issued: emittedAt(P, t.h), supply: maxSupply(P), reward: rewardAt(P, t.h + 1), halving: { at: (Math.floor((t.h + 1) / P.halving) + 1) * P.halving, blocks: P.halving - ((t.h + 1) % P.halving) },
      records: n.records, attestations: n.attests, topics: chain.topics.size, files: this.files?.sizes.size ?? 0, waiting: this.pool.size, miners: new Set(chain.main.slice(-P.epochLen).filter((x) => x.h).map((x) => chain.block(x).txs[0].outputs[0].to)).size, addresses: chain.history.size,
    };
  }
  #since(seconds) { const from = this.chain.now() - seconds; let a = 0, b = this.chain.main.length; while (a < b) { const m = (a + b) >> 1; if (this.chain.main[m].time < from) a = m + 1; else b = m; } return this.chain.main.length - Math.max(1, a); }

  rules() {
    const { P } = this; return {
      network: P.id, networkId: hex(P.idHash), magic: hex(P.magic), genesis: this.chain.genesis.id, coin: P.coin, ticker: P.ticker, addressPrefix: P.hrp, unit: 100_000_000, blockTime: P.blockTime, epochBlocks: P.epochLen, maturity: P.maturity, reward: P.reward, halvingBlocks: P.halving, maxSupply: maxSupply(P),
      fees: { record: P.minFeePropose, attestation: P.minFeeAttest, transaction: P.minFeeTx, perByte: P.minFeePerByte }, minOutput: P.minOutput, topK: P.topK, limits: { topicBytes: P.maxTopicBytes, textBytes: P.maxTextBytes, txBytes: P.maxTxBytes, blockBytes: P.maxBlockBytes, blockTxs: P.maxBlockTxs, inputs: P.maxInputs, outputs: P.maxOutputs },
      difficulty: { window: P.lwmaWindow, medianTimeSpan: P.mtpWindow, maxDrift: P.maxDrift, floorBits: P.powLimit, startBits: P.startBits, work: 'sha256d' }, signatures: { 'slh-dsa-sha2-128s': { from: 0, keyBytes: 32, signatureBytes: 7856, context: 'writ/tx/v1' }, secp256k1: { from: 0, keyBytes: 33, signatureBytes: 64 } }, weight: 'fee',
    };
  }
}
export const target = (bits) => bitsToTarget(bits).toString(16).padStart(64, '0');
const printable = (b) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/[^\x20-\x7e]/g, ''); } catch { return ''; } };
