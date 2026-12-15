#!/usr/bin/env node
// Mines against any node, from any machine:  node tools/miner.mjs --node https://a-node.example --to writ1… [--threads 4] [--duty 0.5]
// The node hands out headers that already pay the address you name. This program only looks for the nonce, so a whole block, or nothing.
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { end } from '../node/end.js';

export async function mine({ node, to, threads = Math.max(1, os.availableParallelism() - 1), duty = 1, note = '', blocks = Infinity, log = console.log }) {
  const base = node.replace(/\/$/, '') + '/v1/', ask = async (p, body) => { const r = await fetch(base + p, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}).catch(() => { throw new Error('the node does not answer'); }), j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error ?? `the node answered ${r.status}`), { status: r.status }); return j; };
  let job = null, n = 0, found = 0, hashes = 0, since = Date.now(), over, asked = 0; const ended = new Promise((ok) => { over = ok; }), wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const workers = Array.from({ length: threads }, () => new Worker(new URL('../node/mine-worker.js', import.meta.url), { workerData: { duty } })), hand = () => { for (const w of workers) w.postMessage(job ? { id: n, head: Uint8Array.from(Buffer.from(job.header, 'hex')), bits: job.bits } : {}); };
  const refresh = async () => { asked = Date.now(); const j = await ask(`work?to=${encodeURIComponent(to)}&note=${encodeURIComponent(note)}`); if (job && j.header === job.header) return; job = j; n++; hand(); };
  for (const w of workers) w.on('message', async (m) => {
    if (m.hashes) { hashes += m.hashes; return; } if (m.id !== n || !job) return; const j = job; job = null;
    try { const r = await ask('work', { job: j.job, nonce: Buffer.from(m.nonce).toString('hex') }); found++; log(`block ${r.height}  ${r.id}  +${(Number(r.reward) / 1e8).toFixed(4)}`); if (found >= blocks) return over(); } catch (e) { log(e.status === 409 ? 'another block came first' : `not accepted: ${e.message}`); } refresh().catch((e) => log(e.message));
  });
  try { await refresh(); } catch (e) { await Promise.all(workers.map((w) => w.terminate())); throw e; } log(`mining on ${base.slice(0, -4)} with ${threads} thread(s), block ${job.height} is next`); let stop = false; const quit = new AbortController();
  // the node's live stream says when a block was found elsewhere
  (async () => { while (!stop) { try { const r = await fetch(base + 'live', { signal: quit.signal }), d = new TextDecoder(); let rest = ''; for await (const c of r.body) { if (stop) return; rest += d.decode(c, { stream: true }); const lines = rest.split('\n\n'); rest = lines.pop(); if (lines.some((l) => l.includes('event: tip'))) await refresh().catch(() => {}); } } catch { /* asked again below */ } if (!stop) await wait(3_000); } })();
  const timer = setInterval(() => { if (Date.now() - asked > 10_000) refresh().catch((e) => log(e.message)); if (Date.now() - since > 30_000) { log(`${(hashes / ((Date.now() - since) / 1000) / 1e6).toFixed(2)} MH/s, ${found} block(s) found`); hashes = 0; since = Date.now(); } }, 2_000);
  await ended; stop = true; quit.abort(); clearInterval(timer); await Promise.all(workers.map((w) => w.terminate())); return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values: f } = parseArgs({ options: { node: { type: 'string' }, to: { type: 'string' }, threads: { type: 'string' }, duty: { type: 'string' }, note: { type: 'string' }, blocks: { type: 'string' } } });
  if (!f.to) { console.error('usage: node tools/miner.mjs --node https://a-node.example --to writ1… [--threads 4] [--duty 0.5] [--blocks 10]'); process.exit(1); }
  await mine({ node: f.node ?? process.env.WRIT_NODE ?? 'http://localhost:8390', to: f.to, ...(f.threads ? { threads: Number(f.threads) } : {}), ...(f.duty ? { duty: Number(f.duty) } : {}), note: f.note ?? '', blocks: f.blocks ? Number(f.blocks) : Infinity }).then(() => end(0), (e) => { console.error(e.message); return end(1); });
}
