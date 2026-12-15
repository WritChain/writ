// Bytes, hex, UTF-8 and the strict little-endian reader and writer every structure on the chain is encoded with.
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export function hex(bytes) { let s = ''; for (let i = 0; i < bytes.length; i++) s += HEX[bytes[i]]; return s; }

export function unhex(s) {
  if (typeof s !== 'string' || s.length % 2 || !/^[0-9a-f]*$/i.test(s)) throw new Error('not a hex string');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}

export const isHash = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
export const ZERO32 = '0'.repeat(64);

export function concat(...parts) {
  let n = 0; for (const p of parts) n += p.length;
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function equal(a, b) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
export const utf8 = (s) => enc.encode(s);
export const fromUtf8 = (b) => dec.decode(b);

export class Writer {
  constructor(size = 256) { this.b = new Uint8Array(size); this.n = 0; }
  room(k) { if (this.n + k <= this.b.length) return; const b = new Uint8Array(Math.max(this.b.length * 2, this.n + k)); b.set(this.b.subarray(0, this.n)); this.b = b; }
  u8(v) { this.room(1); this.b[this.n++] = v; return this; }
  u32(v) { this.room(4); for (let i = 0; i < 4; i++) this.b[this.n++] = (v >>> (8 * i)) & 255; return this; }
  i32(v) { return this.u32(v >>> 0); }
  u64(v) { let x = BigInt(v); this.room(8); for (let i = 0; i < 8; i++) { this.b[this.n++] = Number(x & 255n); x >>= 8n; } return this; }
  raw(bytes) { this.room(bytes.length); this.b.set(bytes, this.n); this.n += bytes.length; return this; }
  // lengths and counts: seven bits a byte, shortest form only
  count(v) { while (v > 127) { this.u8((v & 127) | 128); v = Math.floor(v / 128); } return this.u8(v); }
  str(s) { const b = utf8(s); return this.count(b.length).raw(b); }
  done() { return this.b.slice(0, this.n); }
}

export class Reader {
  constructor(bytes, at = 0) { this.b = bytes.constructor === Uint8Array ? bytes : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length); this.n = at; }     // a Node Buffer's slice would share memory
  need(k) { if (this.n + k > this.b.length) throw new Error('data ends early'); }
  u8() { this.need(1); return this.b[this.n++]; }
  u32() { this.need(4); const b = this.b, n = this.n; this.n += 4; return (b[n] | (b[n + 1] << 8) | (b[n + 2] << 16) | (b[n + 3] << 24)) >>> 0; }
  i32() { return this.u32() | 0; }
  u64() { const lo = this.u32(), hi = this.u32(); return (BigInt(hi) << 32n) | BigInt(lo); }
  raw(k) { this.need(k); const out = this.b.slice(this.n, this.n + k); this.n += k; return out; }
  count(max) {
    let v = 0, mul = 1;
    for (let i = 0; i < 5; i++) {
      const c = this.u8(); v += (c & 127) * mul; mul *= 128;
      if (c < 128) { if (c === 0 && i > 0) throw new Error('length is not in its shortest form'); if (v > max) throw new Error('length is over its limit'); return v; }
    }
    throw new Error('length is too long');
  }
  str(max) { return fromUtf8(this.raw(this.count(max))); }
  end() { if (this.n !== this.b.length) throw new Error('extra bytes at the end'); }
}
