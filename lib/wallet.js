// Building and signing transactions, wherever the key lives. A draft is made from an address's coins, its 32-byte digest is signed, and the
// signature is attached; the digest is all a signer has to see.
import { SPEND, bodyId, sealTx, signingDigest, sizeWith } from './tx.js';
import { SCHEME } from './address.js';
import { sign } from './keys.js';
import { minFee } from './rules.js';

// coins: [{ tx, out, value, to, height, mined, waiting }] · pay: [{ to, value }] · app: a record or attestation
// fee: what to pay; never less than the rules ask. For an attestation the fee is its weight.
export function draftTx(P, { coins, from, scheme = SCHEME.HASH, pay = [], app = null, fee = 0n, lock = 0, height = Infinity, all = false }) {
  const usable = coins.filter((c) => c.to === from && (!c.mined || height + 1 - c.height >= P.maturity))
    .sort((a, b) => (!!a.waiting - !!b.waiting) || (a.value > b.value ? -1 : a.value < b.value ? 1 : 0));             // settled coins first, large ones first
  const make = (picked, outputs) => ({ version: 1, kind: SPEND, inputs: picked.map((c) => ({ tx: c.tx, out: c.out })), from: [from], outputs, fee: 0n, lock, app });
  const floor = (tx) => { const f = minFee(P, tx, sizeWith(tx, [scheme])); return fee > f ? fee : f; };
  const done = (tx, f) => { tx.fee = f; const id = bodyId(P, tx); return { tx, fee: f, from, scheme, id, digest: signingDigest(id) }; };
  const wanted = pay.reduce((n, o) => n + (o.value ?? 0n), 0n);

  if (all) {                                                        // send everything an address holds
    const picked = usable.slice(0, P.maxInputs), sum = picked.reduce((n, c) => n + c.value, 0n), tx = make(picked, [{ to: pay[0].to, value: 0n }]), f = floor(tx);
    if (sum < f + P.minOutput) throw new Error('there is not enough to cover the fee'); tx.outputs[0].value = sum - f; return done(tx, f);
  }
  const picked = []; let sum = 0n;
  for (const c of usable) {
    if (picked.length === P.maxInputs) break; picked.push(c); sum += c.value;
    const tx = make(picked, [...pay, { to: from, value: P.minOutput }]), f = floor(tx), change = sum - wanted - f;
    if (change >= P.minOutput) { tx.outputs[pay.length].value = change; return done(tx, f); }
    if (pay.length && sum - wanted >= floor(make(picked, pay))) return done(make(picked, pay), sum - wanted);             // change too small to keep goes to the miner
  }
  const short = wanted + floor(make(picked.length ? picked : [{ tx: '0'.repeat(64), out: 0 }], [...pay, { to: from, value: P.minOutput }])) + (pay.length ? 0n : P.minOutput) - sum;
  const e = new Error(usable.length ? 'not enough coins' : 'this address holds no coins it can spend yet'); e.short = short; throw e;
}

export const attachSignature = (P, draft, { scheme, pub, sig }) => sealTx(P, { ...draft.tx, sigs: [{ scheme, pub, sig }] });
export const signDraft = (P, draft, key) => attachSignature(P, draft, { scheme: key.scheme, pub: key.pub, sig: sign(key, draft.digest) });
