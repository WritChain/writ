// Hashes. Everything that is signed or identified goes through a tagged hash, so bytes made for one purpose can never stand for another.
import { sha256, ripemd160 } from './vendor/noble.js';
import { concat, utf8 } from './bytes.js';

export { sha256 };
export const sha256d = (b) => sha256(sha256(b));
export const hash160 = (b) => ripemd160(sha256(b));

const prefixes = new Map();
export function tagged(tag, ...parts) {
  let p = prefixes.get(tag);
  if (!p) { const t = sha256(utf8(tag)); prefixes.set(tag, p = concat(t, t)); }
  return sha256(concat(p, ...parts));
}
