// The node's only file: an append-only log of blocks. Every entry carries a checksum, so a write cut short by a crash is found on the
// next start and cut off; the missing blocks come back from peers.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const HEAD = 11, MARK = 0x5752;                            // "WR" · type u8 · length u32 · checksum 4 · payload
const sum = (type, b) => createHash('sha256').update(Uint8Array.of(type)).update(b).digest().subarray(0, 4);
export const BLOCK = 1, CONNECTED = 2;

export class BlockLog {
  constructor(file, maxEntry) { this.file = file; this.max = maxEntry; fs.mkdirSync(path.dirname(file), { recursive: true }); this.fd = fs.openSync(file, fs.existsSync(file) ? 'r+' : 'w+'); this.end = 0; this.cut = 0; }
  // Calls onEntry(type, payload, offset) for every whole entry, then drops whatever follows the last one.
  replay(onEntry) {
    const size = fs.fstatSync(this.fd).size; let at = 0, buf = Buffer.alloc(0), base = 0;
    const want = (from, n) => {
      if (from + n > size) return null;
      if (from < base || from + n > base + buf.length) { const len = Math.min(Math.max(n, 4 << 20), size - from); buf = Buffer.alloc(len); fs.readSync(this.fd, buf, 0, len, from); base = from; }
      return buf.subarray(from - base, from - base + n);
    };
    for (;;) {
      const h = want(at, HEAD); if (!h || h.readUInt16BE(0) !== MARK) break;
      const type = h[2], len = h.readUInt32LE(3), check = Buffer.from(h.subarray(7, 11)); if (len > this.max) break;
      const body = want(at + HEAD, len); if (!body || !sum(type, body).equals(check)) break;
      onEntry(type, Buffer.from(body), at + HEAD); at += HEAD + len;
    }
    this.end = at; this.cut = size - at;
    if (this.cut) { fs.copyFileSync(this.file, this.file + '.damaged'); fs.ftruncateSync(this.fd, at); }
  }
  append(type, payload) {
    const b = Buffer.allocUnsafe(HEAD + payload.length); b.writeUInt16BE(MARK, 0); b[2] = type; b.writeUInt32LE(payload.length, 3); sum(type, payload).copy(b, 7); b.set(payload, HEAD);
    fs.writeSync(this.fd, b, 0, b.length, this.end); const at = this.end + HEAD; this.end += b.length; return { at, len: payload.length };
  }
  read({ at, len }) { const b = Buffer.allocUnsafe(len); fs.readSync(this.fd, b, 0, len, at); return b; }
  flush() { try { fs.fsyncSync(this.fd); } catch { /* closing */ } }
  close() { this.flush(); fs.closeSync(this.fd); }
}

// The same interface in memory, for tests.
export class MemoryLog {
  constructor() { this.all = []; this.cut = 0; }
  replay() {}
  append(type, payload) { this.all.push(payload); return { at: this.all.length - 1, len: payload.length }; }
  read({ at }) { return this.all[at]; }
  flush() {} close() {}
}
