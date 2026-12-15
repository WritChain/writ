// Transactions. A transaction spends coins, makes coins, pays a fee and may carry one record or one attestation. Its body names the
// addresses that spend and the fee in so many words, so whoever holds the body knows who wrote a record and what it weighs. The id is
// the hash of the body alone: nobody can change an id by touching a signature. A second id covers the signatures too, and the block
// header commits to both.
import { Writer, Reader, hex, unhex, isHash, concat } from './bytes.js';
import { tagged } from './hash.js';
import { PUB_BYTES, SIG_BYTES } from './keys.js';

export { isHash };
export const COINBASE = 0, SPEND = 1;
export const KEY_TOPIC = 'writ.key', KEY_TEXT = 'slh-dsa-sha2-128s';     // a record in this topic moves an address to a new key

// Body
//   version u8 · kind u8
//   coinbase: height u32 · extra (count, bytes) · outputs
//   spend:    inputs (count, [txid 32, index u32]) · spenders (count, [address 20]) · outputs · fee u64 · first valid height u32 · payload
//   outputs:  count, [value u64, address 20]
//   payload:  0 | 1 topic, hash 32, text, last epoch u32 | 2 record id 32, score i32, confidence u8
// Signatures follow the body of a spend, one for each spender in the same order: kind u8 · public key · signature
function writeBody(w, tx) {
  w.u8(tx.version).u8(tx.kind);
  if (tx.kind === COINBASE) w.u32(tx.height).count(tx.extra.length).raw(tx.extra);
  else {
    w.count(tx.inputs.length); for (const i of tx.inputs) w.raw(unhex(i.tx)).u32(i.out);
    w.count(tx.from.length); for (const a of tx.from) w.raw(unhex(a));
  }
  w.count(tx.outputs.length); for (const o of tx.outputs) w.u64(o.value).raw(unhex(o.to));
  if (tx.kind === COINBASE) return w;
  w.u64(tx.fee).u32(tx.lock);
  const a = tx.app;
  if (!a) w.u8(0);
  else if (a.type === 'propose') w.u8(1).str(a.topic).raw(unhex(a.hash)).str(a.text).u32(a.expires);
  else if (a.type === 'attest') w.u8(2).raw(unhex(a.record)).i32(a.score).u8(a.confidence);
  else throw new Error('unknown payload');
  return w;
}
export const bodyBytes = (tx) => writeBody(new Writer(512), tx).done();
export const signatureBytes = ({ scheme, pub, sig }) => concat(Uint8Array.of(scheme), pub, sig);

function readBody(P, r) {
  const tx = { version: r.u8(), kind: r.u8() };
  if (tx.version !== 1) throw new Error('unknown transaction version');
  if (tx.kind === COINBASE) { tx.height = r.u32(); tx.extra = r.raw(r.count(P.maxExtraBytes)); }
  else if (tx.kind === SPEND) {
    const n = r.count(P.maxInputs); tx.inputs = []; for (let i = 0; i < n; i++) tx.inputs.push({ tx: hex(r.raw(32)), out: r.u32() });
    const k = r.count(P.maxInputs); tx.from = []; for (let i = 0; i < k; i++) tx.from.push(hex(r.raw(20)));
  } else throw new Error('unknown transaction kind');
  const n = r.count(P.maxOutputs); tx.outputs = []; for (let i = 0; i < n; i++) tx.outputs.push({ value: r.u64(), to: hex(r.raw(20)) });
  if (tx.kind === COINBASE) return tx;
  tx.fee = r.u64(); tx.lock = r.u32(); const tag = r.u8();
  if (tag === 0) tx.app = null;
  else if (tag === 1) tx.app = { type: 'propose', topic: r.str(P.maxTopicBytes), hash: hex(r.raw(32)), text: r.str(P.maxTextBytes), expires: r.u32() };
  else if (tag === 2) tx.app = { type: 'attest', record: hex(r.raw(32)), score: r.i32(), confidence: r.u8() };
  else throw new Error('unknown payload');
  return tx;
}
export function readTx(P, r) {
  const at = r.n, tx = readBody(P, r), bodyEnd = r.n;
  if (tx.kind === SPEND) tx.sigs = tx.from.map(() => { const scheme = r.u8(); if (!PUB_BYTES[scheme]) throw new Error('unknown kind of signature'); return { scheme, pub: r.raw(PUB_BYTES[scheme]), sig: r.raw(SIG_BYTES[scheme]) }; });
  return seal(P, tx, r.b.slice(at, r.n), bodyEnd - at);
}
export function decodeTx(P, bytes) { const r = new Reader(bytes), tx = readTx(P, r); r.end(); return tx; }
// A body on its own, as light clients get it: everything the transaction says, and its id.
export function decodeBody(P, bytes) { const r = new Reader(bytes), tx = readBody(P, r); r.end(); tx.id = idOf(P, bytes); return tx; }

// Attaches the bytes and the two ids. The network's id goes into both, so a transaction of one network means nothing on another.
const idOf = (P, body) => hex(tagged('writ/tx', P.idHash, body));
function seal(P, tx, raw, bodyEnd) { tx.raw = raw; tx.size = raw.length; tx.bodySize = bodyEnd; tx.id = idOf(P, raw.subarray(0, bodyEnd)); tx.full = hex(tagged('writ/full-tx', P.idHash, raw)); return tx; }
export function sealTx(P, tx) { const body = bodyBytes(tx); return seal(P, tx, concat(body, ...(tx.sigs ?? []).map(signatureBytes)), body.length); }
export const bodyId = (P, tx) => idOf(P, bodyBytes(tx));

// The 32 bytes every signature on a transaction covers.
export const signingDigest = (txid) => tagged('writ/sign/v1', unhex(txid));

export const makeCoinbase = (P, { height, to, value, extra = new Uint8Array(0) }) => sealTx(P, { version: 1, kind: COINBASE, height, extra, outputs: [{ value, to }] });

// How many bytes a transaction will take once signed, from the kinds of key that will sign it.
export const sizeWith = (tx, schemes) => writeBody(new Writer(512), tx).n + schemes.reduce((n, s) => n + 1 + PUB_BYTES[s] + SIG_BYTES[s], 0);
