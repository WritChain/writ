// The board: rankings of the hour across all topics, and the page of a single topic.
import { $, $$, h, put, api, keep, coin, ago, links, plural, n, topicHref, short } from '/common.js';
import { pill, chain, onChecked } from '/me.js';
import { row, writeForm, hour } from '/records.js';

const name = location.pathname.startsWith('/topic/') ? location.pathname.slice(7).split('/').map((s) => { try { return decodeURIComponent(s); } catch { return s; } }).join('/').replace(/\/$/, '') : null;
const start = new URLSearchParams(location.search), q = name ? 'name=' + encodeURIComponent(name) : ''; let tab = start.get('show') ?? 'now', epoch = null, older = null;
pill($('#light'));

const TABS = name ? { now: 'This hour', all: 'Every record', votes: 'Attestations' } : { now: 'This hour', open: 'Still open', ever: 'All time', new: 'Newest' }; if (!TABS[tab]) tab = 'now';
put($('#tabs'), Object.entries(TABS).map(([k, t]) => h`<button type="button" role="tab" data-tab="${k}" aria-selected="${String(k === tab)}">${t}</button>`));
$('#tabs').onclick = (e) => { const b = e.target.closest('[data-tab]'); if (!b) return; tab = b.dataset.tab; epoch = null; older = null; for (const x of $$('[data-tab]')) x.setAttribute('aria-selected', String(x === b)); redraw(); };

const gone = (e) => Math.round((1 - e.left / (e.to - e.from + 1)) * 100);
const heaviest = (l) => l.reduce((m, r) => (BigInt(r.weight) > m ? BigInt(r.weight) : m), 0n), list = (l, o) => h`<div class="recs">${l.map((r) => row(r, { top: heaviest(l), topic: !name, ...o }))}</div>`, none = (t) => h`<div class="empty">${t}</div>`;
const more = (next) => (next ? h`<div class="morebar"><button class="btn small" type="button" id="more">Show older ones</button></div>` : '');
function vote(a) { const s = a.score > 0 ? ['ok', 'agrees'] : a.score < 0 ? ['bad', 'disagrees'] : ['', 'no side']; return h`<a class="vote" href="/record/${a.record}"><span class="tag ${s[0]}">${Math.abs(a.score) === 1 || !a.score ? s[1] : `score ${n(a.score)}`}</span><span class="s mono">${short(a.by, 9, 4)} is ${a.confidence}% sure</span><span>${ago(a.time)}</span><b class="num">${coin(a.weight, 4)}</b></a>`; }

// Across topics
async function board() {
  const s = await api('stats'); put($('#hour'), h`<span>${hour(s.epoch, s.blockTime && s.height > 45 ? s.blockTime : s.target)}</span><div class="bar"><i style="width:${gone(s.epoch)}%"></i></div>`); $('#note').textContent = plural(s.records, 'record') + ' so far';
  if (tab === 'now') { const t = await api('top/now?count=25'); if (t.rank.length) return put($('#list'), list(t.rank)); const w = await api('records?count=12'), l = [...w.waiting, ...w.items]; return put($('#list'), h`<div class="empty">Nobody has backed a record in this hour yet. The first attestation takes the first place.</div>${l.length ? h`<div class="subhd">the newest records</div>${list(l, { place: null })}` : ''}`); }
  if (tab === 'new') { const r = await api(`records?count=25${older ? '&before=' + older : ''}`), l = older ? r.items : [...r.waiting, ...r.items]; put($('#list'), h`${l.length ? list(l, { place: null }) : none('There is no record yet. The first one could be yours.')}${more(r.next)}`); const b = $('#more'); if (b) b.onclick = () => { older = r.next; redraw(); }; return; }
  const t = await api(`top/${tab}?count=25`); put($('#list'), t.rank.length ? list(t.rank) : none(tab === 'open' ? 'Nothing that is still open has any weight yet.' : 'No record has any weight yet.'));
}
async function topics() {
  const t = await api('topics?sort=latest&count=14'); put($('#topicbox'), h`<div class="hd"><span>topics</span><b>${n(t.total)}</b></div>${t.items.length ? h`<div class="list">${t.items.map((x) => h`<a href="${topicHref(x.name)}"><span class="t cut">${x.name}</span><span class="r dim">${n(x.records)}</span></a>`)}</div>` : h`<div class="empty">A topic exists as soon as somebody writes in it. Any name will do.</div>`}`);
}

// One topic
async function topic() {
  const t = await api('topic?' + q), s = await api('stats'); $('#note').textContent = `${plural(t.records, 'record')}, ${coin(t.weight, 2)} behind ${t.records === 1 ? 'it' : 'them'}`; put($('#hour'), h`<span>${hour(t.now, s.blockTime && s.height > 45 ? s.blockTime : s.target)}</span><div class="bar"><i style="width:${gone(t.now)}%"></i></div>`);
  if (tab === 'now') {
    const at = epoch ?? t.now.epoch, r = epoch === null ? { ...t.now, rank: t.rank } : await api(`topic/rank?${q}&epoch=${epoch}`), running = at === t.now.epoch, w = running ? t.waiting : [];
    put($('#list'), h`<div class="subhd row apart"><span>${running ? 'ranking so far' : h`final ranking of hour ${n(at)}, blocks ${n(r.from)} to ${n(r.to)}`}</span><span class="row" style="gap:6px"><button class="btn small" type="button" id="prev" ${at <= 0 ? 'disabled' : ''}>Earlier</button><button class="btn small" type="button" id="next" ${running ? 'disabled' : ''}>Later</button></span></div>${w.length ? list(w, { place: null }) : ''}${r.rank.length ? list(r.rank) : none(running ? 'Nobody has backed a record here in this hour yet.' : 'Nobody backed a record in that hour.')}`);
    $('#prev').disabled = at <= 0; $('#next').disabled = running; $('#prev').onclick = () => { epoch = at - 1; redraw(); }; $('#next').onclick = () => { epoch = at + 1 >= t.now.epoch ? null : at + 1; redraw(); }; return;
  }
  if (tab === 'votes') { const r = await api(`topic/attestations?${q}&count=50${older ? '&before=' + older : ''}`), l = older ? r.items : [...r.waiting, ...r.items]; put($('#list'), h`${l.length ? h`<div class="votes">${l.map(vote)}</div>` : none('No attestation in this topic yet.')}${more(r.next)}`); const b = $('#more'); if (b) b.onclick = () => { older = r.next; redraw(); }; return; }
  const r = await api(`topic/records?${q}&count=25${older ? '&before=' + older : ''}`), l = older ? r.items : [...r.waiting, ...r.items]; put($('#list'), h`${l.length ? list(l, { place: null }) : none('Nothing has been written here yet. The topic starts with the first record.')}${more(r.next)}`); const b = $('#more'); if (b) b.onclick = () => { older = r.next; redraw(); };
}
// The same records once more, but taken from proofs: this browser judges every one of them.
async function proven() {
  const el = $('#topicbox'); try { const w = await chain(), l = await w.read(name, { count: 25 }); put(el, h`<div class="hd"><span>checked here</span></div><div class="bd" style="font-size:15px;line-height:1.6">${l.length ? h`This browser has proven ${l.next === null ? (l.length === 1 ? 'the one record' : `all ${n(l.length)} records`) : `the newest ${n(l.length)} records`} of this topic against block headers it checked itself.` : 'There is nothing to prove here yet.'}</div>`); } catch (e) { put(el, h`<div class="hd"><span>checked here</span></div><div class="bd bad" style="font-size:15px;line-height:1.6">A record of this topic could not be proven: ${e.message}.</div>`); }
}

async function draw() { try { await (name ? topic() : board()); } catch (e) { put($('#list'), none(e.message)); } }
const redraw = keep(draw, 'tip', 'tx'); document.addEventListener('wrote', redraw);
if (name) {
  document.title = `${name} · WRIT`; $('#title').textContent = name; put($('#crumb'), h`<a href="/board">Board</a> / topic`); const app = name === 'guestbook' ? ['/guestbook', 'the guestbook'] : name.startsWith('calls/') || name.startsWith('feed/') ? ['/calls', 'the price calls'] : name.startsWith('page/') ? ['/p/' + name.slice(5), 'the page'] : name.startsWith('files/') ? ['/anchor', 'file proofs'] : null;
  put($('#lead'), h`Everyone can write here, and whatever people put coins behind rises for the hour.${app ? h` This topic belongs to an app: <a class="link" href="${app[0]}">open ${app[1]}</a>.` : ''}`); onChecked(proven); proven();
} else keep(topics);
writeForm($('#write'), { topic: name ?? start.get('topic') ?? '', fixed: !!name });
