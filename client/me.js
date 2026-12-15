// The reader's own side of the chain: the wallet in this browser, the light client that checks what the node says, and what happens
// between a click on "write" and a proven place in a block.
import { $, $$, h, put, dialog, toast, api, rules, saved, coin, short, links, copyable, on, n, MARK } from '/common.js';
import { connect, toAddress, fromAddress, newWords, wordsOk, keyCommitment, SCHEME, NETWORKS } from '/lib/sdk.js';

// ---------- words for errors ----------
// The chain answers in lower-case phrases. A page shows sentences.
export function say(e) {
  if (e?.short !== undefined) return `Not enough coins: ${coin(e.short, 4) === '0' ? 'a little' : coin(e.short, 4)} more needed. Take some from the faucet, or mine them.`;
  const s = String(e?.message || e || 'something went wrong'); return s[0].toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? '' : '.');
}
export const STOP = Symbol('closed');                                                     // thrown when the reader closes a dialog: nothing to report
// Runs something behind a button: no double clicks, a spinner meanwhile, and the reason under the button when it does not work.
export async function run(button, f, { err, label = 'One moment' } = {}) {
  if (button.disabled) return; const was = [...button.childNodes]; button.disabled = true; put(button, h`<i class="spin1"></i>${label}`); if (err) err.textContent = '';
  try { return await f(); } catch (e) { if (e !== STOP) { if (e instanceof TypeError || e instanceof ReferenceError) console.error(e); if (err) err.textContent = say(e); else toast(say(e), { bad: true }); } } finally { button.disabled = false; button.replaceChildren(...was); }
}

// ---------- the light client ----------
let link; const pills = new Set(); let last = ['busy', 'checking block headers']; const told = new Set();
function tell(cls, text, again = false) { last = [cls, text, again]; for (const p of pills) show(p); }
function show(p) { const [cls, text, again] = last; p.className = 'light ' + cls; put(p, h`<i></i><span>${text}</span>${again ? h`<button type="button">start over</button>` : ''}`); const b = $('button', p); if (b) b.onclick = async () => { const w = await chain(false); w.light.forget(); sync(w); }; }
async function sync(w) {
  try { const t = await w.light.sync(); tell('ok', `${n(t.height + 1)} block headers ${w.light.jumped ? 'checked or proven' : 'checked'} in this browser`); for (const f of told) f(t); return t; }
  catch (e) { const less = /less work/.test(e.message); tell('bad', e.status === 0 ? 'the node does not answer' : less ? 'this node shows less work than you saw before' : `check failed: ${e.message}`, less); throw e; }
}
export const network = async () => ((await rules()).network === 'writ-regtest' ? 'regtest' : 'testnet');
// One client for the page. It follows every new block by itself. With `synced` false the caller does not wait for the first pass.
export async function chain(synced = true) {
  link ??= (async () => { const w = await connect({ network: await network(), sync: false, onProgress: (p) => tell('busy', `checking headers, ${n(p.height)} of ${n(p.target)}`) }); await w.hello(); const first = sync(w); first.catch(() => {}); on('tip', () => sync(w).catch(() => {})); return { w, first }; })(); link.catch(() => { link = null; });
  const { w, first } = await link; if (synced) await first.catch(() => sync(w)); return w;
}
export const onChecked = (f) => { told.add(f); return () => told.delete(f); };
// Puts the line "N block headers checked in this browser" into an element.
export function pill(el) { if (!el) return; pills.add(el); el.title = 'This page downloads the block headers, redoes the proof-of-work test on each one, and checks every record it shows against them.'; show(el); chain(false).catch((e) => tell('bad', say(e))); }

// ---------- the wallet: twelve words, kept here ----------
const KEEP = 'writ.wallet', OPEN = 'writ.words', text = new TextEncoder(), b64 = (b) => btoa(String.fromCharCode(...b)), un64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
let worker, seq = 0; const open = new Map();
function ask(m) {
  if (!worker) { worker = new Worker('/sign-worker.js', { type: 'module' }); worker.onmessage = ({ data }) => { const p = open.get(data.n); open.delete(data.n); if (data.error) p?.no(new Error(data.error)); else p?.ok(data); }; worker.onerror = () => { for (const p of open.values()) p.no(new Error('the signing part of this page did not start, reload it')); open.clear(); worker = null; }; }
  return new Promise((ok, no) => { const id = ++seq; open.set(id, { ok, no }); worker.postMessage({ n: id, ...m }); });
}
const lockKey = async (password, salt, rounds) => crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, await crypto.subtle.importKey('raw', text.encode(password), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const changed = () => { const m = me(), b = $('#navcta'); if (b) b.textContent = m ? short(m.address, 9, 4) : 'Open wallet'; document.dispatchEvent(new Event('wallet')); };
const heldWords = () => { try { return sessionStorage.getItem(OPEN); } catch { return null; } };

// Who is writing: { address, kind, addresses, locked, protected }, or null when there is no wallet here.
export function me() { const s = saved(); return s?.addresses ? { address: s.addresses[s.kind], kind: s.kind, addresses: s.addresses, protected: !!s.lock, locked: !!s.lock && !heldWords() } : null; }
export async function store(words, { kind = 'hash', password = '' } = {}) {
  const k = await ask({ words }), P = NETWORKS.testnet, keep = { kind, addresses: { hash: toAddress(P, k.hash.h20), curve: toAddress(P, k.curve.h20) } };
  if (password) { const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)), rounds = 600_000; keep.lock = { salt: b64(salt), iv: b64(iv), rounds, data: b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await lockKey(password, salt, rounds), text.encode(words)))) }; sessionStorage.setItem(OPEN, words); } else { keep.words = words; sessionStorage.removeItem(OPEN); }
  localStorage.setItem(KEEP, JSON.stringify(keep)); changed(); return me();
}
export const setKind = (kind) => { localStorage.setItem(KEEP, JSON.stringify({ ...saved(), kind })); changed(); };
export const forget = () => { localStorage.removeItem(KEEP); sessionStorage.removeItem(OPEN); changed(); };
export const lock = () => { sessionStorage.removeItem(OPEN); changed(); };
export async function unlock(password) { const { lock: l } = saved(); try { const w = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(l.iv) }, await lockKey(password, un64(l.salt), l.rounds), un64(l.data))); sessionStorage.setItem(OPEN, w); changed(); return w; } catch { throw new Error('that is not the password'); } }
export const words = () => saved()?.words ?? heldWords();
addEventListener('storage', (e) => { if (e.key === KEEP || e.key === null) changed(); });                     // another tab made or changed the wallet

// Signs for one of the two addresses. A classic address that has moved to the hash-based key signs with that key from then on.
export async function signer(kind = me().kind) {
  const w = words(); if (!w) throw new Error('the wallet is locked'); const P = NETWORKS.testnet, address = saved().addresses[kind], from = fromAddress(P, address); let use = kind;
  const bound = await api('key/' + address); if (bound.moved) { const k = await ask({ words: w }); if (keyCommitment(k.hash.pub) !== bound.commitment) throw new Error('this address has moved to a key that is not in this wallet'); use = 'hash'; }
  return { h20: from, address, scheme: use === 'hash' ? SCHEME.HASH : SCHEME.CURVE, sign: (digest) => ask({ words: w, kind: use, digest }).then(({ scheme, pub, sig }) => ({ scheme, pub, sig })) };
}
export const publicKey = async () => (await ask({ words: words() })).hash.pub;
export const gift = () => api('faucet', { address: me().address });

// ---------- getting a wallet when one is needed ----------
const grid = (w) => h`<div class="words">${w.split(' ').map((x) => h`<span>${x}</span>`)}</div>`;
function waitFor(m, f) { return new Promise((ok, no) => { m.addEventListener('close', () => no(STOP)); f((v) => { ok(v); m.close(); }); }); }

export function askPassword() {
  const m = dialog(h`<h2>Unlock your wallet</h2><p>The words are encrypted in this browser. The password opens them for this tab.</p><form class="gap"><input type="text" autocomplete="username" value="WRIT wallet" hidden><label for="pw">Password</label><input id="pw" type="password" autocomplete="current-password"><p class="err"></p><div class="row end gap"><button class="btn main" type="submit">Unlock</button></div></form>`);
  return waitFor(m, (done) => { const f = $('form', m); $('#pw', m).focus(); f.onsubmit = (e) => { e.preventDefault(); run($('button[type=submit]', f), async () => done(await unlock($('#pw', m).value)), { err: $('.err', f), label: 'Unlocking' }); }; });
}

// The whole start in one dialog: twelve words, coins from the faucet, and back to what the reader wanted to do.
export function makeWallet({ then = 'Done', title = 'You need a wallet for this' } = {}) {
  const m = dialog('');
  return waitFor(m, (done) => {
    const box = $('.in', m), page = (html) => { put(box, html); $('button,input,textarea', box)?.focus(); };
    const start = () => {
      page(h`<div style="margin-bottom:18px">${MARK(54)}</div><h2>${title}</h2><p>It is made here, in your browser, out of twelve words. There is no account and nothing to install.</p><div class="row" style="margin-top:26px"><button class="btn main" id="new">Make a wallet</button><button class="btn" id="old">I have twelve words</button></div><p class="err"></p>`);
      $('#new', box).onclick = (e) => run(e.currentTarget, async () => { const w = newWords(); await store(w); fresh(w); }, { err: $('.err', box), label: 'Making keys' }); $('#old', box).onclick = old;
    };
    const old = () => {
      page(h`<h2>Type your twelve words</h2><p>They stay in this browser.</p><form class="gap"><textarea class="mono" rows="3" spellcheck="false" autocapitalize="none" autocomplete="off" aria-label="Twelve words"></textarea><p class="err"></p><div class="row end gap"><button class="btn" type="button" id="back">Back</button><button class="btn main" type="submit">Open wallet</button></div></form>`); $('#back', box).onclick = start;
      $('form', box).onsubmit = (e) => { e.preventDefault(); run($('[type=submit]', box), async () => { const w = $('textarea', box).value.trim().toLowerCase().split(/\s+/).join(' '); if (!wordsOk(w)) throw new Error('these are not twelve valid words, check the spelling and the order'); await store(w); done(me()); }, { err: $('.err', box), label: 'Making keys' }); };
    };
    const fresh = (w) => {
      page(h`<h2>Write these words down</h2><p>They are the wallet. Whoever has them has your coins, and without them nobody can get it back.</p>${grid(w)}<div class="row apart"><span class="row"><span class="dim">Copy all twelve</span>${copyable(w, 'Copied. Keep them somewhere safe.')}</span></div><p class="err"></p><div class="row end gap"><button class="btn main" id="go">I have them</button></div>`);
      $('#go', box).onclick = (e) => run(e.currentTarget, async () => { const f = await api('faucet'); if (f.open) page(h`<h2>Your first coins</h2><p>Writing costs a little. The faucet gives you ${coin(f.gift)} tWRIT, enough for ${Math.floor(Number(f.gift) / 25_000_000)} records. You can use them right away.</p><p class="err"></p><div class="row end gap"><button class="btn" id="skip">Not now</button><button class="btn main" id="take">Take ${coin(f.gift)} tWRIT</button></div>`); else page(h`<h2>Your wallet is ready</h2><p>Writing costs a little, and ${f.reason}. You can mine some in this browser meanwhile.</p><p class="err"></p><div class="row end gap"><a class="btn" href="/mine">Open the miner</a><button class="btn main" id="skip">${then}</button></div>`); const t = $('#take', box), s = $('#skip', box); s.onclick = () => done(me()); if (t) t.onclick = () => run(t, async () => { await gift(); toast(h`<b>${coin(f.gift)} tWRIT are yours</b>`, { stay: 3_000 }); done(me()); }, { err: $('.err', box), label: 'Asking the faucet' }); }, { err: $('.err', box) });
    };
    start();
  });
}
// What every "write" button calls first. Returns something that can sign, or throws STOP when the reader backs out.
export async function ready(then) { if (!me()) await makeWallet({ then }); if (me().locked) await askPassword(); return signer(); }

// ---------- after a write ----------
// Says that it is on its way, waits for the block, proves it, says so. Resolves with the proven thing, or null if it fell out.
export async function follow(id, what, href) {
  const t = toast(h`<b>${what} is on its way</b><span class="s">The next block takes it in, about half a minute from now. <a href="${href ?? `/tx/${id}`}">Look at it</a></span>`, { stay: 0 }), w = await chain();
  return new Promise((ok) => {
    let busy = false, over = false, misses = 0; const end = (v) => { over = true; off(); clearInterval(timer); ok(v); };
    const look = async () => {
      if (busy || over) return; busy = true;
      try {
        const s = await api('tx/' + id).catch((e) => { if (e.status === 404) return null; throw e; });                     // no proof before there is a block
        if (!s) { if (++misses > 1) { t.set(h`<b>${what} did not make it</b><span class="s">The node let go of it, most likely because its coins were spent elsewhere. Nothing was paid.</span>`, { bad: true, stay: 12_000 }); end(null); } }
        else if (!s.waiting) { const r = await w.check(id); t.set(h`<b>${what} is in block ${n(r.height)}</b><span class="s">This browser has proven it. <a href="${href ?? `/tx/${id}`}">Look at it</a></span>`, { stay: 9_000 }); end(r); }
      } catch (e) { console.info('not proven yet: ' + e.message); } busy = false;
    };
    const off = onChecked(look), timer = setInterval(look, 12_000); look();
  });
}

// A small line that says who writes here and with how much. Draws itself again when something changes.
export function purse(el) {
  const draw = async () => {
    const m = me(); if (!m) { put(el, h`<div class="row apart"><span class="dim">No wallet in this browser yet</span><button class="btn small" type="button" data-make>Make one</button></div>`); $('[data-make]', el).onclick = () => makeWallet().catch(() => {}); return; }
    const a = await api('address/' + m.address); put(el, h`<div class="row apart"><span>${links.address(m.address)}</span><span class="num"><b style="font-weight:500">${coin(a.spendable, 4)}</b> <span class="dim">tWRIT</span></span></div>${BigInt(a.spendable) < 30_000_000n ? h`<div class="row apart" style="margin-top:12px"><span class="dim" style="font-size:14px">${BigInt(a.maturing) ? `${coin(a.maturing, 2)} mined, not yet spendable` : 'A record costs 0.25'}</span><button class="btn small" type="button" data-take>Get coins</button></div>` : ''}`);
    const b = $('[data-take]', el); if (b) b.onclick = () => run(b, async () => { const g = await gift(); toast(h`<b>${coin(g.value)} tWRIT are yours</b><span class="s">You can use them right away.</span>`); await draw(); }, { label: 'Asking' });
  };
  const again = () => draw().catch((e) => console.warn(e.message)); again(); on('tip', again); document.addEventListener('wallet', again); return again;
}
export { links, $$ };
