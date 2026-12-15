// The tree over every block id of the best chain, kept whole, so that the node can prove any block against any later header at once.
import { unhex } from '../lib/bytes.js';
import { leafHash, pairHash, split, pathThrough } from '../lib/merkle.js';

export class Tree {
  constructor() { this.size = 0; this.levels = []; }
  #put(level, i, h) { let b = this.levels[level]; if (!b || (i + 1) * 32 > b.length) { const bigger = Buffer.alloc(b ? b.length * 2 : 32 * 64); if (b) b.copy(bigger); this.levels[level] = b = bigger; } b.set(h, i * 32); }
  #at(level, i) { return new Uint8Array(this.levels[level].subarray(i * 32, i * 32 + 32)); }
  push(hexId) { let h = leafHash(unhex(hexId)), i = this.size++, level = 0; this.#put(0, i, h); while (i & 1) { h = pairHash(this.#at(level, i - 1), h); i >>>= 1; this.#put(++level, i, h); } }
  pop() { this.size--; }                                     // what rested on it is written anew when its place fills again
  // The roots of the perfect parts of the first `size` entries, largest first.
  peaks(size) { const out = []; let at = 0; for (let level = 31 - Math.clz32(size); level >= 0; level--) if (size & (1 << level)) { out.push(this.#at(level, at >>> level)); at += 1 << level; } return out; }
  #hash(from, to) { const n = to - from, level = 31 - Math.clz32(n); if (n === 1 << level && from % n === 0) return this.#at(level, from / n); const k = split(n); return pairHash(this.#hash(from, from + k), this.#hash(from + k, to)); }
  // The path from block `index` to the root over the first `size` blocks: the root that the header of block `size` carries.
  path(index, size = this.size) { if (!(index >= 0 && index < size && size <= this.size)) throw new Error('no such block in that tree'); return pathThrough(size, index, (from, to) => this.#hash(from, to)); }
}
