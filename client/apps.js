// The overview of the small apps, with what happens in them right now, and two samples that run as they stand.
import { $, h, raw, put, api, keep, n, plural, copyable, paint } from '/common.js';
import { pill } from '/me.js';
import { weekOf } from '/lib/apps/calls.js';

pill($('#light'));
// Line art in the manner of the landing page, one figure for each app.
const svg = (inner) => raw(`<svg class="art" viewBox="0 0 200 200" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true">${inner}</svg>`), each = (k, f) => Array.from({ length: k }, (_, i) => f(i)).join('');
const ART = {
  book: svg(each(18, (i) => `<ellipse cx="100" cy="100" rx="${92 - i * 0.5}" ry="30" transform="rotate(${i * 10} 100 100)" opacity="${(0.35 + (i % 3) * 0.2).toFixed(2)}"/>`)),
  clock: svg(`<circle cx="100" cy="100" r="92"/><circle cx="100" cy="100" r="64" opacity=".5"/>${each(84, (i) => `<path d="M100 ${i % 12 ? 16 : 12}v${i % 12 ? 8 : 18}" transform="rotate(${((i * 360) / 84).toFixed(3)} 100 100)"/>`)}<path d="M100 100V44M100 100l38 24" stroke-width="2.4" stroke-linecap="round"/>`),
  files: svg(each(13, (i) => `<rect x="${36 + i * 4}" y="${20 + i * 6}" width="92" height="112" rx="12" opacity="${(0.16 + i * 0.065).toFixed(2)}"/>`) + '<path d="M112 152l14 14 26-30" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>'),
  pages: svg(each(12, (i) => `<rect x="${14 + i * 7}" y="${14 + i * 7}" width="${172 - i * 14}" height="${172 - i * 14}" rx="${44 - i * 3.4}" transform="rotate(${i * 4} 100 100)" opacity="${(0.3 + (i % 4) * 0.17).toFixed(2)}"/>`)),
};
const APPS = [
  ['/guestbook', 'Guestbook', 'Sign it, answer others, applaud with coins. The oldest app there is, without anybody who could close it.', ART.book, 'guestbook'], ['/calls', 'Price calls', 'Say where BTC and ETH stand at the weekly close. The closest call wins, and the bad ones stay up.', ART.clock, 'calls'],
  ['/anchor', 'File proofs', 'Put the hash of a file or a folder on the record. Prove later that it was there and has not changed.', ART.files, 'files'], ['/pages', 'Pages', 'Take a name and publish behind it. Every reader checks the page against the record of its owner.', ART.pages, 'pages'],
];
put($('#cards'), APPS.map(([to, title, text, art, id]) => h`<a class="card2" href="${to}">${art}<span class="cap" id="n-${id}">&nbsp;</span><h3>${title}</h3><p>${text}</p><span class="go">Open it →</span></a>`));
keep(async () => {
  const wk = weekOf(Date.now()).topic, [g, c, f, p] = await Promise.all([api('topic?name=guestbook'), api('topic?name=' + wk), api('topics?start=files/&count=1'), api('topics?start=page/&count=1')]), say = (id, t) => { $('#n-' + id).textContent = t; };
  say('guestbook', g.records ? plural(g.records, 'entry', 'entries') : 'the first page is empty'); say('calls', c.records ? `${plural(c.records, 'call')} this week` : 'no call yet this week'); say('files', f.total ? `${n(f.total)} on the record` : 'nothing anchored yet'); say('pages', p.total ? `${plural(p.total, 'name')} taken` : 'every name is free');
});

// ---------- the samples ----------
const here = location.origin, S1 = `<ul id="book"></ul>
<script type="module">
  import { connect } from '${here}/lib/sdk.js';

  const writ = await connect({ node: '${here}' });
  for (const entry of await writ.read('guestbook')) {
    const li = document.createElement('li');
    li.textContent = \`\${entry.text} (block \${entry.height})\`;
    document.querySelector('#book').append(li);
  }
</script>`, S2 = `import { connect, newWords } from './lib/sdk.js';

const writ = await connect({ node: '${here}' });
const me = writ.wallet(newWords());          // keep the words
await writ.ask('faucet', { address: me.address });

const sent = await writ.write(me, 'reviews/espresso', 'Short, dark, no sugar.');
const record = await writ.settled(sent.id);  // proven, not just reported

await writ.attest(me, record.id, { weight: '0.25', score: 1 });
console.log(\`in block \${record.height}\`);`;
put($('#s1'), paint(S1)); put($('#s2'), paint(S2)); put($('#c1'), copyable(S1, 'Copied')); put($('#c2'), copyable(S2, 'Copied'));
if (location.hash) $(location.hash)?.scrollIntoView();
