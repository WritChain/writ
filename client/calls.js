// The weekly price calls. The rules live in lib/apps/calls.js, the calls and the prices are records this page has proven.
import { $, $$, h, put, api, ago, short, on, plural } from '/common.js';
import { pill, chain, ready, run, follow, purse, onChecked, me } from '/me.js';
import { COINS, weekOf, shift, calls, closing, settle, callText, parse } from '/lib/apps/calls.js';

pill($('#light')); purse($('#purse')); const now = () => weekOf(Date.now()), money = (v) => '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(Number(v)) ? 0 : 2, maximumFractionDigits: 2 }), q = new URLSearchParams(location.search);
let coinNow = COINS.includes(q.get('coin')) ? q.get('coin') : 'BTC', week = now(), author = null, seq = 0; { const m = /^(\d{4})-w(\d{2})$/.exec(q.get('week') ?? ''); if (m) { const jan = Date.UTC(+m[1], 0, 4), w = shift(weekOf(jan), +m[2] - 1); if (w.name === m[0] && w.opens <= now().opens) week = w; } }
put($('#coins'), COINS.map((c) => h`<button type="button" data-coin="${c}" aria-pressed="${String(c === coinNow)}">${c}</button>`)); $('#coins').onclick = (e) => { const b = e.target.closest('[data-coin]'); if (!b) return; coinNow = b.dataset.coin; for (const x of $$('[data-coin]')) x.setAttribute('aria-pressed', String(x === b)); go(); };
$('#prev').onclick = () => { week = shift(week, -1); go(); }; $('#next').onclick = () => { week = shift(week, 1); go(); };
function go() { history.replaceState(null, '', `/calls?week=${week.name}&coin=${coinNow}`); draw(); }

// ---------- the clock ----------
function clock() {
  const t = Date.now(), open = t < week.closes, goal = open ? week.closes : week.settles, left = Math.max(0, goal - t); $('#clockhead').textContent = open ? 'calls close in' : left ? 'the week closes in' : 'this week is over'; const s = Math.floor(left / 1000);
  put($('#clock'), [[Math.floor(s / 86_400), 'days'], [Math.floor((s % 86_400) / 3600), 'hours'], [Math.floor((s % 3600) / 60), 'min'], [s % 60, 'sec']].map(([v, u]) => h`<div><b>${String(v).padStart(2, '0')}</b><span>${u}</span></div>`)); $('#formbox').hidden = !open;
} setInterval(clock, 1000);

// ---------- records ----------
async function all(w, topic, most = 500) { const out = []; let before; for (;;) { const l = await w.read(topic, { count: 50, before }); out.push(...l); if (l.next === null || out.length >= most) return out; before = l.next; } }
// The newest price, or the one of the minute a week is settled by. The node finds the record, the light client proves it.
async function price(w, wk) {
  const topic = `feed/${coinNow.toLowerCase()}-usd`; if (!author) return null; if (!wk) { const [r] = await w.read(topic, { count: 1, by: author }), m = r && /USD (\d+\.\d{2}) at (\S+Z)/.exec(r.text); return m ? { price: Number(m[1]), at: m[2], id: r.id, time: r.time } : null; }
  let before = '', seen = []; for (let i = 0; i < 40; i++) { const l = await api(`topic/records?name=${topic}&by=${author}&count=100${before}`); seen = seen.filter((r) => r.time * 1000 < wk.settles + 2 * 86_400_000).concat(l.items); if (l.next === null || (l.items.at(-1)?.time ?? 0) * 1000 < wk.settles) break; before = '&before=' + l.next; }
  const c = closing(wk, coinNow, seen, author); if (!c) return null; const r = await w.check(c.record), own = r.by === author && r.topic === topic && closing(wk, coinNow, [r], author); if (own?.price !== c.price) throw new Error('the price record does not hold'); return { price: c.price, id: r.id, time: r.time };
}

async function draw() {
  const turn = ++seq, w = await chain(), cur = now(); clock(); $('#week').textContent = week.name; $('#next').disabled = week.opens >= cur.opens; $('#lab').textContent = coinNow; $('#p').placeholder = 'a price';
  author ??= (await api('node')).clerk; const over = Date.now() >= week.settles, [recs, waiting, end, last] = await Promise.all([all(w, week.topic), api(`topic/records?name=${week.topic}&count=1`).then((r) => r.waiting), over ? price(w, week) : null, price(w)]); if (turn !== seq) return;
  const { calls: list, late } = calls(week, [...recs, ...waiting]), mine = me()?.address, set = list.filter((c) => c.coin === coinNow), mark = end ?? (over ? null : last), ranked = mark ? settle(list, coinNow, mark.price) : [...set].sort((a, b) => b.price - a.price);
  put($('#feedtext'), author ? h`Prices come from the records in <a class="link" href="/topic/feed/${coinNow.toLowerCase()}-usd">feed/${coinNow.toLowerCase()}-usd</a>, which this node writes every hour: the middle of what Coinbase, Kraken, Bitstamp and Gemini say. The first one after the close settles the week.` : 'This node writes no price feed, so the week has calls here and no winner yet.');
  $('#feed').textContent = mark ? `${end ? 'closed at' : 'now'} ${money(mark.price)}` : ''; $('#what').textContent = end ? 'how close everybody came' : 'where everybody stands'; $('#many').textContent = plural(set.length, 'call'); $('#tablehead').textContent = end ? 'result' : mark ? 'closest to the price right now' : 'calls';
  if (last) $('#p').placeholder = String(coinNow === 'BTC' ? Math.round(last.price / 500) * 500 : Math.round(last.price / 10) * 10);          // a round number near the market
  field(set, mark, !!end, mine); $('#lastbox').hidden = $('#lastbox').hidden || week.name !== cur.name; if (week.name === cur.name) before(w).catch(() => {});
  put($('#list'), ranked.length ? h`${ranked.map((c, i) => h`<a href="/record/${c.id}"><span><span class="t">${mark ? h`<span class="${i ? 'dim' : 'neon'}">${i + 1}.</span> ` : ''}${money(c.price)}${c.by === mine ? h` <span class="tag on">you</span>` : ''}${end && !i ? h` <span class="tag ok">winner</span>` : ''}</span><span class="s" style="margin-top:4px"><span>${short(c.by, 9, 4)}</span>${c.waiting ? h`<span class="warn">waiting for its block</span>` : ago(c.time)}${c.checked ? h`<span class="ok">✓ proven</span>` : ''}</span></span><span class="r">${c.share !== undefined ? h`${(c.share * 100).toFixed(2)}%<br><span class="dim">off</span>` : ''}</span></a>`)}${late.filter((c) => c.coin === coinNow).length ? h`<div class="empty">${plural(late.filter((c) => c.coin === coinNow).length, 'call')} came after Friday and did not count.</div>` : ''}` : h`<div class="empty">${over ? 'Nobody made a call that week.' : `Nobody has called ${coinNow} this week yet. The board is yours.`}</div>`);
}
// Who won the week before, next to the week that is open.
let told = ''; async function before(w) {
  const wk = shift(now(), -1), key = wk.name + coinNow; if (told === key) { $('#lastbox').hidden = false; return; } const [recs, end] = await Promise.all([all(w, wk.topic), price(w, wk)]), [best] = end ? settle(calls(wk, recs).calls, coinNow, end.price) : []; if (!best) { if (!end) $('#lastbox').hidden = true; return; } told = key;
  $('#lastbox').hidden = false; $('#lastprice').textContent = `closed at ${money(end.price)}`; put($('#last'), h`<a href="/calls?week=${wk.name}&coin=${coinNow}"><span><span class="t">${money(best.price)} <span class="tag ok">winner</span></span><span class="s" style="margin-top:4px">${short(best.by, 9, 4)}</span></span><span class="r">${(best.share * 100).toFixed(2)}%<br><span class="dim">off</span></span></a>`);
}
// Every call as a pin on one line of prices, with the market as a dashed line.
function field(set, mark, closed, mine) {
  const el = $('#field'), v = [...set.map((c) => c.price), ...(mark ? [mark.price] : [])]; if (!v.length) return put(el, h`<div class="empty">The first call and the first price will show up here.</div>`); const sorted = [...v].sort((a, b) => a - b), mid = mark?.price ?? sorted[sorted.length >> 1], far = Math.max(mid * 0.02, ...v.map((x) => Math.min(Math.abs(x - mid), mid * 0.5))) * 1.15, lo = Math.max(0, mid - far), hi = mid + far, X = (p) => Math.max(0, Math.min(100, ((p - lo) / (hi - lo)) * 100));
  const taken = []; put(el, h`<div class="field" role="img" aria-label="${plural(set.length, 'call')} between ${money(sorted[0])} and ${money(sorted.at(-1))}${mark ? `, the price is ${money(mark.price)}` : ''}">${mark ? h`<div class="now ${X(mark.price) > 62 ? 'r' : ''}" style="left:${X(mark.price)}%">${closed ? 'closed at' : 'price now'} ${money(mark.price)}</div>` : ''}<div class="mid"></div>${[...set].sort((a, b) => a.price - b.price).map((c) => { const x = X(c.price); let up = 26; while (taken.some(([tx, tu]) => Math.abs(tx - x) < 3 && tu === up) && up < 62) up += 12; taken.push([x, up]); return h`<a class="pin ${c.by === mine ? 'me' : ''}" href="/record/${c.id}" title="${money(c.price)} by ${short(c.by, 9, 4)}" style="left:${x}%;height:${up}px;margin-top:-${up}px"></a>`; })}<div class="ends"><span>${money(Math.round(lo))}</span><span>${money(Math.round(hi))}</span></div></div>`);
}
const redraw = () => draw().catch((e) => put($('#list'), h`<div class="empty bad">${e.message}</div>`)); onChecked(redraw); on('tx', (t) => { if (t.topic === week.topic) redraw(); }); document.addEventListener('wallet', redraw); redraw();

const f = $('#f'); f.onsubmit = (e) => { e.preventDefault(); run($('[type=submit]', f), async () => {
  const p = $('#p').value.trim().replace(/[$,\s]/g, ''), text = callText(coinNow, p); if (!parse(text)) throw new Error('write a price in dollars, such as 48000 or 1450.50'); const w = await chain(false), cur = now(); if (week.name !== cur.name) { week = cur; } if (Date.now() > week.closes) throw new Error('calls for this week are closed');
  const key = await ready('Back to your call'), r = await w.write(key, week.topic, text, { epochs: 24 * 8 }); $('#p').value = ''; follow(r.id, `Your call, ${coinNow} at ${money(p)},`, `/record/${r.id}`); redraw();
}, { err: $('.err', f), label: 'Signing' }); };
