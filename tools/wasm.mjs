// Writes two small WebAssembly modules, assembled here instruction by instruction, that run SHA-256 on four inputs at once.
//   lib/kernel.js   mine      tests four nonces at a time against the first word of the target
//   lib/hash4.js    compress  one SHA-256 block on four messages · chain  the repeated hash that SLH-DSA signatures are made of
//   node tools/wasm.mjs
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
const IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

// ---------- a very small assembler ----------
const leb = (n) => { const out = []; n >>>= 0; do { let b = n & 127; n >>>= 7; if (n) b |= 128; out.push(b); } while (n); return out; };
const sleb = (n) => { const out = []; n |= 0; for (;;) { const b = n & 127; n >>= 7; if ((n === 0 && !(b & 64)) || (n === -1 && b & 64)) { out.push(b); return out; } out.push(b | 128); } };
const le32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const I32 = 0x7f, V128 = 0x7b, simd = (op, ...rest) => [0xfd, ...leb(op), ...rest];

class Fn {
  constructor(params, results) { this.params = params; this.results = results; this.locals = []; this.code = []; }
  local(type = V128) { this.locals.push(type); return this.params.length + this.locals.length - 1; }
  emit(...b) { for (const x of b) Array.isArray(x) ? this.code.push(...x) : this.code.push(x); return this; }
  get(i) { return this.emit(0x20, leb(i)); } set(i) { return this.emit(0x21, leb(i)); } tee(i) { return this.emit(0x22, leb(i)); }
  i32(n) { return this.emit(0x41, sleb(n)); }
  vec(n) { return this.emit(simd(0x0c, ...le32(n), ...le32(n), ...le32(n), ...le32(n))); }
  splatFrom(addr) { return this.i32(addr).emit(simd(0x09, 2, 0)); }
  load(addr) { return this.i32(0).emit(simd(0x00, 4, ...leb(addr))); } loadAt(local, offset) { return this.get(local).emit(simd(0x00, 4, ...leb(offset))); }
  store(addr, from) { return this.i32(0).get(from).emit(simd(0x0b, 4, ...leb(addr))); } storeAt(local, offset, from) { return this.get(local).get(from).emit(simd(0x0b, 4, ...leb(offset))); }
  add() { return this.emit(simd(0xae)); } xor() { return this.emit(simd(0x51)); } or() { return this.emit(simd(0x50)); } and() { return this.emit(simd(0x4e)); } pick() { return this.emit(simd(0x52)); }
  shl(n) { return this.i32(n).emit(simd(0xab)); } shr(n) { return this.i32(n).emit(simd(0xad)); }
  rot(x, n) { return this.get(x).shr(n).get(x).shl(32 - n).or(); }
  body() { const ls = []; for (const t of this.locals) { const last = ls[ls.length - 1]; if (last && last[1] === t) last[0]++; else ls.push([1, t]); } const b = [...leb(ls.length), ...ls.flatMap(([n, t]) => [...leb(n), t]), ...this.code, 0x0b]; return [...leb(b.length), ...b]; }
}

// One SHA-256 block over vectors. `s` are eight locals holding the working state, `w` sixteen locals holding the message; both are overwritten.
// Registers are renamed instead of moved, so the caller gets back where each letter ended up.
function rounds(f, s, w, t, from = 0, to = 64) {
  let [a, b, c, d, e, g1, g2, h] = s;
  for (let i = from; i < to; i++) {
    const x = w[i & 15];
    if (i >= 16) {                                                                                    // w[i] = w[i-16] + s0(w[i-15]) + w[i-7] + s1(w[i-2])
      const p = w[(i + 1) & 15], q = w[(i + 14) & 15];
      f.get(x).rot(p, 7).rot(p, 18).xor().get(p).shr(3).xor().add().get(w[(i + 9) & 15]).add().rot(q, 17).rot(q, 19).xor().get(q).shr(10).xor().add().set(x);
    }
    f.get(h).rot(e, 6).rot(e, 11).xor().rot(e, 25).xor().add().get(g1).get(g2).get(e).pick().add().vec(K[i]).add().get(x).add().set(t);      // t1; choose(e, f, g) is one instruction
    f.get(d).get(t).add().set(d);
    f.get(t).rot(a, 2).rot(a, 13).xor().rot(a, 22).xor().add().get(c).get(a).get(a).get(b).xor().pick().add().set(h);                        // majority picks c where a and b differ
    [a, b, c, d, e, g1, g2, h] = [h, a, b, c, d, e, g1, g2];
  }
  return [a, b, c, d, e, g1, g2, h];
}

// ---------- mine(start, batches) -> nonce or -1 ----------
// Memory: 0 midstate after the first 64 header bytes (8 words) · 32 the next eleven message words and the fixed half of the nonce (12 words) · 80 first target word
function mine() {
  const f = new Fn([I32, I32], [I32]), START = 0, LEFT = 1, mid = Array.from({ length: 8 }, () => f.local()), msg = Array.from({ length: 12 }, () => f.local()), pre = Array.from({ length: 8 }, () => f.local());
  const s = Array.from({ length: 8 }, () => f.local()), w = Array.from({ length: 16 }, () => f.local()), t = f.local(), nonce = f.local(), limit = f.local(), hit = f.local(I32);
  mid.forEach((l, i) => f.splatFrom(i * 4).set(l)); msg.forEach((l, i) => f.splatFrom(32 + i * 4).set(l)); f.splatFrom(80).set(limit);
  // the first twelve rounds never see the moving half of the nonce, so they run once
  s.forEach((l, i) => f.get(mid[i]).set(l)); msg.forEach((m, i) => f.get(m).set(w[i])); const r12 = rounds(f, s, w, t, 0, 12); pre.forEach((l, i) => f.get(r12[i]).set(l));
  f.get(START).emit(simd(0x11)).emit(simd(0x0c, ...le32(0), ...le32(1), ...le32(2), ...le32(3))).add().set(nonce);
  f.emit(0x03, 0x40);                                                                                 // loop
  s.forEach((l, i) => f.get(pre[i]).set(l)); msg.forEach((m, i) => f.get(m).set(w[i])); f.get(nonce).set(w[12]).vec(0x80000000).set(w[13]).vec(0).set(w[14]).vec(116 * 8).set(w[15]);
  const one = rounds(f, [s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]], w, t, 12, 64);
  one.forEach((l, i) => f.get(l).get(mid[i]).add().set(w[i])); f.vec(0x80000000).set(w[8]); for (let i = 9; i < 15; i++) f.vec(0).set(w[i]); f.vec(256).set(w[15]);
  IV.forEach((v, i) => f.vec(v).set(s[i])); const two = rounds(f, s, w, t);
  f.get(two[0]).vec(IV[0]).add().get(limit).emit(simd(0x3e)).emit(simd(0xa4)).tee(hit);               // which lanes have a first word at or under the target's
  f.emit(0x04, 0x40).get(START).get(hit).emit(0x68, 0x6a, 0x0f, 0x0b);                                // if any: return start + lowest lane
  f.get(nonce).vec(4).add().set(nonce).get(START).i32(4).emit(0x6a).set(START);
  f.get(LEFT).i32(1).emit(0x6b).tee(LEFT).emit(0x0d, 0x00, 0x0b);                                     // next batch
  return f.i32(-1);
}

// ---------- compress(from, to) ----------
// One block for four messages. Memory holds vectors, one 32-bit lane for each message: 8 of state at `from` and `to`, 16 of message at MSG.
export const MID = 0x000, STATE = 0x080, MSG = 0x100, ADDRESS = 0x200, STEP = 0x250, VALUE = 0x260;
function compress() {
  const f = new Fn([I32, I32], []), s = Array.from({ length: 8 }, () => f.local()), w = Array.from({ length: 16 }, () => f.local()), t = f.local();
  s.forEach((l, i) => f.loadAt(0, i * 16).set(l)); w.forEach((l, i) => f.load(MSG + i * 16).set(l)); const r = rounds(f, s, w, t);
  r.forEach((l, i) => f.loadAt(0, i * 16).get(l).add().set(l)); r.forEach((l, i) => f.storeAt(1, i * 16, l)); return f;
}

// ---------- chain(count) ----------
// value = first half of SHA-256(seed block, address, step, value), `count` times, the step going up by one each time. The address is five
// words at ADDRESS, the step sits in the upper half of the vector at STEP, the 16-byte values are the four vectors at VALUE.
function chain() {
  const f = new Fn([I32], []), mid = Array.from({ length: 8 }, () => f.local()), a = Array.from({ length: 5 }, () => f.local()), m = Array.from({ length: 4 }, () => f.local()), pre = Array.from({ length: 8 }, () => f.local());
  const s = Array.from({ length: 8 }, () => f.local()), w = Array.from({ length: 16 }, () => f.local()), t = f.local(), step = f.local();
  mid.forEach((l, i) => f.load(MID + i * 16).set(l)); a.forEach((l, i) => f.load(ADDRESS + i * 16).set(l)); m.forEach((l, i) => f.load(VALUE + i * 16).set(l)); f.load(STEP).set(step);
  s.forEach((l, i) => f.get(mid[i]).set(l)); a.forEach((l, i) => f.get(l).set(w[i])); const r5 = rounds(f, s, w, t, 0, 5); pre.forEach((l, i) => f.get(r5[i]).set(l));            // the address never changes, its rounds run once
  f.emit(0x03, 0x40); s.forEach((l, i) => f.get(pre[i]).set(l)); a.forEach((l, i) => f.get(l).set(w[i]));
  f.get(step).get(m[0]).shr(16).or().set(w[5]); for (let i = 0; i < 3; i++) f.get(m[i]).shl(16).get(m[i + 1]).shr(16).or().set(w[6 + i]); f.get(m[3]).shl(16).vec(0x8000).or().set(w[9]);
  for (let i = 10; i < 15; i++) f.vec(0).set(w[i]); f.vec((64 + 22 + 16) * 8).set(w[15]); const r = rounds(f, s, w, t, 5, 64); m.forEach((l, i) => f.get(r[i]).get(mid[i]).add().set(l));
  f.get(step).vec(0x10000).add().set(step).get(0).i32(1).emit(0x6b).tee(0).emit(0x0d, 0x00, 0x0b); m.forEach((l, i) => f.store(VALUE + i * 16, l)); return f;
}

function module(fns) {
  const sec = (id, b) => [id, ...leb(b.length), ...b], vec = (items) => [...leb(items.length), ...items.flat()], str = (s) => [...leb(s.length), ...Buffer.from(s)], names = Object.keys(fns), list = Object.values(fns);
  return Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...sec(1, vec(list.map((f) => [0x60, ...vec(f.params.map((p) => [p])), ...vec(f.results.map((r) => [r]))]))), ...sec(3, vec(list.map((_, i) => leb(i)))), ...sec(5, [1, 0, 2]),
    ...sec(7, vec([[...str('memory'), 2, 0], ...names.map((n, i) => [...str(n), 0, ...leb(i)])])), ...sec(10, vec(list.map((f) => f.body())))]);
}

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const [file, name, fns] of [['lib/kernel.js', 'KERNEL', { mine: mine() }], ['lib/hash4.js', 'HASH4', { compress: compress(), chain: chain() }]]) {
  const bytes = module(fns); if (!WebAssembly.validate(bytes)) { try { new WebAssembly.Module(bytes); } catch (e) { console.error(e.message); } process.exit(1); }
  writeFileSync(path.join(ROOT, file), `// Generated by tools/wasm.mjs, which explains every instruction. ${bytes.length} bytes, sha256 ${createHash('sha256').update(bytes).digest('hex')}.\nexport const ${name} = '${Buffer.from(bytes).toString('base64')}';\n`);
  console.log(`${file}  ${bytes.length} bytes of WebAssembly`);
}
