// Addresses: 20 bytes, written in bech32m (BIP 350) with the prefix "writ". The checksum catches a mistyped character.
import { hash160 } from './hash.js';
import { concat, hex, unhex } from './bytes.js';

const CHARS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l', CONST = 0x2bc830a3;
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values) {
  let c = 1;
  for (const v of values) { const top = c >>> 25; c = ((c & 0x1ffffff) << 5) ^ v; for (let i = 0; i < 5; i++) if ((top >>> i) & 1) c ^= GEN[i]; }
  return c >>> 0;
}
const expand = (hrp) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)];

function regroup(data, from, to, pad) {
  let acc = 0, bits = 0; const out = [], max = (1 << to) - 1;
  for (const v of data) { acc = (acc << from) | v; bits += from; while (bits >= to) { bits -= to; out.push((acc >> bits) & max); } acc &= (1 << bits) - 1; }
  if (pad) { if (bits) out.push((acc << (to - bits)) & max); } else if (bits >= from || acc) throw new Error('bad padding');
  return out;
}

export function encodeBech32m(hrp, words) {
  const check = polymod([...expand(hrp), ...words, 0, 0, 0, 0, 0, 0]) ^ CONST;
  return hrp + '1' + [...words, ...Array.from({ length: 6 }, (_, i) => (check >>> (5 * (5 - i))) & 31)].map((w) => CHARS[w]).join('');
}
export function decodeBech32m(text) {
  if (typeof text !== 'string' || text.length > 90 || (text !== text.toLowerCase() && text !== text.toUpperCase())) throw new Error('not an address');
  const s = text.toLowerCase(), cut = s.lastIndexOf('1'); if (cut < 1 || cut + 7 > s.length) throw new Error('not an address');
  const hrp = s.slice(0, cut), words = [...s.slice(cut + 1)].map((c) => CHARS.indexOf(c));
  if (words.includes(-1) || polymod([...expand(hrp), ...words]) !== CONST) throw new Error('address checksum does not match, check for a typo');
  return { hrp, words: words.slice(0, -6) };
}

// Two kinds of key can own an address. The kind is hashed in front of the key, so one can never be mistaken for the other.
export const SCHEME = Object.freeze({ CURVE: 1, HASH: 2 });   // secp256k1 ECDSA, SLH-DSA-SHA2-128s
export const SCHEME_NAME = { 1: 'secp256k1', 2: 'slh-dsa-sha2-128s' };

export const keyHash = (scheme, pub) => hex(hash160(concat(Uint8Array.of(scheme), pub)));            // 20 bytes as hex
export const toAddress = (P, h20) => encodeBech32m(P.hrp, regroup(unhex(h20), 8, 5, true));
export function fromAddress(P, text) {
  const { hrp, words } = decodeBech32m(String(text).trim()); if (hrp !== P.hrp) throw new Error(`this is not a ${P.hrp}1 address`);
  const b = regroup(words, 5, 8, false); if (b.length !== 20) throw new Error('not an address'); return hex(Uint8Array.from(b));
}
export const isAddress = (P, text) => { try { fromAddress(P, text); return true; } catch { return false; } };
