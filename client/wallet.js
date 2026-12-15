// The wallet page: make one, see what it holds, send, and look after the words.
import { $, $$, h, put, api, keep, on, coin, ago, short, links, n, plural, copyable, dialog, toast } from '/common.js';
import { me, store, words, forget, lock, setKind, askPassword, makeWallet, ready, run, chain, follow, gift, pill, publicKey, signer, STOP } from '/me.js';
import { row } from '/records.js';
import { stage } from '/stage.js';
import { units, isAddress, NETWORKS } from '/lib/sdk.js';

const view = $('#view'), P = NETWORKS.testnet; let shown = '', before = null;
const quiet = (p) => p.catch((e) => { if (e !== STOP) toast(e.message, { bad: true }); });

// ---------- nobody home yet ----------
function welcome() {
  put(view, h`<div class="side" style="align-items:center;min-height:62vh"><div><h1 class="big1">Twelve words,<br>no account</h1><p style="color:var(--fog);font-size:19px;line-height:1.6;font-weight:300;max-width:520px;margin:22px 0 32px">Your wallet is made here, in this browser. It signs with SLH-DSA, a signature that rests on SHA-256 alone, so there is no curve in it for a quantum computer to break.</p><div class="row"><button class="btn main" type="button" id="make" style="padding:16px 28px;font-size:16px">Make a wallet</button></div></div><canvas id="mark" aria-hidden="true" style="width:100%;height:min(52vh,440px)"></canvas></div>
    <div class="grid3" style="margin-top:30px">${[['Yours alone', 'The words never leave this browser. The node only sees finished, signed transactions.'], ['Ready at once', 'The faucet hands you coins for your first records, and you can spend them before they are in a block.'], ['Two addresses', 'One signs with hashes, which is the default. The other signs with secp256k1, for software that knows only that.']].map(([t, x]) => h`<div class="panel"><div class="bd"><h3>${t}</h3><p class="dim" style="margin-top:8px;line-height:1.6">${x}</p></div></div>`)}</div>`);
  $('#make').onclick = () => quiet(makeWallet({ title: 'A new one, or one you have?' })); stage($('#mark'));
}

// ---------- the open wallet ----------
function frame(m) {
  put(view, h`<div class="pagehead"><div><h1>Wallet</h1></div><span class="light" id="light"></span></div>
    <div class="side"><div>
      <div class="panel"><div class="bd" style="padding:30px"><div class="row apart" style="align-items:flex-start"><div><div class="cap">you have</div><div class="num" id="bal" style="font:500 clamp(44px,6vw,78px)/1.05 var(--display);letter-spacing:-.035em;margin-top:8px;color:var(--head)">…</div><div class="dim" id="parts" style="margin-top:8px"></div></div><div class="seg" role="group" aria-label="Kind of address"><button type="button" data-kind="hash" aria-pressed="${String(m.kind === 'hash')}">Hash-based</button><button type="button" data-kind="curve" aria-pressed="${String(m.kind === 'curve')}">Classic</button></div></div>
        <div style="margin-top:26px" class="ca"><code style="white-space:normal;overflow-wrap:anywhere">${m.address}</code>${copyable(m.address, 'Address copied')}</div><p class="help" id="kind"></p></div></div>
      <div class="panel gap" id="sendbox"><div class="hd"><span>send</span><b id="fee"></b></div><div class="bd"><form novalidate><label for="to">To</label><input id="to" class="mono" placeholder="writ1…" spellcheck="false" autocapitalize="none" autocomplete="off"><label for="amt">Amount, in tWRIT <button type="button" class="count link" id="all" style="background:none;border-width:0 0 1px;cursor:pointer;letter-spacing:.04em">everything</button></label><input id="amt" inputmode="decimal" autocomplete="off" placeholder="0.00"><p class="err"></p><button class="btn main" type="submit" style="margin-top:18px">Send</button></form></div></div>
      <div class="panel gap"><div class="hd"><span>history</span><a href="/address/${m.address}">in the explorer</a></div><div class="list" id="past"></div><div id="pastmore"></div></div>
    </div><aside>
      <div class="panel" id="faucet"></div>
      <div class="panel"><div class="hd"><span>your records</span><a href="/board">write one</a></div><div id="mine"></div></div>
      <div class="panel"><div class="hd"><span>looking after it</span></div><div class="list" id="care"></div></div></aside></div>`);
  pill($('#light')); for (const b of $$('[data-kind]')) b.onclick = () => { setKind(b.dataset.kind); }; send(m);
}

function send(m) {
  const f = $('#sendbox form'), to = $('#to'), amt = $('#amt'); let all = false; api('rules').then((r) => { $('#fee').textContent = `fee ${coin(r.fees.transaction)}`; }); $('#all').onclick = () => { all = true; amt.value = 'everything'; }; amt.oninput = () => { all = false; };
  f.onsubmit = (e) => { e.preventDefault(); run($('[type=submit]', f), async () => {
    const a = to.value.trim().toLowerCase(); if (!isAddress(P, a)) throw new Error('that is not a WRIT address, they start with writ1'); if (a === m.address) throw new Error('that is your own address'); const v = all ? null : units(amt.value || 'x'), key = await ready('Back to sending'), w = await chain(false), s = await w.send(key, a, v, { all }); to.value = amt.value = ''; all = false; follow(s.id, `Your payment of ${coin(v ?? s.tx.outputs[0].value)} tWRIT`); draw();
  }, { err: $('.err', f), label: 'Signing' }); };
}

async function draw() {
  const m = me(); if (!m) { if (shown !== 'none') { shown = 'none'; welcome(); } return; } const key = m.address + m.kind; if (shown !== key) { shown = key; before = null; frame(m); }
  const [a, l, r, f] = await Promise.all([api('address/' + m.address), api(`address/${m.address}/history?count=12${before ? '&before=' + before : ''}`), api(`records?by=${m.address}&count=5`), api('faucet')]); if (shown !== key) return;
  $('#bal').textContent = coin(a.spendable, 4); $('#parts').textContent = [BigInt(a.maturing) ? `${coin(a.maturing, 2)} mined and still maturing` : '', BigInt(a.waiting) ? `${coin(a.waiting, 4)} of it waiting for a block` : ''].filter(Boolean).join(', ') || 'tWRIT, testnet coins';
  put($('#kind'), m.kind === 'hash' ? 'Signs with SLH-DSA-SHA2-128s. A signature is 7,856 bytes and takes your browser about half a second.' : a.key.moved ? h`This address has <a class="link" href="/record/${a.key.record}">moved</a> to your hash-based key and signs with it from now on.` : 'Signs with secp256k1, the curve most chains use. You can move it to a hash-based key below and keep the address.');
  const items = [...(before ? [] : l.waiting), ...l.items]; put($('#past'), items.length ? items.map((t) => entry(t, m.address)) : h`<div class="empty">Nothing yet. Take coins from the faucet or mine a block, and it starts.</div>`); put($('#pastmore'), l.next ? h`<div class="morebar"><button class="btn small" type="button" id="more">Show older ones</button></div>` : ''); const b = $('#more'); if (b) b.onclick = () => { before = l.next; draw(); };
  const recs = [...r.waiting, ...r.items]; put($('#mine'), recs.length ? h`<div class="recs">${recs.map((x) => row(x, { place: null }))}</div>` : h`<div class="empty">You have not written anything yet.</div>`); faucet(f); care(m, a);
}
function entry(t, mine) {
  const inward = !t.from.includes(mine), name = t.kind === 'reward' ? 'You mined a block' : t.kind === 'payment' ? (inward ? h`From ${short(t.from[0], 9, 4)}` : h`To ${short(t.to[0], 9, 4)}`) : t.kind === 'attestation' ? (inward ? 'Attestation' : h`You attested in ${t.topic}`) : h`You wrote in ${t.topic}`, sum = t.kind === 'payment' ? t.value : t.kind === 'reward' ? t.value : t.fee;
  return h`<a href="/tx/${t.id}"><span><span class="t">${name}</span><span class="s" style="margin-top:4px">${t.text ? h`<span class="cut" style="max-width:320px">${t.text}</span>` : ''}${ago(t.time)}</span></span><span class="r ${inward || t.kind === 'reward' ? 'ok' : ''}">${inward || t.kind === 'reward' ? '+' : '−'}${coin(sum, 4)}</span></a>`;
}
function faucet(f) {
  const el = $('#faucet'); if (el.dataset.k === String(f.open)) return; el.dataset.k = String(f.open);
  put(el, h`<div class="hd"><span>faucet</span><b>${f.open ? 'open' : 'closed'}</b></div><div class="bd">${f.open ? h`<p class="dim" style="line-height:1.6">${coin(f.gift)} tWRIT once a day, out of what this node has mined.</p><button class="btn" type="button" id="take" style="margin-top:16px;width:100%">Take ${coin(f.gift)} tWRIT</button>` : h`<p class="dim" style="line-height:1.6">${(f.reason ?? '').charAt(0).toUpperCase() + (f.reason ?? '').slice(1)}.</p><a class="btn" href="/mine" style="margin-top:16px;width:100%">Mine some instead</a>`}</div>`);
  const b = $('#take'); if (b) b.onclick = () => run(b, async () => { const g = await gift(); toast(h`<b>${coin(g.value)} tWRIT are yours</b><span class="s">You can use them right away.</span>`); draw(); }, { label: 'Asking' });
}

// ---------- words, password, moving to the new key ----------
let cared = '';
function care(m, a) {
  const can = m.kind === 'curve' && !a.key.moved && BigInt(a.spendable) > 30_000_000n, key = [m.protected, m.locked, can].join(); if (cared === key && $('#care').children.length) return; cared = key;
  const it = (id, t, s) => h`<button type="button" id="${id}" class="rowbtn"><span><span class="t">${t}</span><span class="s">${s}</span></span><span class="r dim">→</span></button>`;
  put($('#care'), h`${can ? it('move', 'Move to a hash-based key', 'one record, the address stays') : ''}${it('see', 'Show the twelve words', 'the only way back to this wallet')}${it('pass', m.protected ? 'Change the password' : 'Set a password', m.protected ? 'the words are encrypted here' : 'the words lie open in this browser')}${m.protected && !m.locked ? it('lock', 'Lock now', 'asks for the password next time') : ''}${it('gone', 'Remove it from this browser', 'the words bring it back')}`);
  const click = (id, f) => { const b = $('#' + id); if (b) b.onclick = () => quiet(f()); };
  click('see', async () => { if (me().locked) await askPassword(); const w = words(); dialog(h`<h2>Your twelve words</h2><p>Whoever has them has the coins. Write them on paper, and keep them away from screens other people can see.</p><div class="words">${w.split(' ').map((x) => h`<span>${x}</span>`)}</div><div class="row"><span class="dim">Copy all twelve</span>${copyable(w, 'Copied. Keep them somewhere safe.')}</div>`); });
  click('pass', async () => { if (me().locked) await askPassword(); password(m); }); click('lock', async () => { lock(); toast('Locked', { stay: 2_000 }); draw(); }); click('move', async () => move(a)); click('gone', async () => leave(a));
}
function password(m) {
  const d = dialog(h`<h2>${m.protected ? 'Change the password' : 'Set a password'}</h2><p>The words get encrypted in this browser. If you forget the password, the twelve words still open the wallet.</p><form class="gap"><input type="text" autocomplete="username" value="WRIT wallet" hidden><label for="p1">New password</label><input id="p1" type="password" autocomplete="new-password"><label for="p2">Once more</label><input id="p2" type="password" autocomplete="new-password"><p class="err"></p><div class="row end gap">${m.protected ? h`<button class="btn" type="button" id="off">Remove it</button>` : ''}<button class="btn main" type="submit">Save</button></div></form>`), f = $('form', d), save = (pw) => store(words(), { kind: me().kind, password: pw }).then(() => { d.close(); cared = ''; draw(); toast(pw ? 'The words are encrypted now' : 'The password is gone', { stay: 2_500 }); });
  f.onsubmit = (e) => { e.preventDefault(); run($('[type=submit]', f), async () => { const p = $('#p1', d).value; if (p.length < 8) throw new Error('use eight characters or more'); if (p !== $('#p2', d).value) throw new Error('the two are not the same'); await save(p); }, { err: $('.err', f), label: 'Encrypting' }); }; const o = $('#off', d); if (o) o.onclick = () => run(o, () => save(''), { err: $('.err', f) });
}
function move(a) {
  const d = dialog(h`<h2>Move to a hash-based key</h2><p>This writes one record that ties <b style="color:var(--ice);font-weight:500">${short(a.address, 12, 6)}</b> to your SLH-DSA key. From the next block on, only that key can spend from the address. The elliptic-curve key stops working for it, so it no longer matters who might break it one day.</p><p style="margin-top:12px">The address stays the same, and so do your words. It costs 0.25 tWRIT and cannot be undone.</p><p class="err"></p><div class="row end gap"><button class="btn main" type="button">Move it</button></div>`), b = $('.btn.main', d);
  b.onclick = () => run(b, async () => { if (me().locked) await askPassword(); const key = await signer('curve'), pub = await publicKey(), w = await chain(false), s = await w.moveKey(key, pub); d.close(); follow(s.id, 'The key record', `/record/${s.id}`).then(() => { cared = ''; draw(); }); }, { err: $('.err', d), label: 'Signing' });
}
function leave(a) {
  const some = BigInt(a.balance) > 0n, d = dialog(h`<h2>Remove this wallet?</h2><p>${some ? h`It holds ${coin(a.balance, 4)} tWRIT. ` : ''}This browser forgets the words. Only your own copy of the twelve words can bring the wallet back.</p><label class="row" style="text-transform:none;letter-spacing:0;font:400 15px var(--display);color:var(--ice);margin-top:20px"><input type="checkbox" id="sure"> I have the twelve words</label><div class="row end gap"><button class="btn bad" type="button" disabled>Remove it</button></div>`), b = $('.btn.bad', d); $('#sure', d).onchange = (e) => { b.disabled = !e.target.checked; }; b.onclick = () => { d.close(); shown = cared = ''; forget(); };
}

const again = keep(draw, 'tip', 'tx'); document.addEventListener('wallet', () => { cared = ''; again(); }); document.addEventListener('wrote', again);
