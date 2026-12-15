// The web side of a node: pages, headers, links, and what the site says about itself.
import test from 'node:test'; import assert from 'node:assert/strict'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { node, person } from './kit.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'), PAGES = ['/', '/board', '/explorer', '/wallet', '/mine', '/apps', '/guestbook', '/calls', '/anchor', '/pages', '/docs', '/whitepaper'];
// fetch tidies up a path before it sends it, so the odd ones go out by hand
const plain = (port, raw, headers = {}) => new Promise((ok, no) => { const r = http.request({ host: '127.0.0.1', port, path: raw, headers }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b })); }); r.on('error', no); r.end(); });

test('every page comes with its headers, and every file and section it points to exists', async (t) => {
  const a = await node(t, 8391), seen = new Map(), ids = new Map(), get = async (u) => { if (!seen.has(u)) { const r = await fetch(a.base + u); seen.set(u, { status: r.status, type: r.headers.get('content-type'), text: /text|json|svg/.test(r.headers.get('content-type')) ? await r.text() : (await r.arrayBuffer(), '') }); } return seen.get(u); };
  for (const p of PAGES) {
    const r = await fetch(a.base + p), text = await r.text(); assert.equal(r.status, 200, p); assert.match(r.headers.get('content-security-policy'), /default-src 'none'; script-src 'self' 'wasm-unsafe-eval'/, p); assert.equal(r.headers.get('x-frame-options'), 'DENY'); assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(!/\{\{/.test(text), p + ' still has a placeholder in it'); assert.ok(!/<script(?![^>]*\bsrc=)/.test(text), p + ' has a script in the page, which the policy blocks'); assert.match(text, /<title>[^<]{6,}<\/title>/, p); assert.match(text, /<meta name="description" content="[^"]{40,}/, p); ids.set(p, new Set([...text.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])));
    for (const [, u] of text.matchAll(/(?:href|src)="(\/[^"#?]*)/g)) { const x = await get(u); assert.equal(x.status, 200, `${p} points to ${u}`); } seen.set(p, { status: 200, text });
  }
  // sections: what a page or a script links to with a hash has to be on that page
  const code = fs.readdirSync(path.join(ROOT, 'client')).filter((f) => /\.(js|html)$/.test(f)).map((f) => [f, fs.readFileSync(path.join(ROOT, 'client', f), 'utf8')]); let linked = 0;
  for (const [f, text] of code) for (const [, page, hash] of text.matchAll(/(?:href="|location\.href = ')(\/[a-z]*)#([a-z0-9]+)/g)) { assert.ok(ids.get(page)?.has(hash), `${f} links to ${page}#${hash}`); linked++; } assert.ok(linked > 8);
  // and the modules a page loads, all the way down
  const todo = [...seen.keys()].filter((u) => u.endsWith('.js')), done = new Set(); while (todo.length) { const u = todo.pop(); if (done.has(u)) continue; done.add(u); const x = await get(u); assert.equal(x.status, 200, u); assert.match(x.type, /javascript/, u); for (const [, m] of x.text.matchAll(/(?:from|import)\s*\(?\s*['"]((?:\.{0,2}\/)[^'"$]+\.js)['"]/g)) todo.push(new URL(m, 'http://x' + u).pathname); } assert.ok(done.size > 25, `${done.size} modules`);
});

test('addresses that name a thing open the page for it', async (t) => {
  const a = await node(t, 8391), title = async (u) => /<title>([^<]+)/.exec((await plain(8391, u)).body)?.[1], board = await title('/board'), ex = await title('/explorer'), pages = await title('/pages');
  assert.equal(await title('/topic/news/today'), board); for (const u of ['/block/0', '/tx/ab', '/record/ab', '/address/writ1abc']) assert.equal(await title(u), ex, u); assert.equal(await title('/p/ada'), pages); assert.equal(await title('/board.html'), board); assert.equal((await plain(8391, '/block/')).status, 404);
  const lost = await plain(8391, '/nothing/here'); assert.equal(lost.status, 404); assert.match(lost.body, /Nothing on record here/); assert.equal(lost.headers['cache-control'], 'no-store'); assert.ok(a.base);
});

test('no path leads out of the folders the site serves', async (t) => {
  const a = await node(t, 8391); fs.writeFileSync(path.join(a.dir, 'mine.txt'), 'x');
  for (const u of ['/../package.json', '/..%2fpackage.json', '/%2e%2e/package.json', '/lib/../node/index.js', '/lib/..%2fnode%2findex.js', '/lib/%2e%2e/site.json', '/..%5cpackage.json', '/lib/..%5c..%5cpackage.json', '/fonts/..%2f..%2fsite.json', '/%00', '/a%00.html', '/.env', '/%2egit/config', '//etc/passwd', '/C:/Windows/win.ini', '/data/node-key.json', '/node/index.js', '/%E0%A4%A']) { const r = await plain(8391, u); assert.ok([400, 404].includes(r.status), `${u} gave ${r.status}`); assert.ok(!/"version"|createServer|\[fonts\]|"ticker"/.test(r.body), u); }
  assert.equal((await fetch(a.base + '/', { method: 'POST' })).status, 405); assert.equal((await fetch(a.base + '/board', { method: 'HEAD' })).status, 200);
});

test('any other page may import the library and ask the API, and nothing else is open to it', async (t) => {
  const a = await node(t, 8391); for (const u of ['/lib/sdk.js', '/lib/vendor/noble.js', '/lib/apps/calls.js', '/v1/tip']) assert.equal((await fetch(a.base + u)).headers.get('access-control-allow-origin'), '*', u); for (const u of ['/', '/common.js', '/wallet']) assert.equal((await fetch(a.base + u)).headers.get('access-control-allow-origin'), null, u);
  const pre = await fetch(a.base + '/v1/submit', { method: 'OPTIONS' }); assert.equal(pre.status, 204); assert.match(pre.headers.get('access-control-allow-methods'), /POST/);
  const first = await fetch(a.base + '/style.css'), tag = first.headers.get('etag'), again = await fetch(a.base + '/style.css', { headers: { 'if-none-match': tag } }); assert.equal(again.status, 304); assert.match((await fetch(a.base + '/fonts/outfit.woff2')).headers.get('cache-control'), /max-age/);
});

test('the board of miners counts blocks, with a place for whoever asks', async (t) => {
  const a = await node(t, 8391), one = person('one'), two = person('two'), none = person('none'); await a.mine(one.address, 5); await a.mine(two.address, 2);
  const m = await a.get(`miners?count=1&address=${two.address}`); assert.equal(m.miners, 2); assert.deepEqual(m.items.map((x) => [x.address, x.blocks, x.place]), [[one.address, 5, 1]]); assert.deepEqual([m.you.blocks, m.you.place], [2, 2]); const last = (await a.get(`miners?address=${none.address}`)).you; assert.deepEqual([last.blocks, last.place], [0, null]); assert.equal((await a.get('miners')).you, null);
});

test('the site says what the host tells it, and stays silent about what is not set', async (t) => {
  const ca = '0x' + 'ab12'.repeat(10), a = await node(t, 8391, { env: { TOKEN_CA: ca, SITE_DOMAIN: 'https://example.test/', X_HANDLE: '@someone', GITHUB_REPO: 'https://github.com/some/repo' } }), html = await (await fetch(a.base + '/')).text();
  assert.ok(html.includes(`data-ca="${ca}"`)); assert.ok(html.includes('data-x="someone"')); assert.ok(html.includes('data-github="some/repo"')); assert.ok(html.includes('https://example.test/og.png')); await a.stop();
  const b = await node(t, 8392, { env: { TOKEN_CA: '<script>', SITE_DOMAIN: '', X_HANDLE: '', GITHUB_REPO: '' } }), bare = await (await fetch(b.base + '/')).text(); assert.ok(!bare.includes('<script>"')); assert.ok(bare.includes('data-ca=""')); assert.match(b.out.join(''), /TOKEN_CA is not an address/);
});
