// Block headers and proof of work: the 116-byte header, the target a hash has to meet, and the rule that sets the next target.
// The node and the light client in the browser run this same file.
import { sha256d } from './hash.js';
import { Writer, Reader, hex, unhex } from './bytes.js';

export const HEADER_BYTES = 116, NONCE_AT = 108;
//   0 version u32 · 4 previous block 32 · 36 body root 32 · 68 history root 32 · 100 time u32 · 104 bits u32 · 108 nonce, 8 bytes
// The body root covers the block's transactions and their signatures. The history root covers every earlier block, so one recent header
// vouches for the whole chain below it.

export function encodeHeader(h) {
  return new Writer(HEADER_BYTES).u32(h.version).raw(unhex(h.prev)).raw(unhex(h.root)).raw(unhex(h.history)).u32(h.time).u32(h.bits).raw(h.nonce).done();
}
export function decodeHeader(raw) {
  if (raw.length !== HEADER_BYTES) throw new Error('a header is 116 bytes');
  const r = new Reader(raw);
  return { version: r.u32(), prev: hex(r.raw(32)), root: hex(r.raw(32)), history: hex(r.raw(32)), time: r.u32(), bits: r.u32(), nonce: r.raw(8) };
}
export const headerId = (raw) => hex(sha256d(raw));

// ---------- targets ----------
// `bits` packs a 256-bit target into four bytes: one byte of length, three of leading digits.
const MAX = 1n << 256n;
export function bitsToTarget(bits) {
  const len = bits >>> 24, lead = BigInt(bits & 0x00ffffff);
  if (!len || len > 32 || !lead || lead & 0x800000n) return 0n;
  return len <= 3 ? lead >> BigInt(8 * (3 - len)) : lead << BigInt(8 * (len - 3));
}
export function targetToBits(t) {
  if (t <= 0n) return 0;
  let len = Math.ceil(t.toString(16).length / 2), lead = Number(len <= 3 ? t << BigInt(8 * (3 - len)) : t >> BigInt(8 * (len - 3)));
  if (lead & 0x800000) { lead >>>= 8; len++; }
  return ((len << 24) | lead) >>> 0;
}
export const workOf = (bits) => { const t = bitsToTarget(bits); return t > 0n ? MAX / (t + 1n) : 0n; };     // hashes a block is expected to take
export const meetsTarget = (id, bits) => { const t = bitsToTarget(bits); return t > 0n && BigInt('0x' + id) <= t; };
export const targetBytes = (bits) => unhex(bitsToTarget(bits).toString(16).padStart(64, '0'));

// ---------- the next target ----------
// A linearly weighted moving average over the last blocks: each solve time counts by how recent it is. `recent` holds the headers that end
// at the parent, oldest first; it needs window + 1 of them, or all there are. Two details keep it steady:
//   · times are read as a running maximum, so a block stamped in the past cannot count twice and lower the difficulty
//   · near the start the window is filled up with blocks that took exactly the target time at the starting difficulty
export function nextBits(P, recent, parentHeight) {
  if (!P.retarget || parentHeight < 1) return P.startBits;
  const N = P.lwmaWindow, T = P.blockTime, most = P.maxSolveFactor * T, start = bitsToTarget(P.startBits), limit = bitsToTarget(P.powLimit);
  const first = parentHeight - recent.length + 1;                   // height of recent[0]
  let sum = 0n, weighted = 0, last = null;
  for (let i = 1; i <= N; i++) {
    const h = parentHeight - N + i;
    if (h <= 1) { sum += start; weighted += i * T; if (h === 1) last = recent[1 - first].time; continue; }     // the wait before block 1 says nothing
    const cur = recent[h - first]; if (last === null) last = recent[h - 1 - first].time;
    const t = cur.time > last ? cur.time : last + 1;
    weighted += i * Math.min(t - last, most); last = t; sum += bitsToTarget(cur.bits);
  }
  let next = (sum * BigInt(weighted)) / (BigInt(N) * BigInt((N * (N + 1)) / 2) * BigInt(T));
  if (next > limit) next = limit; if (next < 1n) next = 1n;
  return targetToBits(next);
}

// A block's time must be later than the median of the eleven before it.
export function medianTime(P, recent) { const t = recent.slice(-P.mtpWindow).map((h) => h.time).sort((a, b) => a - b); return t[Math.floor(t.length / 2)]; }
export const contextSize = (P) => Math.max(P.lwmaWindow + 1, P.mtpWindow);

// Everything about a header that can be judged from the headers before it. `history` is the root over all of them.
export function checkHeader(P, h, id, recent, parentHeight, history) {
  if (h.version !== P.version) return 'unknown block version';
  if (h.bits !== nextBits(P, recent, parentHeight)) return 'difficulty is not what the rules ask for';
  if (!meetsTarget(id, h.bits)) return 'the hash does not meet the target';
  if (h.time <= medianTime(P, recent)) return 'block time is not later than the median of the last eleven';
  if (h.history !== history) return 'the history root does not match the blocks before it';
  return null;
}
