// Blocks: a header and its transactions, the coinbase first.
import { Writer, Reader, hex, unhex, utf8 } from './bytes.js';
import { encodeHeader, decodeHeader, headerId, HEADER_BYTES } from './header.js';
import { readTx, makeCoinbase } from './tx.js';
import { merkleRoot, peaksRoot } from './merkle.js';
import { tagged } from './hash.js';

export function encodeBlock(header, txs) { const w = new Writer(4096).raw(header).count(txs.length); for (const t of txs) w.raw(t.raw); return w.done(); }
export function decodeBlock(P, raw) {
  if (raw.length > P.maxBlockBytes) throw new Error('block is too large');
  const r = new Reader(raw), head = r.raw(HEADER_BYTES), n = r.count(P.maxBlockTxs), txs = [];
  for (let i = 0; i < n; i++) txs.push(readTx(P, r));
  r.end(); return { id: headerId(head), head, header: decodeHeader(head), txs, size: raw.length };
}
// The header's body root joins two trees: one over the transaction ids, one over the ids that cover the signatures as well. A light client
// follows the first and takes the second as it is.
export const bodyRoot = (txRoot, sigRoot) => hex(tagged('writ/body', unhex(txRoot), unhex(sigRoot)));
export function rootsOf(txs) { const txRoot = merkleRoot(txs.map((t) => t.id)), sigRoot = merkleRoot(txs.map((t) => t.full)); return { txRoot, sigRoot, root: bodyRoot(txRoot, sigRoot) }; }

// Block 0. It pays nobody, and its text names the Bitcoin block that was newest when it was made, so it cannot be older than that.
const made = new Map();
export function genesis(P) {
  if (made.has(P)) return made.get(P);
  const cb = makeCoinbase(P, { height: 0, to: '0'.repeat(40), value: 0n, extra: utf8(P.genesis.extra) }), txs = [cb], { root } = rootsOf(txs);
  const head = encodeHeader({ version: P.version, prev: hex(tagged('writ/before-genesis', P.idHash)), root, history: peaksRoot([]), time: P.genesis.time, bits: P.startBits, nonce: unhex(P.genesis.nonce || '0'.repeat(16)) });
  const g = { id: headerId(head), head, header: decodeHeader(head), txs, raw: encodeBlock(head, txs) }; made.set(P, g); return g;
}
