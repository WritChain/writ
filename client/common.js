// What every page shares: the frame around it, safe HTML, numbers and dates, messages, and the node's live stream.
const d = document, site = d.documentElement.dataset;
export const cfg = { x: site.x || '', github: site.github || '', ca: site.ca || '' };
export const $ = (q, root = d) => root.querySelector(q), $$ = (q, root = d) => [...root.querySelectorAll(q)];

// ---------- HTML ----------
// h`<b>${anything}</b>` escapes whatever is put in, so text that strangers wrote into the chain can never become markup. Only what h made
// itself, or what is wrapped in raw(), goes in as it is.
class Html { constructor(s) { this.s = s; } toString() { return this.s; } }
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
const show = (v) => (v === null || v === undefined || v === false || v === true ? '' : v instanceof Html ? v.s : Array.isArray(v) ? v.map(show).join('') : String(v).replace(/[&<>"'`]/g, (c) => ESC[c]));
export const raw = (s) => new Html(s);
export const h = (parts, ...v) => new Html(parts.reduce((out, p, i) => out + p + (i < v.length ? show(v[i]) : ''), ''));
export const put = (el, html) => { if (el) el.innerHTML = show(html); return el; };
export const make = (html) => { const t = d.createElement('template'); t.innerHTML = show(html).trim(); return t.content.firstElementChild; };

// Code on a page: strings, comments and keywords get their colour, everything else is only escaped.
const CODE = /('(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|"(?:[^"\\\n]|\\.)*")|((?<=^|\s)\/\/[^\n]*|<!--[\s\S]*?-->|(?<=^|\n|\s\s)# [^\n]*)|\b(import|from|const|let|await|async|for|of|new|return|if|else|function|export)\b|[&<>"'`]/g;
export const paint = (code) => new Html(code.replace(CODE, (m, s, c, k) => (s ? `<span class="s">${show(s)}</span>` : c ? `<span class="c">${show(c)}</span>` : k ? `<span class="k">${k}</span>` : ESC[m])));

// ---------- the node ----------
export class Refused extends Error { constructor(status, m) { super(m); this.status = status; } }
export async function api(route, body) {
  let r; try { r = await fetch('/v1/' + route, body === undefined ? undefined : body instanceof Uint8Array ? { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new Refused(0, 'The node does not answer. Check your connection and try again.'); }
  if (!r.ok) { let m = `The node answered with an error (${r.status}).`; try { m = (await r.json()).error || m; } catch { /* no reason given */ } throw new Refused(r.status, m); } return r.json();
}
let facts; export const rules = () => (facts ??= api('rules').catch((e) => { facts = null; throw e; }));
// One stream for the page: 'tip' for every block, 'tx' for every new transaction, 'state' when the line comes or goes.
// Without HTTP/2 a browser opens six connections to a server and no more, and a page that was left keeps its own for a while. So the stream
// ends when the page is left, or when its tab has been out of sight for ten seconds, unless it is mining. The node greets every new stream
// with the newest block, so whoever comes back is up to date at once.
const ears = { tip: new Set(), tx: new Set(), state: new Set() }; let stream = null, away, wanted = false, held = false;
function tune() {
  if (stream || !wanted) return; stream = new EventSource('/v1/live'); for (const e of ['tip', 'tx']) stream.addEventListener(e, (m) => { const v = JSON.parse(m.data); for (const g of ears[e]) g(v); });
  stream.onopen = () => ears.state.forEach((g) => g(true)); stream.onerror = () => ears.state.forEach((g) => g(false));
}
const hush = () => { stream?.close(); stream = null; };
export function on(event, f) { ears[event].add(f); wanted = true; tune(); return () => ears[event].delete(f); }
export const stay = (yes) => { held = yes; };
addEventListener('pagehide', hush); addEventListener('pageshow', (e) => { if (e.persisted) tune(); });
document.addEventListener('visibilitychange', () => { clearTimeout(away); if (document.hidden) away = setTimeout(() => { if (!held) hush(); }, 10_000); else tune(); });
// Runs at once, on every new block, and at least once a minute. Bursts of blocks become one run.
export function keep(f, ...events) { let busy = false, again = false; const run = async () => { if (busy) { again = true; return; } busy = true; try { await f(); } catch (e) { console.warn(e.message); } busy = false; if (again) { again = false; setTimeout(run, 400); } }; run(); for (const e of events.length ? events : ['tip']) on(e, run); setInterval(run, 60_000); return run; }

// ---------- numbers, dates, names ----------
export const n = (v, digits = 0) => Number(v).toLocaleString('en-US', { maximumFractionDigits: digits });
export function coin(units, places = 8) { const v = BigInt(units), a = v < 0n ? -v : v, part = (a % 100_000_000n).toString().padStart(8, '0').slice(0, places).replace(/0+$/, ''); return (v < 0n ? '-' : '') + (a / 100_000_000n).toString().replace(/\B(?=(\d{3})+$)/g, ',') + (part ? '.' + part : ''); }
const unit = (v, names, step) => { let i = 0; v = Number(v); while (v >= step && i < names.length - 1) { v /= step; i++; } return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(v >= 10 ? 1 : 2)} ${names[i]}`; };
export const hashrate = (v) => unit(v, ['H/s', 'kH/s', 'MH/s', 'GH/s', 'TH/s', 'PH/s'], 1000), hashes = (v) => unit(v, ['', 'thousand', 'million', 'billion', 'trillion', 'quadrillion'], 1000).trim(), bytes = (v) => unit(v, ['bytes', 'KB', 'MB', 'GB'], 1024);
export const span = (s) => { s = Math.max(0, Math.round(s)); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86_400 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 86_400)} days`; };
const past = (t) => { const s = Math.round(Date.now() / 1000 - t); return s < 5 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86_400 ? `${Math.floor(s / 3600)} h ago` : s < 30 * 86_400 ? `${Math.floor(s / 86_400)} d ago` : new Date(t * 1000).toISOString().slice(0, 10); };
export const when = (t) => new Date(t * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
export const ago = (t) => (t ? h`<time data-t="${t}" title="${when(t)}">${past(t)}</time>` : h`<span class="warn">waiting</span>`);
setInterval(() => { for (const e of $$('time[data-t]')) { const s = past(+e.dataset.t); if (e.textContent !== s) e.textContent = s; } }, 5_000);
export const short = (s, a = 10, b = 6) => (s && s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s ?? '');
export const plural = (k, one, many = one + 's') => `${n(k)} ${Number(k) === 1 ? one : many}`;
export const links = {
  block: (id, text) => h`<a class="link" href="/block/${id}">${text ?? short(String(id))}</a>`, tx: (id, text) => h`<a class="link mono" href="/tx/${id}">${text ?? short(id)}</a>`, record: (id, text) => h`<a class="link" href="/record/${id}">${text ?? short(id)}</a>`,
  address: (a, full) => h`<a class="link mono" href="/address/${a}" title="${a}">${full ? a : short(a, 9, 5)}</a>`, topic: (t) => h`<a class="link" href="/topic/${t.split('/').map(encodeURIComponent).join('/')}"><bdi>${t}</bdi></a>`,
};
export const topicHref = (t) => '/topic/' + t.split('/').map(encodeURIComponent).join('/');

// ---------- messages ----------
let box; export function toast(html, { bad = false, stay = 5_000 } = {}) { if (!box) { box = make(h`<div id="toasts" role="status" aria-live="polite"></div>`); d.body.append(box); } const t = make(h`<div class="toast ${bad ? 'bad' : ''}">${html}</div>`); t.sticky = !stay; box.append(t); if (box.children.length > 4) [...box.children].find((x) => !x.sticky && x !== t)?.remove(); const gone = () => t.remove(); if (stay) setTimeout(gone, stay); return { set: (x, o = {}) => { put(t, x); t.classList.toggle('bad', !!o.bad); if (o.stay) { t.sticky = false; setTimeout(gone, o.stay); } }, gone }; }
const COPY = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="13" height="13" rx="3"/><path d="M4 16V6a3 3 0 0 1 3-3h9"/></svg>';
export const copyable = (v, what = 'Copied') => h`<button class="copy" type="button" data-copy="${v}" data-what="${what}" aria-label="Copy">${raw(COPY)}</button>`;
d.addEventListener('click', async (e) => { const b = e.target.closest('[data-copy]'); if (!b) return; e.preventDefault(); try { await navigator.clipboard.writeText(b.dataset.copy); toast(b.dataset.what || 'Copied', { stay: 1_800 }); } catch { toast('The browser did not allow copying. Select the text instead.', { bad: true }); } });
export function dialog(html, { closable = true, onClose } = {}) { const m = make(h`<dialog>${closable ? h`<button class="x" type="button" aria-label="Close">×</button>` : ''}<div class="in"></div></dialog>`); put($('.in', m), html); d.body.append(m); m.showModal(); if (!closable) m.addEventListener('cancel', (e) => e.preventDefault()); $('.x', m)?.addEventListener('click', () => m.close()); m.addEventListener('click', (e) => { if (closable && e.target === m) m.close(); }); m.addEventListener('close', () => { m.remove(); onClose?.(); }); return m; }

// ---------- the mark: two ticks that read as a W ----------
let ids = 0;
export const MARK = (s = 24, flat) => { const k = `m${ids++}`; return raw(`<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="3.8" aria-hidden="true"><defs><linearGradient id="${k}a" x1="0" y1="0" x2=".6" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#9db8a6"/></linearGradient><linearGradient id="${k}b" x1=".9" y1="0" x2=".2" y2="1"><stop offset="0" stop-color="#d4ff3d"/><stop offset=".55" stop-color="#1fe02a"/><stop offset="1" stop-color="#00a80c"/></linearGradient><mask id="${k}m" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24"><path fill="#fff" d="M0 0h24v24H0z"/><path stroke="#000" stroke-width="5.8" d="M10.5 12.7l3.8 5.6 7-12.6"/></mask></defs><path mask="url(#${k}m)" stroke="${flat || `url(#${k}a)`}" d="M2.75 12.7l3.8 5.6 7-12.6"/><path stroke="${flat || `url(#${k}b)`}" d="M10.5 12.7l3.8 5.6 7-12.6"/></svg>`); };
export const BADGE = (s = 120, text = 'WRITTEN · MINED · CHECKED · WRITTEN · MINED · CHECKED · ') => { const k = `b${ids++}`; return raw(`<span class="badge" style="width:${s}px;height:${s}px"><svg class="spin" width="${s}" height="${s}" viewBox="0 0 100 100" aria-hidden="true"><defs><path id="${k}" d="M50 50m-40 0a40 40 0 1 1 80 0a40 40 0 1 1-80 0"/></defs><text font-family="Geist Mono,monospace" font-size="7.4" fill="currentColor" textLength="250" lengthAdjust="spacing"><textPath href="#${k}" textLength="250" lengthAdjust="spacing">${text}</textPath></text></svg><span class="mk">${MARK(Math.round(s * 0.36))}</span></span>`); };
const GH = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2.2c-3.3.7-4-1.4-4-1.4-.6-1.4-1.4-1.8-1.4-1.8-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1.1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.8-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0c2.3-1.5 3.3-1.2 3.3-1.2.7 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .5Z"/></svg>';
const XX = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.9 1.2h3.7l-8 9.2 9.4 12.4h-7.4l-5.8-7.6-6.6 7.6H.5l8.6-9.8L.1 1.2h7.6l5.2 6.9 6-6.9Zm-1.3 19.4h2L6.5 3.3H4.3l13.3 17.3Z"/></svg>';

// ---------- the frame ----------
const NAV = [['/board', 'Board', /^\/(board|topic\/)/], ['/explorer', 'Explorer', /^\/(explorer|block\/|tx\/|record\/|address\/)/], ['/wallet', 'Wallet', /^\/wallet/], ['/mine', 'Mine', /^\/mine/], ['/apps', 'Apps', /^\/(apps|guestbook|calls|anchor|pages|p\/)/], ['/docs', 'Docs', /^\/docs/]];
export const saved = () => { try { return JSON.parse(localStorage.getItem('writ.wallet') || 'null'); } catch { return null; } };
function frame() {
  const w = saved(), a = w && (w.kind === 'curve' ? w.addresses?.curve : w.addresses?.hash), out = (u, t, i) => (u ? h`<a href="${u}" target="_blank" rel="noopener" aria-label="${t}">${raw(i)}</a>` : ''), gh = cfg.github && `https://github.com/${cfg.github}`, x = cfg.x && `https://x.com/${cfg.x}`;
  const top = make(h`<header class="nav"><a class="logo" href="/" aria-label="WRIT, home">${MARK(27)}<span>WRIT</span></a><nav aria-label="Main">${NAV.map(([u, t, re]) => h`<a href="${u}" class="${re.test(location.pathname) ? 'on' : ''}">${t}</a>`)}</nav><span class="ico">${out(gh, 'Source on GitHub', GH)}${out(x, 'WRIT on X', XX)}</span><a class="pbtn main" id="navcta" href="/wallet">${a ? short(a, 9, 4) : 'Open wallet'}</a><button class="pbtn burger" type="button" aria-expanded="false">Menu</button></header>`);
  d.body.prepend(make(h`<a class="skip" href="#main">Skip to the content</a>`), top); const b = $('.burger', top); b.onclick = () => b.setAttribute('aria-expanded', String(top.classList.toggle('open'))); d.addEventListener('click', (e) => { if (!top.contains(e.target)) top.classList.remove('open'); });
  d.body.append(make(h`<footer class="foot"><div class="card"><div style="color:var(--fog)">${BADGE(136)}</div><div><a class="logo" href="/" style="font-size:30px">${MARK(36)}<span>WRIT</span></a>
    <div class="cols"><div><a href="/board">Board</a><a href="/explorer">Explorer</a><a href="/wallet">Wallet</a><a href="/mine">Mine</a></div><div><a href="/guestbook">Guestbook</a><a href="/calls">Price calls</a><a href="/anchor">File proofs</a><a href="/pages">Pages</a></div><div><a href="/docs">Documentation</a><a href="/whitepaper">Whitepaper</a><a href="/docs#api">API</a><a href="/docs#node">Run a node</a></div><div><a href="/#life">How a record lives</a><a href="/#roadmap">Roadmap</a><a href="/#faq">Questions</a>${gh ? h`<a href="${gh}" target="_blank" rel="noopener">GitHub</a>` : ''}${x ? h`<a href="${x}" target="_blank" rel="noopener">X</a>` : ''}</div></div>
    <p class="fine">WRIT is a proof-of-work chain for records, running as a public testnet. $WRIT is the token on Robinhood Chain that carries the project to mainnet. Open source under BSD-3-Clause.</p></div></div></footer>`));
}
frame();
export const token = () => (cfg.ca ? h`<button class="ca" type="button" data-copy="${cfg.ca}" data-what="Contract address copied"><span class="cap">$WRIT</span><code>${cfg.ca}</code></button>` : h`<span class="ca"><span class="cap">$WRIT</span><code>launching on Robinhood Chain</code></span>`);
