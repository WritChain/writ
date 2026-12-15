// The guestbook: reads its topic as proven records, threads them with the rules in lib/apps/guestbook.js, writes new ones.
import { $, h, put, api, n, coin, ago, short, links, on } from '/common.js';
import { pill, chain, ready, run, follow, purse, onChecked } from '/me.js';
import { TOPIC, read, reply } from '/lib/apps/guestbook.js';
import { utf8, textOk, NETWORKS } from '/lib/sdk.js';

pill($('#light')); purse($('#purse')); let pages = 1, to = null, list = [], turn = 0;
const entry = (e, deep) => h`<div class="entry" id="e-${e.id.slice(0, 12)}"><div class="w">${e.words ? h`<bdi>${e.words}</bdi>` : h`<i class="dim">This node does not show this entry</i>`}</div><div class="s">${links.address(e.by)}${ago(e.time)}${BigInt(e.weight ?? 0) > 0n ? h`<span class="neon">${coin(e.weight, 2)} applause</span>` : ''}${e.checked ? h`<a class="ok" href="/record/${e.id}">✓ proven, block ${n(e.height)}</a>` : ''}${e.waiting ? '' : h`<button type="button" data-back="${e.id}">applaud</button>${deep ? '' : h`<button type="button" data-reply="${e.id}">reply</button>`}`}</div>${e.replies.length ? h`<div class="reps">${e.replies.map((r) => entry(r, true))}</div>` : ''}</div>`;

async function draw() {
  const mine = ++turn, w = await chain(), got = []; let before, next = null; for (let i = 0; i < pages; i++) { const l = await w.read(TOPIC, { count: 40, before }); got.push(...l); next = l.next; if (next === null) break; before = next; }
  const waiting = (await api(`topic/records?name=${TOPIC}&count=1`)).waiting; if (mine !== turn) return; list = got; const book = read([...waiting, ...list]); $('#many').textContent = `${n(list.length)} proven`;
  put($('#book'), book.length ? book.map((e) => entry(e)) : h`<div class="empty">The first page is empty. Whoever signs now is number one for good.</div>`); put($('#older'), next === null ? '' : h`<div class="morebar"><button class="btn small" type="button" id="more">Turn the page</button></div>`); const m = $('#more'); if (m) m.onclick = () => run(m, () => { pages++; return draw(); });
}
const redraw = () => draw().catch((e) => put($('#book'), h`<div class="empty bad">${e.message}</div>`)); onChecked(redraw); on('tx', (t) => { if (t.topic === TOPIC) redraw(); }); document.addEventListener('wrote', redraw); redraw();

// ---------- writing ----------
const t = $('#t'), f = $('#f'), P = NETWORKS.testnet, text = () => { const s = t.value.trim().replace(/\s*\n\s*/g, ' '); return to ? reply(to, s) : s; };
t.oninput = () => { const left = 512 - utf8(text()).length; $('#left').textContent = left; $('#left').classList.toggle('bad', left < 0); };
$('#book').addEventListener('click', (e) => { const b = e.target.closest('[data-reply]'); if (!b) return; to = list.find((x) => x.id === b.dataset.reply); $('#mode').textContent = `reply to ${short(to.by, 9, 4)}`; $('#cancel').hidden = false; t.focus(); t.oninput(); }); $('#cancel').onclick = () => { to = null; $('#mode').textContent = 'sign the book'; $('#cancel').hidden = true; t.oninput(); };
f.onsubmit = (e) => { e.preventDefault(); run($('[type=submit]', f), async () => { if (!t.value.trim()) throw new Error('write something first'); const s = text(); if (!textOk(P, s)) throw new Error('that is too long, an entry may have 512 bytes'); const key = await ready('Back to the book'), w = await chain(false), r = await w.write(key, TOPIC, s, { epochs: 24 * 365 * 10 }); t.value = ''; $('#cancel').click(); follow(r.id, 'Your entry', `/record/${r.id}`); redraw(); }, { err: $('.err', f), label: 'Signing' }); };
