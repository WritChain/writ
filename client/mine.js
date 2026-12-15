// The miner in a tab: fetches work from the node, spreads it over worker threads, sends in what they find.
import { $, $$, h, raw, put, make, api, keep, on, stay, n, coin, links, plural, span, copyable, toast, cfg } from '/common.js';
import { me, pill, say, makeWallet, STOP } from '/me.js';
import { isAddress, unhex, hex, NETWORKS } from '/lib/sdk.js';

const P = NETWORKS.testnet, cores = navigator.hardwareConcurrency || 4, threads = $('#threads'), duty = $('#duty'), to = $('#to'), words = $('#say'), btn = $('#start'), log = $('#log'); pill($('#light'));
threads.max = Math.max(1, cores); threads.value = Math.max(1, Math.floor(cores / 2)); const seen = JSON.parse(localStorage.getItem('writ.mine') || '{}'); if (seen.threads) threads.value = seen.threads; if (seen.duty) duty.value = seen.duty; if (seen.words) words.value = seen.words; to.value = seen.to || me()?.address || '';
const labels = () => { $('#tv').textContent = `${threads.value} of ${cores}`; $('#dv').textContent = `${duty.value}%`; localStorage.setItem('writ.mine', JSON.stringify({ threads: threads.value, duty: duty.value, words: words.value, to: to.value.trim() === me()?.address ? '' : to.value.trim() })); }; labels();
for (const e of [threads, duty, words, to]) e.addEventListener('input', () => { labels(); if (live) { if (e === duty) for (const w of crew) w.postMessage({ duty: duty.value / 100 }); else if (e === threads) staff(); else { clearTimeout(soon); soon = setTimeout(fetchWork, 700); } } }); document.addEventListener('wallet', () => { if (!to.value) to.value = me()?.address ?? ''; });

const tell = (html, hi) => { const t = make(h`<div>${new Date().toLocaleTimeString('en-GB')} ${hi ? h`<b>${html}</b>` : html}</div>`); log.append(t); while (log.children.length > 200) log.firstChild.remove(); log.scrollTop = log.scrollHeight; };

// ---------- the dial: 72 ticks that light up with speed ----------
const TICKS = 72; put($('#dial'), raw(`<circle cx="165" cy="165" r="112" stroke="rgba(214,255,224,.08)"/>${Array.from({ length: TICKS }, (_, i) => `<path class="tk" d="M165 ${i % 6 ? 22 : 14}V36" stroke="#25472f" stroke-width="3" stroke-linecap="round" transform="rotate(${(360 / TICKS) * i} 165 165)"/>`).join('')}`));
const ticks = $$('.tk'), glow = ticks.map((_, i) => `rgb(${Math.round((204 * i) / TICKS)} ${Math.round(200 + (55 * i) / TICKS)} 5)`); let turn = 0;          // from green to neon
function dial(rate) { const part = rate > 0 ? Math.min(1, Math.max(0.04, Math.log10(rate / 1e4) / Math.log10(1e8 / 1e4))) : 0, lit = Math.round(part * TICKS); turn = (turn + 1) % TICKS; ticks.forEach((t, i) => { t.setAttribute('stroke', i < lit ? glow[i] : '#25472f'); t.setAttribute('opacity', i < lit && live && i === turn % Math.max(1, lit) ? '.35' : '1'); }); }
const speed = (v) => { const u = v >= 1e9 ? [v / 1e9, 'billion hashes a second'] : v >= 1e6 ? [v / 1e6, 'million hashes a second'] : v >= 1e3 ? [v / 1e3, 'thousand hashes a second'] : [v, 'hashes a second']; $('#rate').textContent = u[0] >= 100 ? Math.round(u[0]) : u[0] >= 10 ? u[0].toFixed(1) : v >= 1e3 ? u[0].toFixed(2) : Math.round(u[0]); $('#unit').textContent = u[1]; };

// ---------- the work ----------
let live = false, crew = [], job = null, soon, refresh, found = 0, earned = 0n, rates = [], awake = null;
const hand = (w) => w.postMessage(job ? { id: job.job, head: job.head, bits: job.bits } : { head: null });
function staff() {
  const want = Number(threads.value); while (crew.length > want) crew.pop().terminate();
  while (crew.length < want) { const w = new Worker('/mine-worker.js', { type: 'module' }); w.onmessage = ({ data }) => { if (data.kernel) $('#kernel').textContent = data.kernel; else if (data.hashes) rates.push([performance.now(), data.hashes]); else if (data.nonce) send(data); }; w.onerror = () => { $('#err').textContent = 'A mining thread did not start in this browser.'; }; w.postMessage({ duty: duty.value / 100 }); crew.push(w); if (job) hand(w); }
}
async function fetchWork() {
  if (!live) return; const a = to.value.trim().toLowerCase(); if (!isAddress(P, a)) { $('#err').textContent = 'The address for the coins is not a WRIT address.'; return; }
  try { const w = await api(`work?to=${a}&note=${encodeURIComponent(words.value.replace(/[^\x20-\x7e]/g, '').slice(0, 40))}`); $('#err').textContent = ''; if (live && w.job !== job?.job) { const moved = w.height !== job?.height; job = { ...w, head: unhex(w.header) }; for (const x of crew) hand(x); if (moved) tell(`looking for block ${n(w.height)}`); } }
  catch (e) { $('#err').textContent = say(e); } clearTimeout(refresh); if (live) refresh = setTimeout(fetchWork, 10_000);
}
async function send({ id, nonce }) {
  if (id !== job?.job) return; const at = job; job = null;
  try { const r = await api('work', { job: id, nonce: hex(nonce) }); if (r.accepted) { found++; earned += BigInt(r.reward); $('#found').textContent = n(found); $('#earned').textContent = coin(earned, 2); tell(`found block ${n(r.height)}, ${coin(r.reward)} tWRIT`, true); toast(h`<b>You found block ${n(r.height)}</b><span class="s">${coin(r.reward)} tWRIT for you. ${links.block(r.id, 'Look at it')}</span>`, { stay: 8_000 }); } }
  catch (e) { tell(`block ${n(at.height)}: ${e.message}`); } fetchWork();
}
async function start() {
  if (!to.value.trim()) { try { if (!me()) await makeWallet({ then: 'Start mining', title: 'Where should the coins go?' }); to.value = me().address; } catch (e) { if (e !== STOP) $('#err').textContent = say(e); return; } } if (!isAddress(P, to.value.trim().toLowerCase())) { $('#err').textContent = 'That is not a WRIT address, they start with writ1.'; return; }
  live = true; stay(true); rates = []; btn.textContent = 'Stop'; btn.classList.remove('main'); staff(); tell(`started with ${plural(crew.length, 'thread')}`); fetchWork(); try { awake = await navigator.wakeLock?.request('screen'); } catch { /* the screen may sleep */ }
}
function stop() { live = false; stay(false); job = null; clearTimeout(refresh); for (const w of crew) w.terminate(); crew = []; rates = []; btn.textContent = 'Start mining'; btn.classList.add('main'); tell('stopped'); speed(0); dial(0); $('#expect').textContent = '–'; awake?.release?.().catch(() => {}); awake = null; }
btn.onclick = () => (live ? stop() : start()); on('tip', () => fetchWork());
setInterval(() => { if (!live) return; const now = performance.now(); rates = rates.filter(([t]) => now - t < 6_000); const s = rates.length ? (now - rates[0][0] + 500) / 1000 : 1, rate = rates.reduce((a, [, v]) => a + v, 0) / s; speed(rate); dial(rate); if (rate && hard) $('#expect').textContent = span(hard / rate); }, 250); dial(0);

// ---------- around it ----------
let hard = 0; keep(async () => {
  const [s, m] = await Promise.all([api('stats'), api('miners?count=10' + (isAddress(P, to.value.trim()) ? '&address=' + to.value.trim() : ''))]); hard = Number(s.next); const mine = to.value.trim(); $('#many').textContent = plural(m.miners, 'address', 'addresses');
  put($('#board'), m.items.length ? h`${m.items.map((x) => h`<a href="/address/${x.address}"><span class="t">${n(x.place)}. <span class="mono" style="font-size:14px">${x.address.slice(0, 14)}…${x.address.slice(-5)}</span>${x.address === mine ? h` <span class="tag on">you</span>` : ''}</span><span class="r">${plural(x.blocks, 'block')}</span></a>`)}${m.you && m.you.blocks && !m.items.some((x) => x.address === mine) ? h`<a href="/address/${mine}"><span class="t">${n(m.you.place)}. You</span><span class="r">${plural(m.you.blocks, 'block')}</span></a>` : ''}` : h`<div class="empty">No block yet. The first one is open to anybody.</div>`);
});
{ const cmd = (t) => h`<div class="cmdline"><code>${t}</code>${copyable(t)}</div>`, dir = cfg.github ? cfg.github.split('/')[1] : 'writ', show = () => put($('#cmd'), h`${cfg.github ? cmd(`git clone https://github.com/${cfg.github} && cd ${dir}`) : ''}${cmd(`node tools/miner.mjs --node ${location.origin} --to ${isAddress(P, to.value.trim()) ? to.value.trim() : 'YOUR_ADDRESS'}`)}`); show(); to.addEventListener('input', show); document.addEventListener('wallet', show); }
