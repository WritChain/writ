// Small files that records name by their hash: pages, pictures, documents. The chain holds the 32-byte hash and the node may hold the
// bytes. A file is taken only when a record on the chain names its hash, so keeping one costs a record, and whoever fetches it can check
// it against the hash without trusting this node.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isHash } from '../lib/bytes.js';

export const MAX_FILE = 128 * 1024;

export class Files {
  constructor({ dir = null, chain, maxTotal = 256 << 20, hidden = { has: () => false } }) {
    Object.assign(this, { chain, maxTotal, hidden }); this.dir = dir && path.join(dir, 'files'); this.sizes = new Map(); this.memory = new Map(); this.total = 0; this.missing = new Map();
    if (this.dir) { fs.mkdirSync(this.dir, { recursive: true }); for (const f of fs.readdirSync(this.dir)) if (isHash(f)) { const n = fs.statSync(path.join(this.dir, f)).size; this.sizes.set(f, n); this.total += n; } }
  }
  static hash(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
  has(id) { return this.sizes.has(id) && !this.hidden.has(id); }
  get(id) { if (!this.has(id)) return null; return this.dir ? fs.readFileSync(path.join(this.dir, id)) : this.memory.get(id); }
  // Returns the file's hash; throws with the reason when it is not taken.
  add(bytes) {
    if (!bytes.length) throw new Error('the file is empty'); if (bytes.length > MAX_FILE) throw new Error(`a file may have ${MAX_FILE / 1024} KB at most`);
    const id = Files.hash(bytes); if (this.hidden.has(id)) throw new Error('this node does not keep that file'); if (this.sizes.has(id)) return id;
    if (!this.chain.byHash.has(id)) throw new Error('no record on the chain names this file yet, write the record first'); if (this.total + bytes.length > this.maxTotal) throw new Error('this node has no room for more files');
    if (this.dir) { const at = path.join(this.dir, id); fs.writeFileSync(at + '.part', bytes); fs.renameSync(at + '.part', at); } else this.memory.set(id, Buffer.from(bytes));
    this.sizes.set(id, bytes.length); this.total += bytes.length; return id;
  }
  // From this node, or else from a peer. A file nobody had is not asked for again for a minute.
  async find(id, peers) {
    const here = this.get(id); if (here || !peers || !this.chain.byHash.has(id) || this.hidden.has(id)) return here; if ((this.missing.get(id) ?? 0) > Date.now()) return null;
    const b = await peers.file(id); if (b && b.length <= MAX_FILE && Files.hash(b) === id) { try { this.add(b); } catch { /* no room: still good to pass on */ } return Buffer.from(b); }
    this.missing.set(id, Date.now() + 60_000); if (this.missing.size > 5_000) this.missing.delete(this.missing.keys().next().value); return null;
  }
}
