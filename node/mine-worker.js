// One mining thread. It gets a header and searches it in short slices, so it hears about a new block within a tenth of a second and can
// rest between slices when the machine has other work to do.
import { parentPort, workerData } from 'node:worker_threads';
import { randomBytes } from 'node:crypto';
import { bestKernel, search } from '../lib/pow.js';

const kernel = bestKernel(), duty = Math.min(1, Math.max(0.01, workerData.duty ?? 1));
let job = null, high = randomBytes(4).readUInt32BE(0), at = 0, size = 20_000, hashes = 0, running = false;

parentPort.on('message', (m) => { job = m.head ? { ...m, head: new Uint8Array(m.head) } : null; high = (high + 1) >>> 0; at = 0; if (job && !running) { running = true; slice(); } });
setInterval(() => { if (hashes) { parentPort.postMessage({ hashes }); hashes = 0; } }, 1_000).unref();

function slice() {
  if (!job) { running = false; return; }
  const began = performance.now(), id = job.id, nonce = search(kernel, job.head, job.bits, high, at, size); hashes += nonce ? size / 2 : size; at += size;
  if (at > 4_290_000_000) { high = (high + 1) >>> 0; at = 0; }
  const ms = performance.now() - began; size = Math.max(1_000, Math.min(4_000_000, Math.round(size * Math.min(4, 80 / Math.max(ms, 1)))));          // about 80 ms a slice
  if (nonce) { parentPort.postMessage({ id, nonce }); job = null; running = false; return; }
  if (duty < 1) setTimeout(slice, (ms * (1 - duty)) / duty); else setImmediate(slice);
}
