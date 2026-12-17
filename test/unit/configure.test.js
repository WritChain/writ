import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { configure } from '../../tools/configure.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('one command puts the domain, the handle, the repository and the token everywhere, and takes them out again', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'writ-conf-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); for (const f of ['site.json', 'README.md', 'SECURITY.md']) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f)); const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8'), none = { domain: '', x: '', github: '', ca: '' }; await configure(dir, none); const bare = [read('site.json'), read('README.md'), read('SECURITY.md')];
  const ca = '0x' + 'aB12'.repeat(10), { site } = await configure(dir, { domain: 'https://Writ.Example.org/', x: '@some_one', github: 'https://github.com/some/repo.git', ca }); assert.deepEqual([site.domain, site.x, site.github, site.token.address, site.token.chainId], ['writ.example.org', 'some_one', 'some/repo', ca, 99901]);
  const r = read('README.md'); for (const s of ['https://writ.example.org/docs', '[@some_one](https://x.com/some_one)', ca, 'git clone https://github.com/some/repo\ncd repo\n']) assert.ok(r.includes(s), s); assert.match(read('SECURITY.md'), /github\.com\/some\/repo\/security\/advisories\/new/); assert.deepEqual((await configure(dir)).done, []);
  for (const [k, v] of [['domain', 'not a domain'], ['x', 'way_too_long_for_a_handle'], ['github', 'nameonly'], ['ca', '0x123']]) await assert.rejects(configure(dir, { [k]: v }), new RegExp('^Error: ' + k)); assert.equal(read('README.md'), r);
  await configure(dir, none); assert.deepEqual([read('site.json'), read('README.md'), read('SECURITY.md')], bare);
});
