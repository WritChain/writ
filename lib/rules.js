// The rules a transaction has to pass. The first half needs nothing but the transaction; the second half needs the coins and records
// that exist before it. Both run in the node, and the first half runs in the browser as well.
import { COINBASE, SPEND, KEY_TOPIC, KEY_TEXT, signingDigest } from './tx.js';
import { SCHEME, keyHash } from './address.js';
import { verify, keyCommitment } from './keys.js';
import { epochOf, maxSupply } from './params.js';
import { utf8, ZERO32 } from './bytes.js';

export class RuleError extends Error { constructor(m) { super(m); this.name = 'RuleError'; } }
const need = (ok, why) => { if (!ok) throw new RuleError(why); };

const TOPIC = /^[a-z0-9][a-z0-9._:\/-]*$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
export const topicOk = (P, t) => typeof t === 'string' && TOPIC.test(t) && utf8(t).length <= P.maxTopicBytes;
export const textOk = (P, t) => typeof t === 'string' && t.isWellFormed() && !CONTROL.test(t) && /[^ ]/.test(t) && utf8(t).length <= P.maxTextBytes;

const supply = new Map(); const ceiling = (P) => { if (!supply.has(P)) supply.set(P, maxSupply(P)); return supply.get(P); };

// The least a transaction may pay: the flat floor, the floor by size, and the price of the record or attestation it carries.
export function minFee(P, tx, size = tx.size) {
  let f = P.minFeeTx; const bySize = BigInt(size) * P.minFeePerByte; if (bySize > f) f = bySize;
  const app = tx.app ? (tx.app.type === 'propose' ? P.minFeePropose : P.minFeeAttest) : 0n;
  return app > f ? app : f;
}

export function checkShape(P, tx) {
  need(tx.size <= P.maxTxBytes, `transaction is larger than ${P.maxTxBytes} bytes`);
  if (tx.kind === COINBASE) { need(tx.outputs.length === 1, 'a coinbase has exactly one output'); need(tx.extra.length <= P.maxExtraBytes, 'coinbase text is too long'); return; }
  need(tx.kind === SPEND, 'unknown transaction kind');
  need(tx.inputs.length >= 1, 'no inputs'); need(tx.inputs.length <= P.maxInputs, 'too many inputs');
  need(tx.outputs.length >= 1, 'no outputs'); need(tx.outputs.length <= P.maxOutputs, 'too many outputs');
  const seen = new Set(); for (const i of tx.inputs) { const k = i.tx + ':' + i.out; need(!seen.has(k), 'the same coin is spent twice'); seen.add(k); }
  need(tx.from.length >= 1, 'no spender'); need(new Set(tx.from).size === tx.from.length, 'the same spender is named twice'); need(tx.sigs.length === tx.from.length, 'there must be exactly one signature for each address that spends');
  need(tx.fee <= ceiling(P), 'the fee exceeds the supply'); let sum = tx.fee; for (const o of tx.outputs) { need(o.value >= P.minOutput, 'an output is below 0.0001'); sum += o.value; need(sum <= ceiling(P), 'outputs exceed the supply'); }
  const floor = minFee(P, tx); need(tx.fee >= floor, `the fee is below the minimum for this transaction (${floor} units)`);
  const a = tx.app; if (!a) return;
  if (a.type === 'propose') {
    need(topicOk(P, a.topic), 'topic must be 1 to 128 bytes of a-z 0-9 . _ : / - and start with a letter or a digit');
    need(textOk(P, a.text), 'text must be 1 to 512 bytes, not only spaces, without control characters');
    need(a.hash !== ZERO32, 'the record hash is all zero');
    if (a.topic === KEY_TOPIC) need(a.text === KEY_TEXT, `a key record's text is exactly ${KEY_TEXT}`);
  } else { need(a.record !== ZERO32, 'the record id is all zero'); need(a.confidence <= 100, 'confidence runs from 0 to 100'); }
}

// The addresses a transaction spends from, in the order its inputs first name them. The first one is the author of what it carries.
export function ownersOf(coins) { const out = []; for (const c of coins) if (!out.includes(c.to)) out.push(c.to); return out; }

export function checkAgainst(P, view, tx, height, { signaturesKnown = false } = {}) {
  need(height >= tx.lock, `not valid before block ${tx.lock}`);
  let sum = 0n; const coins = [];
  for (const i of tx.inputs) {
    const c = view.get(`c|${i.tx}|${i.out}`); need(c, 'a coin it spends does not exist or is already spent');
    if (c.mined) need(height - c.height >= P.maturity, `a block reward can be spent ${P.maturity} blocks after its block`);
    sum += c.value; coins.push(c);
  }
  const owners = ownersOf(coins); need(owners.length === tx.from.length && owners.every((a, i) => a === tx.from[i]), 'the spenders it names are not the owners of its coins');
  const out = tx.outputs.reduce((n, o) => n + o.value, tx.fee); need(sum >= out, 'outputs and fee exceed inputs'); need(sum === out, 'inputs are larger than outputs and fee');
  const digest = signaturesKnown ? null : signingDigest(tx.id);
  owners.forEach((from, i) => {
    const s = tx.sigs[i], bound = view.get('k|' + from);
    // once an address has a key record, only the key that record commits to can spend from it
    if (bound) need(s.scheme === SCHEME.HASH && keyCommitment(s.pub) === bound.commit, 'this address moved to a new key and the signature is by another one');
    else need(keyHash(s.scheme, s.pub) === from, 'the public key does not belong to the address');
    if (digest) need(verify(s.scheme, s.pub, s.sig, digest), 'a signature does not verify');
  });
  const epoch = epochOf(P, height), a = tx.app;
  if (a?.type === 'propose') need(a.expires >= epoch, `the record expires in epoch ${a.expires}, which is already over`);
  if (a?.type === 'attest') { const r = view.get('r|' + a.record); need(r, 'the record it attests to does not exist'); need(epoch <= r.expires, `the record stopped taking attestations after epoch ${r.expires}`); }
  return { fee: tx.fee, author: owners[0] };
}
