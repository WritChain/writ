// Records on a page: how one looks in a list, the form that writes one, and the dialog that puts coins behind one.
import { $, $$, h, raw, put, dialog, toast, api, rules, coin, ago, short, links, plural, n, span, bytes } from '/common.js';
import { run, ready, chain, follow, me, purse, STOP } from '/me.js';
import { units, hashOf, topicOk, textOk, utf8, hex, NETWORKS } from '/lib/sdk.js';

const P = NETWORKS.testnet, COIN = 100_000_000n;
export const quote = (r, most = 400) => (r.hidden || r.text === null ? h`<i class="dim">This node does not show this record</i>` : h`<bdi>${r.text.length > most ? r.text.slice(0, most - 1) + '…' : r.text}</bdi>`);
export const share = (part, whole) => (BigInt(whole) > 0n && BigInt(part) > 0n ? Math.max(1.5, Number((BigInt(part) * 1000n) / BigInt(whole)) / 10) : 0);

// One line of a ranking or a list. `top` is the heaviest weight of the list, so the bars compare with each other.
export function row(r, { top = 0n, topic = true, place = r.place } = {}) {
  return h`<div class="rec" data-id="${r.id}"><div class="pl num">${place ?? ''}</div><div class="bodyc"><a class="t" href="/record/${r.id}">${quote(r, 280)}</a><div class="s">${topic ? links.topic(r.topic) : ''}<span>${short(r.by, 9, 4)}</span>${ago(r.time)}${r.attestations ? h`<span>${plural(r.attestations, 'attestation')}</span>` : ''}${r.waiting ? '' : r.open === false ? h`<span class="tag">closed</span>` : ''}${r.file ? h`<span class="tag ok">file kept</span>` : ''}</div>${top > 0n && BigInt(r.weight) > 0n ? h`<div class="bar"><i style="width:${share(r.weight, top)}%"></i></div>` : ''}</div><div class="side2"><b class="num">${coin(r.weight, 2)}</b><button class="btn small" type="button" data-back="${r.id}" ${r.waiting || r.open === false ? raw('disabled') : ''}>Back it</button></div></div>`;
}
export const head2 = (a, b) => h`<div class="hd"><span>${a}</span><span>${b}</span></div>`;

// ---------- putting coins behind a record ----------
document.addEventListener('click', (e) => { const b = e.target.closest('[data-back]'); if (b) { e.preventDefault(); attest(b.dataset.back).catch((x) => { if (x !== STOP) toast(x.message, { bad: true }); }); } });

export async function attest(id, { agree = true } = {}) {
  const r = await api('record/' + id), facts = await rules(), least = BigInt(facts.fees.attestation);
  const m = dialog(h`<h2>Put coins behind it</h2><blockquote>${quote(r, 240)}<small>${short(r.by, 9, 4)} in ${r.topic}</small></blockquote>
    <form><div class="lab">What do you say?</div><div class="seg say" role="group"><button type="button" data-score="1" aria-pressed="${String(!!agree)}">I agree</button><button type="button" data-score="-1" aria-pressed="${String(!agree)}">I disagree</button><button type="button" data-score="" aria-pressed="false">My own score</button></div><input id="score" type="number" step="1" min="-2147483648" max="2147483647" value="${agree ? 1 : -1}" hidden aria-label="Score, any whole number" style="margin-top:10px">
    <label for="conf">How sure are you? <span class="count" id="confv">100%</span></label><input id="conf" type="range" min="0" max="100" value="100">
    <label for="weight">Weight, in tWRIT</label><input id="weight" inputmode="decimal" autocomplete="off" value="0.25"><div class="row chips">${['0.05', '0.25', '1', '5'].map((v) => h`<button class="btn small" type="button" data-w="${v}">${v}</button>`)}<span class="dim" id="have" style="margin-left:auto;font-size:14px"></span></div>
    <p class="help">The weight is the fee, and it goes to the miner of the block. It lifts the record in this hour's ranking, whatever your score says.</p><p class="err"></p><div class="row end" style="margin-top:18px"><button class="btn main" type="submit">Attest with <span id="amount">0.25</span></button></div></form>`);
  const f = $('form', m), weight = $('#weight', m), score = $('#score', m); const amount = () => { $('#amount', m).textContent = weight.value || '…'; };
  for (const b of $$('[data-score]', m)) b.onclick = () => { for (const x of $$('[data-score]', m)) x.setAttribute('aria-pressed', String(x === b)); score.hidden = b.dataset.score !== ''; if (b.dataset.score) score.value = b.dataset.score; else { score.value = ''; score.focus(); } };
  for (const b of $$('[data-w]', m)) b.onclick = () => { weight.value = b.dataset.w; amount(); }; weight.oninput = amount; $('#conf', m).oninput = (e) => { $('#confv', m).textContent = e.target.value + '%'; };
  const who = me(); if (who) api('address/' + who.address).then((a) => { $('#have', m).textContent = `you have ${coin(a.spendable, 4)}`; }).catch(() => {});
  return new Promise((ok, no) => {
    m.addEventListener('close', () => no(STOP));
    f.onsubmit = (e) => {
      e.preventDefault(); run($('[type=submit]', f), async () => {
        const w = units(weight.value); if (w < least) throw new Error(`an attestation costs at least ${coin(least)}`); if (!/^-?\d{1,10}$/.test(score.value.trim())) throw new Error('a score is a whole number, below zero to disagree');
        const key = await ready('Back to the record'), c = await chain(false), sent = await c.attest(key, id, { weight: w, score: Number(score.value), confidence: Number($('#conf', m).value) }); ok(sent); m.close(); document.dispatchEvent(new CustomEvent('wrote', { detail: { id: sent.id, record: id } })); follow(sent.id, 'Your attestation', `/record/${id}`);
      }, { err: $('.err', f), label: 'Signing' });
    };
  });
}

// ---------- writing a record ----------
// What the 32-byte hash of a record stands for: its own text, a file, or a text that stays with the author until they show it.
const sealed = (text) => utf8(`${text}\n\nkey ${hex(crypto.getRandomValues(new Uint8Array(16)))}\n`);
const KEEPS = 'writ.sealed'; export const sealedNotes = () => { try { return JSON.parse(localStorage.getItem(KEEPS) || '{}'); } catch { return {}; } };
const keepSealed = (id, text) => localStorage.setItem(KEEPS, JSON.stringify({ ...sealedNotes(), [id]: text }));
export function save(name, data, type = 'text/plain') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000); }

const LASTS = [['24', 'one day'], ['168', 'one week'], ['720', 'thirty days'], ['8760', 'one year'], ['87600', 'ten years']];
export function writeForm(el, { topic = '', fixed = false, placeholder = 'Say it in one line, up to 512 bytes', onSent = () => {} } = {}) {
  put(el, h`<div class="hd"><span>write a record</span><b>0.25 tWRIT</b></div><div class="bd"><form novalidate>
    ${fixed ? h`<input id="wt" type="hidden" value="${topic}">` : h`<label for="wt">Topic</label><input id="wt" class="mono" value="${topic}" list="topics" placeholder="anything/you-like" maxlength="128" spellcheck="false" autocapitalize="none" autocomplete="off"><datalist id="topics"></datalist>`}
    <label for="wx">Text <span class="count"><span id="wn">0</span> / 512</span></label><textarea id="wx" rows="4" placeholder="${placeholder}"></textarea>
    <details class="more"><summary>More: a file, a sealed text, how long it stays open</summary>
      <div class="lab">The hash in the record stands for</div><div class="seg" role="group"><button type="button" data-h="text" aria-pressed="true">This text</button><button type="button" data-h="file" aria-pressed="false">A file</button><button type="button" data-h="seal" aria-pressed="false">A sealed text</button></div>
      <div id="hf" hidden><input type="file" id="wf" style="margin-top:14px;max-width:100%"><label class="row" style="text-transform:none;letter-spacing:0;font:400 14.5px var(--display);margin:12px 0 0"><input type="checkbox" id="wk" checked> Let the node keep it, so others can open it</label><p class="help" id="wfs">The file is hashed here. Up to 128 KB can be kept.</p></div>
      <div id="hs" hidden><textarea id="ws" rows="3" style="margin-top:14px" aria-label="The text to seal" placeholder="What you want to have said already, but not show yet"></textarea><p class="help">Only its hash is written. The text gets a random line, so nobody can guess it, and is saved as a file on your device. Show it whenever you like on the record's page.</p></div>
      <label for="we">Open for attestations</label><select id="we">${LASTS.map(([v, t]) => h`<option value="${v}" ${v === '8760' ? raw('selected') : ''}>${t}</option>`)}</select>
    </details>
    <p class="err"></p><button class="btn main" type="submit" style="width:100%;margin-top:18px">Write it</button></form><div id="wp" class="pursel"></div></div>`);
  const f = $('form', el), text = $('#wx', el), about = $('#wt', el), err = $('.err', f); let mode = 'text', file = null; purse($('#wp', el));
  const count = () => { const k = utf8(text.value.trim()).length, c = $('#wn', el); c.textContent = k; c.parentElement.classList.toggle('bad', k > 512); }; text.oninput = count;
  if (!fixed) api('topics?sort=records&count=60').then((t) => put($('#topics', el), t.items.map((x) => h`<option value="${x.name}">`))).catch(() => {});
  for (const b of $$('[data-h]', f)) b.onclick = () => { mode = b.dataset.h; for (const x of $$('[data-h]', f)) x.setAttribute('aria-pressed', String(x === b)); $('#hf', f).hidden = mode !== 'file'; $('#hs', f).hidden = mode !== 'seal'; };
  $('#wf', f).onchange = async (e) => { const g = e.target.files[0]; if (!g) { file = null; return; } if (g.size > 64 << 20) { file = null; $('#wfs', f).textContent = 'For files above 64 MB use the file proofs app or the command line.'; return; } const b = new Uint8Array(await g.arrayBuffer()); file = { name: g.name, bytes: b, hash: hashOf(b) }; put($('#wfs', f), h`<span class="mono" style="font-size:12.5px;overflow-wrap:anywhere">${file.hash}</span><br>${bytes(b.length)}${b.length > 131_072 ? ', too large for a node to keep, its hash is enough to prove it' : ''}`); if (!text.value.trim()) { text.value = `${g.name}, ${bytes(b.length)}`; count(); } };
  f.onsubmit = (e) => {
    e.preventDefault(); run($('[type=submit]', f), async () => {
      const t = about.value.trim().toLowerCase(), x = text.value.trim().replace(/\s*\n\s*/g, ' '); if (!topicOk(P, t)) throw new Error('a topic is 1 to 128 characters of a-z 0-9 . _ : / - and starts with a letter or a digit'); if (!textOk(P, x)) throw new Error(x ? 'the text is too long, it may have 512 bytes' : 'write something first');
      let hash, note = null, keep = null; if (mode === 'file') { if (!file) throw new Error('choose a file first'); hash = file.hash; if ($('#wk', f).checked && file.bytes.length <= 131_072) keep = file.bytes; } if (mode === 'seal') { const s = $('#ws', f).value.trim(); if (!s) throw new Error('write the text you want to seal'); note = sealed(s); hash = hashOf(note); }
      const key = await ready('Back to your record'), c = await chain(false), sent = await c.write(key, t, x, { hash, epochs: Number($('#we', f).value) });
      if (note) { const s = new TextDecoder().decode(note); keepSealed(sent.id, s); save(`sealed-${sent.id.slice(0, 8)}.txt`, note); } text.value = ''; $('#ws', f).value = ''; $('#wf', f).value = ''; file = null; count(); onSent(sent); document.dispatchEvent(new CustomEvent('wrote', { detail: { id: sent.id, topic: t } }));
      follow(sent.id, 'Your record', `/record/${sent.id}`).then((r) => { if (r && keep) c.keep(keep).then(() => document.dispatchEvent(new Event('kept'))).catch((x2) => toast(`The record stands, but the node did not take the file: ${x2.message}`, { bad: true })); });
    }, { err, label: 'Signing' });
  };
}

// The running hour: how many blocks it still has, and how long that is at the usual pace.
export const hour = (s, seconds = 30) => (s.final ? h`Hour ${n(s.epoch)} is closed` : h`Hour ${n(s.epoch)}, <b>${plural(s.left, 'block')}</b> left, about ${span(Math.max(1, s.left) * seconds)}`);
export { COIN };
