// Keys. A wallet is twelve words. They derive two keys: a hash-based one (SLH-DSA-SHA2-128s, FIPS 205), which rests on SHA-256 alone
// and is the default, and a secp256k1 one for software that only speaks elliptic curves.
import { secp256k1, slh_dsa_sha2_128s as slh, hkdf, generateMnemonic, mnemonicToSeedSync, validateMnemonic, wordlist } from './vendor/noble.js';
import { sha256, tagged } from './hash.js';
import { SCHEME, keyHash, toAddress } from './address.js';
import { utf8, hex, concat } from './bytes.js';
import { fast, signFast, keygenFast } from './fastslh.js';

export const TX_CONTEXT = utf8('writ/tx/v1');        // a transaction is signed under this FIPS 205 context and under no other
export const PUB_BYTES = { [SCHEME.CURVE]: 33, [SCHEME.HASH]: 32 }, SIG_BYTES = { [SCHEME.CURVE]: 64, [SCHEME.HASH]: 7_856 };

export const newWords = () => generateMnemonic(wordlist, 128);
export const cleanWords = (w) => String(w).trim().toLowerCase().split(/\s+/).join(' ');
export const wordsOk = (w) => validateMnemonic(cleanWords(w), wordlist);

const derive = (seed, label, bytes) => hkdf(sha256, seed, utf8('writ/wallet/v1'), utf8(label), bytes);

export function curveKey(secret) { const pub = secp256k1.getPublicKey(secret, true); return { scheme: SCHEME.CURVE, secret, pub, h20: keyHash(SCHEME.CURVE, pub) }; }
export function hashKey(seed48) { const k = fast() ? keygenFast(seed48) : slh.keygen(seed48); return { scheme: SCHEME.HASH, secret: k.secretKey, pub: k.publicKey, h20: keyHash(SCHEME.HASH, k.publicKey) }; }

// Both keys of a wallet. `only` skips the other one.
export function walletKeys(words, only) {
  if (!wordsOk(words)) throw new Error('these are not twelve valid words, check the spelling and the order');
  const seed = mnemonicToSeedSync(cleanWords(words)), out = {};
  if (only !== 'curve') out.hash = hashKey(derive(seed, 'slh-dsa-sha2-128s/0', 48));
  if (only !== 'hash') { for (let i = 0; ; i++) { const s = derive(seed, `secp256k1/${i}`, 32); if (secp256k1.utils.isValidSecretKey(s)) { out.curve = curveKey(s); break; } } }
  return out;
}

const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));
export function sign(key, digest) {
  if (key.scheme !== SCHEME.HASH) return secp256k1.sign(digest, key.secret, { prehash: false, lowS: true });
  const random = randomBytes(16);                                                               // fresh in every signature
  if (fast()) { const sig = signFast(digest, key.secret, { context: TX_CONTEXT, random }); if (verify(key.scheme, key.pub, sig, digest)) return sig; }        // no signature leaves unchecked
  return slh.sign(digest, key.secret, { context: TX_CONTEXT, extraEntropy: random });
}
export function verify(scheme, pub, sig, digest) {
  if (pub.length !== PUB_BYTES[scheme] || sig.length !== SIG_BYTES[scheme]) return false;
  try { return scheme === SCHEME.HASH ? slh.verify(sig, digest, pub, { context: TX_CONTEXT }) : secp256k1.verify(sig, digest, pub, { prehash: false, lowS: true }); } catch { return false; }
}

// What a key record commits to: the kind of key and the key. The key itself stays unseen until it first signs.
export const keyCommitment = (pub) => hex(tagged('writ/key/v1', concat(Uint8Array.of(SCHEME.HASH), pub)));
export const addressOf = (P, key) => toAddress(P, key.h20);
