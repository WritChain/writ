// Anchoring files. A record holds one 32-byte hash, and that is enough to prove later that a file, or a whole folder, existed when the
// record's block was mined and has not changed since.
//
//   · one file: the hash is the file's SHA-256, the same one every other tool prints
//   · a folder: each file becomes a line, "<sha256> <size> <path>", the lines are sorted by path, and the hash is the root of a tree over
//     their SHA-256 hashes; a single file can be proven to belong to the folder without showing the others
import { merkleRoot, merklePath, rootFromPath } from '../merkle.js';
import { sha256 } from '../hash.js';
import { hex, utf8 } from '../bytes.js';

export const PREFIX = 'files/';
const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
export const lineOf = (f) => `${f.hash} ${f.size} ${f.path}`;
export const cleanPath = (p) => { const s = p.replace(/\\/g, '/').replace(/^\.?\/+/, '').normalize('NFC'); if (!s || /[\u0000-\u001f]/.test(s) || s.split('/').includes('..')) throw new Error(`this path cannot be anchored: ${p}`); return s; };

// files: [{ path, size, hash }]
export function manifest(files) {
  if (!files.length) throw new Error('there is no file to anchor'); const list = files.map((f) => ({ ...f, path: cleanPath(f.path) })).sort(byPath); for (let i = 1; i < list.length; i++) if (list[i].path === list[i - 1].path) throw new Error(`two files have the path ${list[i].path}`);
  const ids = list.map((f) => hex(sha256(utf8(lineOf(f))))); return { root: merkleRoot(ids), count: list.length, bytes: list.reduce((n, f) => n + f.size, 0), files: list, ids };
}
export const proofOf = (m, path) => { const i = m.files.findIndex((f) => f.path === cleanPath(path)); if (i < 0) throw new Error(`${path} is not in the folder`); return { file: m.files[i], index: i, count: m.count, path: merklePath(m.ids, i) }; };
export const belongs = (p, root) => rootFromPath(hex(sha256(utf8(lineOf(p.file)))), p.index, p.count, p.path) === root;

export const sizeText = (n) => (n < 1024 ? `${n} bytes` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KB` : n < 1 << 30 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${(n / (1 << 30)).toFixed(2)} GB`);
export const describe = (name, count, bytes) => (count === null ? `${name}, ${sizeText(bytes)}` : `${name}, ${count} file${count === 1 ? '' : 's'}, ${sizeText(bytes)}`);
