// Real node processes for the end-to-end tests, on ports 8391 to 8393.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { curveKey, hashKey } from '../../lib/keys.js'; import { toAddress } from '../../lib/address.js'; import { NETWORKS } from '../../lib/params.js'; import { signer } from '../../lib/sdk.js'; import { seed } from '../helpers.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
export async function until(what, f, ms = 20_000) { const end = Date.now() + ms; let last; for (;;) { try { const v = await f(); if (v) return v; last = v; } catch (e) { last = e.message; } if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(last)}`); await sleep(60); } }
export const folder = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'writ-e2e-')); t.after(async () => { for (let i = 0; i < 20; i++) try { fs.rmSync(d, { recursive: true, force: true }); return; } catch { await sleep(100); } }); return d; };

export async function node(t, port, { dir = folder(t), peers = [], network = 'regtest', args = [], env = {} } = {}) {
  const out = [], child = spawn(process.execPath, ['node/index.js', '--network', network, '--port', String(port), '--data', dir, ...(peers.length ? ['--peers', peers.map((p) => `ws://127.0.0.1:${p}/p2p`).join(',')] : []), '--url', `ws://127.0.0.1:${port}/p2p`, ...args], { cwd: ROOT, env: { ...process.env, ...env } });
  for (const s of [child.stdout, child.stderr]) s.on('data', (b) => out.push(b.toString())); let gone = false; child.on('exit', () => { gone = true; }); const base = `http://127.0.0.1:${port}`;
  const call = async (route, body, o = {}) => { const r = await fetch(`${base}/v1/${route}`, body === undefined ? o : { method: 'POST', headers: { 'content-type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json' }, body: body instanceof Uint8Array ? body : JSON.stringify(body), ...o }), type = r.headers.get('content-type') ?? ''; return { status: r.status, headers: r.headers, body: /json/.test(type) ? await r.json() : new Uint8Array(await r.arrayBuffer()) }; };
  const n = { port, dir, base, out, child, call, get: async (route) => { const r = await call(route); if (r.status !== 200) throw new Error(`${route}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; }, post: async (route, body) => { const r = await call(route, body); if (r.status !== 200) throw new Error(`${route}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; }, mine: async (to, count = 1) => { let r; for (; count > 0; count -= 1_000) r = await n.post('dev/mine', { to, count: Math.min(count, 1_000) }); return r; }, tip: () => n.get('tip'),
    stop: async (signal = 'SIGTERM') => { if (gone) return; child.kill(signal); await until('the node to stop', () => gone, 10_000); } };
  t.after(() => n.stop('SIGKILL')); await until(`node ${port} to start\n${out.join('')}`, async () => { if (gone) throw new Error('it ended: ' + out.join('')); return (await fetch(base + '/v1/health')).ok; }, 30_000); return n;
}
export const P = NETWORKS.regtest, COIN = 100_000_000n;
export const person = (name) => { const key = curveKey(seed(name)); return Object.assign(signer(P, key), { key }); };
export const quantum = (name) => { const key = hashKey(seed(name, 48)); return Object.assign(signer(P, key), { key }); };
export const addr = (key) => toAddress(P, key.h20);
