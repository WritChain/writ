// Merkle trees over 32-byte ids, shaped the way RFC 9162 does it: leaves and pairs are hashed under different first bytes and an odd
// entry is never doubled, so no two lists share a root.
import { sha256 } from './hash.js';
import { concat, hex, unhex } from './bytes.js';

const LEAF = Uint8Array.of(0), PAIR = Uint8Array.of(1);
export const leafHash = (id) => sha256(concat(LEAF, id)), pairHash = (a, b) => sha256(concat(PAIR, a, b));
export const split = (n) => { let k = 1; while (k * 2 < n) k *= 2; return k; };                // how many entries go to the left of a pair

function root(ids, from, to) {
  if (to - from === 0) return sha256(new Uint8Array(0));
  if (to - from === 1) return leafHash(ids[from]);
  const k = split(to - from); return pairHash(root(ids, from, from + k), root(ids, from + k, to));
}
export const merkleRoot = (hexIds) => hex(root(hexIds.map(unhex), 0, hexIds.length));

// The sibling hashes that lead from one entry to the root, from the bottom up. `hash(from, to)` names the root of a stretch of entries.
export function pathThrough(size, index, hash) {
  const out = [];
  (function walk(from, to) {
    if (to - from <= 1) return; const k = split(to - from);
    if (index - from < k) { walk(from, from + k); out.push(hex(hash(from + k, to))); } else { walk(from + k, to); out.push(hex(hash(from, from + k))); }
  })(0, size);
  return out;
}
export function merklePath(hexIds, index) { const ids = hexIds.map(unhex); return pathThrough(ids.length, index, (from, to) => root(ids, from, to)); }

// Recomputes the root from one entry, its place, the size of the list and the path. The caller compares it with the header.
export function rootFromPath(hexId, index, size, path) {
  if (!(Number.isInteger(index) && Number.isInteger(size) && index >= 0 && index < size)) throw new Error('index is outside the list');
  const sides = []; let from = 0, to = size;
  while (to - from > 1) { const k = split(to - from); if (index - from < k) { sides.push(1); to = from + k; } else { sides.push(0); from += k; } }
  if (sides.length !== path.length) throw new Error('path has the wrong length');
  let h = leafHash(unhex(hexId));
  sides.reverse().forEach((siblingIsRight, i) => { const s = unhex(path[i]); if (s.length !== 32) throw new Error('path entry is not a hash'); h = siblingIsRight ? pairHash(h, s) : pairHash(s, h); });
  return hex(h);
}

// The same tree while it only grows. Its peaks, the roots of its perfect parts from the largest down, are enough to add an entry and to
// name the root: about twenty hashes stand in for a million blocks.
export function grow(peaks, size, hexId) { const out = [...peaks]; let h = leafHash(unhex(hexId)); for (let n = size; n & 1; n >>>= 1) h = pairHash(out.pop(), h); out.push(h); return out; }
export function peaksRoot(peaks) { if (!peaks.length) return hex(sha256(new Uint8Array(0))); let h = peaks[peaks.length - 1]; for (let i = peaks.length - 2; i >= 0; i--) h = pairHash(peaks[i], h); return hex(h); }
