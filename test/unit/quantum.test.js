import test from 'node:test'; import assert from 'node:assert/strict'; import crypto from 'node:crypto';
import { slh_dsa_sha2_128s as slh } from '../../lib/vendor/noble.js';
import { fast, signFast, keygenFast } from '../../lib/fastslh.js';
import { sign, verify, keyCommitment, walletKeys, newWords, TX_CONTEXT, SIG_BYTES } from '../../lib/keys.js';
import { KEY_TOPIC, KEY_TEXT, signingDigest, sealTx } from '../../lib/tx.js';
import { SCHEME, keyHash, toAddress } from '../../lib/address.js';
import { RuleError } from '../../lib/rules.js';
import { draftTx, signDraft } from '../../lib/wallet.js';
import { world, curve, hashed, hashOf, seed, P, COIN } from '../helpers.js';

// Spends an address with a key of the caller's choice.
const spendAs = (w, key, from, o) => signDraft(P, draftTx(P, { coins: w.pool.coinsOf(from), from, scheme: key.scheme, height: w.chain.height, ...o }), key);

const refused = (w, tx, why) => assert.throws(() => w.pool.add(tx), (e) => e instanceof RuleError && why.test(e.message), why);
// The same keys in OpenSSL's clothes, so that a second, unrelated implementation can check our signatures and we can check its own.
const spki = (pub) => crypto.createPublicKey({ key: Buffer.concat([Buffer.from('3030300b0609608648016503040314032100', 'hex'), pub]), format: 'der', type: 'spki' });
const pkcs8 = (sec) => crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('3052020100300b06096086480165030403140440', 'hex'), sec]), format: 'der', type: 'pkcs8' });

test('hash-based signatures agree with OpenSSL in both directions', () => {
  const k = hashed('quantum'), digest = new Uint8Array(crypto.createHash('sha256').update('a transaction').digest()), ours = sign(k, digest); assert.equal(ours.length, SIG_BYTES[SCHEME.HASH]);
  assert.ok(crypto.verify(null, digest, { key: spki(k.pub), context: TX_CONTEXT }, ours), 'OpenSSL accepts ours');
  const theirs = new Uint8Array(crypto.sign(null, digest, { key: pkcs8(k.secret), context: Buffer.from(TX_CONTEXT) })); assert.ok(verify(SCHEME.HASH, k.pub, theirs, digest), 'we accept OpenSSL');
  const bent = ours.slice(); bent[4_000] ^= 1; assert.ok(!verify(SCHEME.HASH, k.pub, bent, digest)); assert.ok(!crypto.verify(null, digest, { key: spki(k.pub), context: TX_CONTEXT }, bent));
  assert.ok(!slh.verify(ours, digest, k.pub), 'a transaction signature means nothing without its context'); assert.ok(!slh.verify(ours, digest, k.pub, { context: new TextEncoder().encode('writ/login/v1') }));
  assert.ok(!verify(SCHEME.HASH, k.pub, ours, signingDigest(hashOf('another'))));
});

test('the fast signer gives the very same signature as the library, byte for byte', () => {
  assert.ok(fast(), 'this machine has SIMD'); for (let i = 0; i < 2; i++) {
    const seed48 = new Uint8Array(crypto.randomBytes(48)), ours = keygenFast(seed48), theirs = slh.keygen(seed48); assert.deepEqual(ours, theirs); const message = new Uint8Array(crypto.randomBytes(i ? 500 : 32)), random = new Uint8Array(crypto.randomBytes(16)), context = i ? TX_CONTEXT : new Uint8Array(0);
    const a = signFast(message, ours.secretKey, { context, random }); assert.deepEqual(a, slh.sign(message, ours.secretKey, { context, extraEntropy: random })); assert.ok(crypto.verify(null, message, { key: spki(ours.publicKey), context: Buffer.from(context) }, a));
  }
});

test('twelve words give the same two addresses every time, and only valid words do', () => {
  const words = newWords(); assert.equal(words.split(' ').length, 12); const a = walletKeys(words), b = walletKeys('  ' + words.toUpperCase().replace(/ /g, '   ') + ' '); assert.equal(a.hash.h20, b.hash.h20); assert.equal(a.curve.h20, b.curve.h20); assert.notEqual(a.hash.h20, a.curve.h20);
  assert.throws(() => walletKeys('abandon '.repeat(12)), /twelve valid words/); const fixed = walletKeys('legal winner thank year wave sausage worth useful legal winner thank yellow', 'curve'); assert.equal(fixed.hash, undefined); assert.equal(toAddress(P, fixed.curve.h20), 'writ1' + toAddress(P, fixed.curve.h20).slice(5));
  assert.notEqual(keyHash(1, new Uint8Array(32)), keyHash(2, new Uint8Array(32)), 'the kind of key is part of the address');
});

test('a hash-based address receives, writes and attests', () => {
  const w = world(), q = hashed('q1'), m = curve('m'); w.mine(5); w.fund([q, m]); const r = w.propose(q, 'pq/demo', 'signed with hashes only'); assert.ok(r.size > 7_856 && r.size < 8_200, `${r.size} bytes`); w.mine(); assert.equal(w.chain.state.get('r|' + r.id).author, q.h20);
  const bad = sealTx(P, { ...w.build(q, { pay: [{ to: m.h20, value: COIN }] }) }); bad.sigs[0].sig[100] ^= 1; refused(w, sealTx(P, bad), /signature does not verify/);
});

test('one signature covers every coin of an address', () => {
  const w = world(), q = hashed('q1'); w.mine(10); w.fund([q]); w.fund([q]); w.fund([q]); const tx = w.build(q, { all: true, pay: [{ to: curve('z').h20 }] }); assert.equal(tx.inputs.length, 3); assert.equal(tx.sigs.length, 1); assert.ok(tx.size < 8_200); w.pool.add(tx); w.mine(); assert.equal(w.balance(q), 0n);
});

test('a key record moves an address to a new key, and the old key is finished', () => {
  const w = world(), old = curve('old'), next = hashed('next'), other = hashed('q1'); w.mine(5); w.fund([old], 5n * COIN); w.fund([old], 5n * COIN);
  const record = (hash, text = KEY_TEXT) => ({ type: 'propose', topic: KEY_TOPIC, text, hash, expires: 900 });
  refused(w, w.build(old, { app: record(keyCommitment(next.pub), 'rsa') }), /text is exactly/);
  const waiting = w.send(old, { pay: [{ to: curve('z').h20, value: COIN }] }), move = w.send(old, { app: record(keyCommitment(next.pub)) }); w.mine(); assert.ok(w.chain.tx(waiting.id) && w.chain.tx(move.id), 'what was signed before the move still lands'); assert.equal(w.chain.state.get('k|' + old.h20).commit, keyCommitment(next.pub));
  refused(w, w.build(old, { pay: [{ to: curve('thief').h20, value: COIN }] }), /moved to a new key/);
  refused(w, spendAs(w, other, old.h20, { pay: [{ to: other.h20, value: COIN }] }), /moved to a new key/); const ok = spendAs(w, next, old.h20, { pay: [{ to: next.h20, value: COIN }] }); w.pool.add(ok); w.mine(); assert.equal(w.balance(next), COIN);
  // and the new key can move it again
  const again = spendAs(w, next, old.h20, { app: record(keyCommitment(other.pub)) }); w.pool.add(again); w.mine(); refused(w, spendAs(w, next, old.h20, { pay: [{ to: next.h20, value: COIN }] }), /moved to a new key/); const last = spendAs(w, other, old.h20, { pay: [{ to: other.h20, value: COIN }] }); w.pool.add(last); w.mine(); assert.equal(w.balance(other), COIN);
  assert.equal(w.chain.state.get('r|' + again.id).author, old.h20, 'the author is the address, not the key');
});
test('a key move is undone with its block', () => {
  const a = world(), b = world(), old = curve('old'); a.mine(5); a.fund([old]); for (const n of a.chain.main.slice(1)) b.chain.addBlock(a.chain.rawBlock(n)); b.tick(a.time - b.time); const at = a.chain.height;
  a.send(old, { app: { type: 'propose', topic: KEY_TOPIC, text: KEY_TEXT, hash: keyCommitment(seed('x')), expires: 900 } }); a.mine(); assert.ok(a.chain.state.get('k|' + old.h20)); b.mine(2, curve('o').h20); a.pool.txs.clear(); for (const n of b.chain.main.slice(at + 1)) a.chain.addBlock(b.chain.rawBlock(n)); assert.equal(a.chain.state.get('k|' + old.h20), undefined);
});
