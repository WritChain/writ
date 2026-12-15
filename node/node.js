// One node: chain, waiting transactions, peers, miner, files and the web server, wired together.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { NETWORKS } from '../lib/params.js';
import { curveKey } from '../lib/keys.js';
import { fromAddress, toAddress } from '../lib/address.js';
import { hex, unhex } from '../lib/bytes.js';
import { NONCE_AT, headerId, meetsTarget } from '../lib/header.js';
import { Chain } from './chain.js';
import { Pool } from './pool.js';
import { Peers } from './peers.js';
import { Miner } from './miner.js';
import { Files } from './files.js';
import { Views } from './views.js';
import { Faucet } from './faucet.js';
import { Clerk } from './clerk.js';
import { assemble, finish } from './assemble.js';
import { createApi } from './api.js';
import { createServer } from './http.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

// What the operator does not want to serve: one id, address or file hash a line. The chain keeps everything, this node stops showing it.
function readHidden(dir, P) { const set = new Set(); if (dir) try { for (const line of fs.readFileSync(path.join(dir, 'hidden.txt'), 'utf8').split('\n')) { const s = line.split('#')[0].trim().toLowerCase(); if (!s) continue; try { set.add(fromAddress(P, s)); } catch { set.add(s); } } } catch { /* nothing is hidden */ } return set; }

// The node's own key receives what it mines and pays for the faucet and the clerk. It holds testnet coins and lives next to the blocks.
export function nodeKey({ dir, secret }) {
  if (secret) return curveKey(unhex(secret)); if (!dir) return curveKey(new Uint8Array(randomBytes(32))); const file = path.join(dir, 'node-key.json');
  try { return curveKey(unhex(JSON.parse(fs.readFileSync(file, 'utf8')).secret)); } catch (e) { if (e.code !== 'ENOENT') throw new Error(`node-key.json is damaged: ${e.message}`); }
  const s = hex(randomBytes(32)); fs.writeFileSync(file, JSON.stringify({ secret: s }), { mode: 0o600 }); return curveKey(unhex(s));
}

export async function startNode(o = {}) {
  const P = NETWORKS[o.network ?? 'testnet']; if (!P) throw new Error(`there is no network called ${o.network}`); const log = o.log ?? (() => {}), dir = o.dir ?? null; if (dir) fs.mkdirSync(dir, { recursive: true });
  const node = new EventEmitter(); Object.assign(node, { P, version: VERSION, started: Date.now(), dir, token: o.token ?? null, hidden: readHidden(dir, P) }); node.hiddenTimer = dir ? setInterval(() => { const next = readHidden(dir, P); node.hidden.clear(); for (const x of next) node.hidden.add(x); }, 30_000) : null; node.hiddenTimer?.unref();

  const t0 = Date.now(); node.chain = new Chain(P, { dir }).open(); log(`${P.name}: block ${node.chain.height} after ${((Date.now() - t0) / 1000).toFixed(1)} s${node.chain.log.cut ? `, ${node.chain.log.cut} damaged bytes were cut off and kept aside` : ''}`);
  node.pool = new Pool(node.chain); node.files = new Files({ dir, chain: node.chain, maxTotal: (o.filesMb ?? 256) << 20, hidden: node.hidden }); node.key = nodeKey({ dir, secret: o.key });
  node.peers = new Peers({ chain: node.chain, pool: node.pool, files: node.files, agent: `writ/${VERSION}`, url: o.url ?? '', seeds: o.peers ?? [], log, open: P.id !== 'writ-testnet-1' }); node.views = new Views({ chain: node.chain, pool: node.pool, files: node.files, hidden: node.hidden });

  node.heard = (tx) => { node.say?.('tx', { ...node.views.brief(tx, null) }); node.emit('tx', tx); };
  node.send = (tx) => { node.pool.add(tx); node.peers.relay(tx.id); node.heard(tx); }; node.peers.on('tx', (tx) => node.heard(tx));
  node.chain.on('tip', ({ tip, dropped }) => node.say?.('tip', { ...node.views.tip(), time: tip.time, count: node.chain.block(tip).txs.length, replaced: dropped.length }));
  // Makes one block at once. Only test networks ask so little work that this is possible.
  node.mineNow = (to) => { const t = assemble(node.chain, node.pool, to), head = Uint8Array.from(t.head), v = new DataView(head.buffer); for (let i = 0; ; i++) { v.setUint32(NONCE_AT + 4, i); if (meetsTarget(headerId(head), t.bits)) return node.chain.addBlock(finish(t, head.slice(NONCE_AT))).id; } };

  const caughtUp = () => (node.peers.ready.length ? node.peers.synced : !(o.peers ?? []).length || Date.now() - node.started > 30_000);
  const mineTo = o.mineTo ? fromAddress(P, o.mineTo) : node.key.h20; if (o.mine) { node.miner = new Miner({ chain: node.chain, pool: node.pool, to: mineTo, threads: o.threads ?? 1, duty: o.duty ?? 1, tag: o.tag ?? '', ready: caughtUp, log }); log(`mining to ${toAddress(P, mineTo)} with ${o.threads ?? 1} thread(s)`); }
  if (o.faucet) node.faucet = new Faucet({ chain: node.chain, pool: node.pool, key: node.key, dir, send: node.send, ...(o.faucet === true ? {} : o.faucet) });
  if (o.clerk) node.clerk = new Clerk({ chain: node.chain, pool: node.pool, key: node.key, send: node.send, keep: (b) => { const add = () => { try { node.files.add(b); } catch { return false; } return true; }; if (!add()) { const wait = () => { if (add()) node.chain.off('tip', wait); }; node.chain.on('tip', wait); setTimeout(() => node.chain.off('tip', wait), 3_600_000).unref(); } }, ready: caughtUp, log, ...(o.clerk === true ? {} : o.clerk) });

  const { server, say } = createServer({ api: createApi(node), node, log, limits: o.limits, vars: o.vars, rewrite: o.rewrite, roots: o.roots ?? [['/lib/', path.join(ROOT, 'lib') + path.sep], ['/', path.join(ROOT, 'client') + path.sep]] }); node.say = say; node.server = server;
  await new Promise((ok, no) => { server.once('error', no); server.listen(o.port ?? 8390, o.host, ok); }); node.port = server.address().port;
  node.stop = async () => { if (node.stopped) return; node.stopped = true; clearInterval(node.hiddenTimer); node.clerk?.stop(); await node.miner?.stop(); node.peers.close(); server.closeAllConnections(); await new Promise((ok) => server.close(ok)); node.chain.close(); };
  return node;
}
