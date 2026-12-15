// One mining thread of the browser. The same search the node and the command-line miner run, in slices of about 80 ms, so it hears about a
// new block at once and can leave the machine some air.
import { bestKernel, search } from '/lib/pow.js';

const kernel = bestKernel(), pipe = new MessageChannel(); let job = null, high = crypto.getRandomValues(new Uint32Array(1))[0], at = 0, size = 20_000, count = 0, running = false, duty = 1;
pipe.port1.onmessage = () => slice(); const next = (wait) => (wait > 4 ? setTimeout(slice, wait) : pipe.port2.postMessage(0));
postMessage({ kernel: kernel.name });

onmessage = ({ data: m }) => { if (m.duty) duty = m.duty; if (m.head !== undefined) { job = m.head ? { id: m.id, head: m.head, bits: m.bits } : null; high = (high + 1) >>> 0; at = 0; if (job && !running) { running = true; slice(); } } };
setInterval(() => { if (count) { postMessage({ hashes: count }); count = 0; } }, 500);

function slice() {
  if (!job) { running = false; return; } const began = performance.now(), id = job.id, nonce = search(kernel, job.head, job.bits, high, at, size); count += nonce ? size / 2 : size; at += size; if (at > 4_290_000_000) { high = (high + 1) >>> 0; at = 0; }
  const ms = performance.now() - began; size = Math.max(1_000, Math.min(4_000_000, Math.round(size * Math.min(4, 80 / Math.max(ms, 1))))); if (nonce) { postMessage({ id, nonce }); job = null; running = false; return; } next((ms * (1 - duty)) / duty);
}
