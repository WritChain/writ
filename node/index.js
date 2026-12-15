// Starts a node.  node node/index.js [--mine] [--port 8390] [--data ./data] [--peers wss://…,wss://…] [--to writ1…] [--threads 2]
// Every flag has an environment variable of the same meaning, see the table in docs/NODE.md.
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startNode } from './node.js';
import { toAddress } from '../lib/address.js';
import { site, pageVars, rewrite } from './site.js';
import { end } from './end.js';

const { values: f } = parseArgs({ allowPositionals: false, options: { mine: { type: 'boolean' }, port: { type: 'string' }, data: { type: 'string' }, network: { type: 'string' }, peers: { type: 'string' }, url: { type: 'string' }, to: { type: 'string' }, threads: { type: 'string' }, duty: { type: 'string' }, tag: { type: 'string' }, 'no-faucet': { type: 'boolean' }, clerk: { type: 'boolean' }, quiet: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
if (f.help) { console.log('node node/index.js [--mine] [--to writ1…] [--threads N] [--duty 0.5] [--port 8390] [--data DIR] [--peers wss://host/p2p,…] [--url wss://this-host/p2p] [--network testnet|regtest] [--no-faucet] [--clerk] [--quiet]'); process.exit(0); }

const env = process.env, yes = (v) => /^(1|true|yes|on)$/i.test(v ?? ''), num = (v, d) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v)), root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const log = (m) => { if (!f.quiet) console.log(`${new Date().toISOString().slice(11, 19)} ${m}`); };
const node = await startNode({
  network: f.network ?? env.NETWORK ?? 'testnet', port: num(f.port ?? env.PORT, 8390), dir: path.resolve(f.data ?? env.DATA_PATH ?? path.join(root, 'data')), peers: (f.peers ?? env.PEERS ?? '').split(',').map((s) => s.trim()).filter(Boolean), url: f.url ?? env.PUBLIC_P2P ?? '',
  mine: f.mine ?? yes(env.MINE), mineTo: f.to ?? env.MINE_TO ?? null, threads: num(f.threads ?? env.MINE_THREADS, Math.max(1, Math.min(2, os.availableParallelism() - 1))), duty: num(f.duty ?? env.MINE_DUTY, 1), tag: f.tag ?? env.MINE_TAG ?? '',
  faucet: !(f['no-faucet'] ?? yes(env.NO_FAUCET)), clerk: f.clerk ?? yes(env.CLERK), filesMb: num(env.FILES_MB, 256), key: env.NODE_KEY || undefined, token: site.token, vars: pageVars, rewrite, log,
});
log(`listening on http://localhost:${node.port}, the node's address is ${toAddress(node.P, node.key.h20)}`);

for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { log('stopping'); setTimeout(() => process.exit(1), 5_000).unref(); await node.stop(); await end(0); });
process.on('unhandledRejection', (e) => log('unexpected: ' + (e?.stack ?? e)));
