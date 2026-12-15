// The search for a nonce. Runs in a worker thread, in the node, the command-line miner and the browser alike: four nonces at a time in
// WebAssembly where the machine has SIMD, one at a time in JavaScript where it does not.
import { KERNEL } from './kernel.js';
import { targetBytes, headerId, meetsTarget, NONCE_AT } from './header.js';

const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
const IV = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);

const W = new Int32Array(64);
// One SHA-256 block: W[0..15] holds the message, `from` the state to start at, `to` takes the result.
function compress(from, to) {
  for (let i = 16; i < 64; i++) { const p = W[i - 15], q = W[i - 2]; W[i] = (W[i - 16] + (((p >>> 7) | (p << 25)) ^ ((p >>> 18) | (p << 14)) ^ (p >>> 3)) + W[i - 7] + (((q >>> 17) | (q << 15)) ^ ((q >>> 19) | (q << 13)) ^ (q >>> 10))) | 0; }
  let a = from[0] | 0, b = from[1] | 0, c = from[2] | 0, d = from[3] | 0, e = from[4] | 0, f = from[5] | 0, g = from[6] | 0, h = from[7] | 0;
  for (let i = 0; i < 64; i++) {
    const t = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + (g ^ (e & (f ^ g))) + K[i] + W[i]) | 0;
    const u = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) | (c & (a | b)))) | 0;
    h = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
  }
  to[0] = from[0] + a; to[1] = from[1] + b; to[2] = from[2] + c; to[3] = from[3] + d; to[4] = from[4] + e; to[5] = from[5] + f; to[6] = from[6] + g; to[7] = from[7] + h;
}
const word = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) | 0;

function prepare(head, high) {                              // the state after the first 64 bytes, and the fixed words of the rest
  const h = Uint8Array.from(head); new DataView(h.buffer).setUint32(NONCE_AT, high);
  for (let i = 0; i < 16; i++) W[i] = word(h, i * 4); const mid = new Uint32Array(8); compress(IV, mid);
  return { mid, rest: Uint32Array.from({ length: 12 }, (_, i) => word(h, 64 + i * 4)) };
}

export function jsKernel() {
  const a = new Uint32Array(8), b = new Uint32Array(8);
  return {
    name: 'javascript', lanes: 1,
    scan({ mid, rest }, first, start, count) {
      for (let n = start, end = start + count; n < end; n++) {
        for (let i = 0; i < 12; i++) W[i] = rest[i]; W[12] = n; W[13] = 0x80000000; W[14] = 0; W[15] = 928; compress(mid, a);
        for (let i = 0; i < 8; i++) W[i] = a[i]; W[8] = 0x80000000; for (let i = 9; i < 15; i++) W[i] = 0; W[15] = 256; compress(IV, b);
        if (b[0] <= first) return n;
      }
      return -1;
    },
  };
}
export function wasmKernel() {
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(KERNEL), (c) => c.charCodeAt(0)))), mem = new Uint32Array(exports.memory.buffer);
  return { name: 'webassembly simd', lanes: 4, scan({ mid, rest }, first, start, count) { mem.set(mid, 0); mem.set(rest, 8); mem[20] = first; const r = exports.mine(start | 0, Math.ceil(count / 4)); return r === -1 && first !== 0xffffffff ? -1 : r >>> 0; } };
}
export function bestKernel() { try { return wasmKernel(); } catch { return jsKernel(); } }

// Tries `count` nonces whose first half is `high`, from `start` on. Returns the nonce as eight bytes, or null.
export function search(kernel, head, bits, high, start, count) {
  const target = targetBytes(bits), first = word(target, 0) >>> 0, job = prepare(head, high), end = Math.min(start + count, 0xffffffff - 4);
  for (let n = start; n < end; ) {
    const hit = kernel.scan(job, first, n, end - n); if (hit === -1) return null;
    const h = Uint8Array.from(head), v = new DataView(h.buffer); v.setUint32(NONCE_AT, high); v.setUint32(NONCE_AT + 4, hit);      // the kernel looks at one word; the whole hash decides
    if (meetsTarget(headerId(h), bits)) return h.slice(NONCE_AT); n = hit + 1;
  }
  return null;
}
