// A fast signer for SLH-DSA-SHA2-128s (FIPS 205). Signing means two million SHA-256 blocks, nearly all of them independent, so this runs
// four at a time in WebAssembly: the same signature, byte for byte, in a fraction of the time. It only signs. Whoever calls it checks the
// result with the ordinary library before letting it go, and signs the ordinary way where WebAssembly has no SIMD.
import { HASH4 } from './hash4.js';
import { sha256 } from './hash.js';
import { concat } from './bytes.js';

const N = 16, K = 14, A = 12, D = 7, H = 9, LEN = 35, W = 16;                          // the parameter set 128s
const WOTS = 0, WOTS_PK = 1, TREE = 2, FORS = 3, FORS_ROOTS = 4, WOTS_PRF = 5, FORS_PRF = 6;   // what an address is for
const MID = 0x000, STATE = 0x080, MSG = 0x100, ADDRESS = 0x200, STEP = 0x250, VALUE = 0x260;   // places in memory, as in tools/wasm.mjs
const IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

let core = null;
function load() {
  if (core) return core; const { exports: x } = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(HASH4), (c) => c.charCodeAt(0)))), m = new Uint32Array(x.memory.buffer);
  return (core = { m, chain: x.chain, compress: x.compress, at: { mid: MID / 4, state: STATE / 4, msg: MSG / 4, adr: ADDRESS / 4, step: STEP / 4, val: VALUE / 4 } });
}
export const fast = () => { try { load(); return true; } catch { return false; } };

const word = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const words = (b) => Uint32Array.from({ length: b.length / 4 }, (_, i) => word(b, i * 4));
const bytes = (w) => { const b = new Uint8Array(w.length * 4); w.forEach((v, i) => { b[i * 4] = v >>> 24; b[i * 4 + 1] = v >>> 16; b[i * 4 + 2] = v >>> 8; b[i * 4 + 3] = v; }); return b; };
function hmac(key, data) { const k = new Uint8Array(64); k.set(key); return sha256(concat(k.map((x) => x ^ 0x5c), sha256(concat(k.map((x) => x ^ 0x36), data)))); }

// Everything below works on vectors: the four 32-bit lanes of a vector belong to four independent hashes.
class Signer {
  constructor(pkSeed, skSeed) {
    Object.assign(this, load()); const { m, at } = this; this.sk = words(skSeed); const s = words(pkSeed);                       // the state after the block that holds the public seed
    IV.forEach((v, i) => this.fill(at.state + i * 4, v)); for (let i = 0; i < 16; i++) this.fill(at.msg + i * 4, i < 4 ? s[i] : 0); this.compress(STATE, MID); this.mid = m.slice(at.mid, at.mid + 32);
  }
  fill(i, v) { const { m } = this; m[i] = m[i + 1] = m[i + 2] = m[i + 3] = v; }
  // An address packed to 22 bytes: layer, 8 bytes of tree, type, key pair, chain or height, step or index. The last two bytes go with the data.
  address(layer, tree, type, pair, mid4) { const { at } = this, hi = Number(tree >> 32n), lo = Number(tree & 0xffffffffn); this.fill(at.adr, ((layer << 24) | (hi >>> 8)) >>> 0); this.fill(at.adr + 4, ((hi << 24) | (lo >>> 8)) >>> 0); this.fill(at.adr + 8, ((lo << 24) | (type << 16) | (pair >>> 16)) >>> 0); this.fill(at.adr + 12, ((pair << 16) | (mid4 >>> 16)) >>> 0); this.fill(at.adr + 16, (mid4 << 16) >>> 0); }
  type(t) { const { m, at } = this, v = ((m[at.adr + 8] & 0xff00ffff) | (t << 16)) >>> 0; this.fill(at.adr + 8, v); }
  secret() { const { m, at, sk } = this; for (let i = 0; i < 4; i++) this.fill(at.val + i * 4, sk[i]); }
  out(to, lane, o) { const { m, at } = this; for (let i = 0; i < 4; i++) to[o + i] = m[at.val + i * 4 + lane]; }

  // Hashes a long message that starts with the address: the public key of a one-time signature, the roots of the small trees. data(i) sets
  // the vector msg[j] to the i-th word of the message, each lane its own.
  long(count, data) {
    const { m, at } = this, total = 64 + 22 + count * 4, blocks = Math.ceil((22 + count * 4 + 9) / 64), v = new Uint32Array(4), p = new Uint32Array(4); let i = 0, from = MID;
    for (let b = 0; b < blocks; b++) {
      for (let j = 0; j < 16; j++) {
        const k = b * 16 + j, o = at.msg + j * 4; if (k < 5) { for (let l = 0; l < 4; l++) m[o + l] = m[at.adr + k * 4 + l]; continue; }
        if (k === blocks * 16 - 1) { this.fill(o, total * 8); continue; } const n = k - 5;                                     // each word joins half of one data word and half of the next
        if (n < count) { p.set(v); data(n, v); for (let l = 0; l < 4; l++) m[o + l] = (n ? p[l] << 16 : 0) | (v[l] >>> 16); } else if (n === count) { for (let l = 0; l < 4; l++) m[o + l] = (v[l] << 16) | 0x8000; } else this.fill(o, 0); i++;
      }
      this.compress(from, STATE); from = STATE;
    }
    return i;
  }

  // ---------- one-time signatures ----------
  // The public keys of four neighbouring leaves. `keep` collects the chain values that the signature of one of them needs.
  leaves(layer, tree, first, nodes) {
    const { m, at } = this, ends = (this.ends ??= new Uint32Array(LEN * 16)); this.address(layer, tree, WOTS_PRF, 0, 0); for (let l = 0; l < 4; l++) m[at.adr + 12 + l] = ((first + l) << 16) >>> 0;
    for (let c = 0; c < LEN; c++) { this.fill(at.adr + 16, (c << 16) >>> 0); this.fill(at.step, 0); this.type(WOTS_PRF); this.secret(); this.chain(1); this.type(WOTS); this.fill(at.step, 0); this.chain(W - 1); for (let i = 0; i < 16; i++) ends[c * 16 + i] = m[at.val + i]; }
    this.type(WOTS_PK); this.fill(at.adr + 16, 0); this.long(LEN * 4, (n, v) => { for (let l = 0; l < 4; l++) v[l] = ends[n * 4 + l]; }); for (let l = 0; l < 4; l++) for (let i = 0; i < 4; i++) nodes[(first + l) * 4 + i] = m[at.state + i * 4 + l];
  }
  wots(layer, tree, leaf, message, sig, o) {
    const digits = []; let sum = 0; for (const w of message) for (let s = 28; s >= 0; s -= 4) { const d = (w >>> s) & 15; digits.push(d); sum += 15 - d; } sum <<= 4; digits.push((sum >>> 12) & 15, (sum >>> 8) & 15, (sum >>> 4) & 15);
    const { m, at } = this; this.address(layer, tree, WOTS_PRF, leaf, 0);
    for (let c = 0; c < LEN; c += 4) { for (let l = 0; l < 4; l++) m[at.adr + 16 + l] = (Math.min(c + l, LEN - 1) << 16) >>> 0; this.type(WOTS_PRF); this.fill(at.step, 0); this.secret(); this.chain(1); this.type(WOTS); for (let k = 0; k < W; k++) { for (let l = 0; l < 4 && c + l < LEN; l++) if (digits[c + l] === k) this.out(sig, l, o + (c + l) * 4); if (k < W - 1) { this.fill(at.step, (k << 16) >>> 0); this.chain(1); } } }
  }

  // ---------- trees ----------
  // Fills nodes[height] level by level from the leaves up; parents are made four at a time. `offset` is where this tree's leaves start.
  grow(levels, heights, offset, setHeight) {
    const { m, at } = this;
    for (let h = 1; h <= heights; h++) {
      const below = levels[h - 1], n = below.length / 8, here = (levels[h] = new Uint32Array(n * 4)); setHeight(h);
      for (let i = 0; i < n; i += 4) {
        for (let j = 0; j < 5; j++) for (let l = 0; l < 4; l++) m[at.msg + j * 4 + l] = m[at.adr + j * 4 + l];
        for (let l = 0; l < 4; l++) { const k = Math.min(i + l, n - 1), idx = (offset >>> h) + k, b = k * 8; m[at.msg + 16 + l] = (m[at.adr + 16 + l] | (idx >>> 16)) >>> 0; m[at.msg + 20 + l] = ((idx << 16) | (below[b] >>> 16)) >>> 0; for (let j = 0; j < 7; j++) m[at.msg + 24 + j * 4 + l] = ((below[b + j] << 16) | (below[b + j + 1] >>> 16)) >>> 0; m[at.msg + 52 + l] = ((below[b + 7] << 16) | 0x8000) >>> 0; }
        this.fill(at.msg + 56, 0); this.fill(at.msg + 60, (64 + 22 + 32) * 8); this.compress(MID, STATE); for (let l = 0; l < 4 && i + l < n; l++) for (let j = 0; j < 4; j++) here[(i + l) * 4 + j] = m[at.state + j * 4 + l];
      }
    }
    return levels;
  }
  path(levels, index, heights, sig, o) { for (let h = 0; h < heights; h++) sig.set(levels[h].subarray(((index >>> h) ^ 1) * 4, ((index >>> h) ^ 1) * 4 + 4), o + h * 4); }
  xmss(layer, tree) { const leaves = new Uint32Array((1 << H) * 4); for (let i = 0; i < 1 << H; i += 4) this.leaves(layer, tree, i, leaves); return this.grow([leaves], H, 0, (h) => this.address(layer, tree, TREE, 0, h)); }

  fors(tree, pair, indices, sig, o) {
    const { m, at } = this, roots = new Uint32Array(K * 4);
    for (let t = 0; t < K; t++) {
      const offset = t << A, leaves = new Uint32Array(4 << A), pick = indices[t]; this.address(0, tree, FORS_PRF, pair, 0);
      for (let i = 0; i < 1 << A; i += 4) {
        for (let l = 0; l < 4; l++) { const idx = offset + i + l; m[at.adr + 16 + l] = idx >>> 16; m[at.step + l] = (idx << 16) >>> 0; } this.type(FORS_PRF); this.secret(); this.chain(1); if (pick >= i && pick < i + 4) this.out(sig, pick - i, o);
        this.type(FORS); this.chain(1); for (let l = 0; l < 4; l++) this.out(leaves, l, (i + l) * 4);
      }
      const levels = this.grow([leaves], A, offset, (h) => this.address(0, tree, FORS, pair, h)); this.path(levels, pick, A, sig, o + 4); roots.set(levels[A], t * 4); o += 4 + A * 4;
    }
    this.address(0, tree, FORS_ROOTS, pair, 0); this.long(K * 4, (n, v) => v.fill(roots[n])); return Uint32Array.from({ length: 4 }, (_, i) => m[at.state + i * 4]);
  }
}

// secretKey: the 64 bytes of FIPS 205 (secret seed, secret prf, public seed, public root) · random: 16 bytes
export function signFast(message, secretKey, { context = new Uint8Array(0), random }) {
  const part = (i) => secretKey.subarray(i * N, i * N + N), skSeed = part(0), skPrf = part(1), pkSeed = part(2), pkRoot = part(3), M = concat(Uint8Array.of(0, context.length), context, message);
  const R = hmac(skPrf, concat(random, M)).slice(0, N), inner = sha256(concat(R, pkSeed, pkRoot, M)), digest = sha256(concat(R, pkSeed, inner, new Uint8Array(4))).slice(0, 30);      // 21 bytes choose leaves, 7 the tree, 2 the key pair
  const indices = Array.from({ length: K }, (_, i) => { const o = (i * 3) >> 1; return i & 1 ? ((digest[o] & 15) << 8) | digest[o + 1] : (digest[o] << 4) | (digest[o + 1] >> 4); });
  let tree = 0n; for (let i = 21; i < 28; i++) tree = (tree << 8n) | BigInt(digest[i]); tree &= (1n << 54n) - 1n; let leaf = ((digest[28] << 8) | digest[29]) & 511;
  const s = new Signer(pkSeed, skSeed), sig = new Uint32Array(7_856 / 4); sig.set(words(R), 0); let o = 4, message4 = s.fors(tree, leaf, indices, sig, o); o += K * (1 + A) * 4;
  for (let layer = 0; layer < D; layer++) { const levels = s.xmss(layer, tree); s.wots(layer, tree, leaf, message4, sig, o); o += LEN * 4; s.path(levels, leaf, H, sig, o); o += H * 4; message4 = levels[H]; leaf = Number(tree & 511n); tree >>= 9n; }
  return bytes(sig);
}
// The key pair that belongs to 48 bytes of seed: secret seed, secret prf, public seed. Making it takes one of the seven trees.
export function keygenFast(seed) { const s = new Signer(seed.subarray(32, 48), seed.subarray(0, 16)), root = bytes(s.xmss(D - 1, 0n)[H]), publicKey = concat(seed.subarray(32, 48), root); return { publicKey, secretKey: concat(seed, root) }; }
