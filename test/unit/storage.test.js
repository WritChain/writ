import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Chain } from '../../node/chain.js';
import { world, curve, P, COIN } from '../helpers.js';

const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'writ-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
function filled(dir) { const w = world({ dir }), a = curve('a'); w.mine(5); w.fund([a]); for (let i = 0; i < 8; i++) { const r = w.propose(a, 'disk/' + (i % 3), 'entry ' + i); if (i % 2) w.attest(a, r.id, COIN / 10n); w.mine(); } return w; }

test('a restart comes back to the same tip and the same state', (t) => {
  const dir = temp(t), w = filled(dir), tip = w.chain.tip.id, state = w.chain.state.fingerprint(), lists = [w.chain.records, [...w.chain.topics], w.chain.attests]; w.chain.close();
  const again = new Chain(P, { dir, now: () => w.time }).open(); assert.equal(again.tip.id, tip); assert.equal(again.state.fingerprint(), state); assert.deepEqual([again.records, [...again.topics], again.attests], lists); assert.equal(again.log.cut, 0); again.close();
});
test('an entry cut short by a crash is dropped and the rest is kept', (t) => {
  const dir = temp(t), w = filled(dir), h = w.chain.height; w.chain.close(); const f = path.join(dir, `${P.id}.blocks`), size = fs.statSync(f).size; fs.truncateSync(f, size - 60);
  const again = new Chain(P, { dir, now: () => w.time }).open(); assert.ok(again.log.cut > 0); assert.equal(again.height, h - 1); const raw = w.raw; assert.ok(raw); again.close(); const third = new Chain(P, { dir, now: () => w.time }).open(); assert.equal(third.log.cut, 0); assert.equal(third.height, h - 1); third.close();
});
test('a flipped byte in the file is noticed', (t) => {
  const dir = temp(t), w = filled(dir), h = w.chain.height; w.chain.close(); const f = path.join(dir, `${P.id}.blocks`), b = fs.readFileSync(f); b[Math.floor(b.length / 2)] ^= 4; fs.writeFileSync(f, b);
  const again = new Chain(P, { dir, now: () => w.time }).open(); assert.ok(again.log.cut > 0); assert.ok(again.height < h && again.height > 0); assert.ok(fs.existsSync(f + '.damaged'), 'the damaged file is kept aside'); again.close();
});
test('side branches survive a restart and can still win', (t) => {
  const dir = temp(t), a = world({ dir }), b = world(); a.mine(4); for (const n of a.chain.main.slice(1)) b.chain.addBlock(a.chain.rawBlock(n)); b.tick(a.time - b.time); a.mine(2); b.mine(3, curve('o').h20); const raws = b.chain.main.slice(5).map((n) => b.chain.rawBlock(n)); a.chain.addBlock(raws[0]); a.chain.addBlock(raws[1]); const tip = a.chain.tip.id; a.chain.close();
  const again = new Chain(P, { dir, now: () => b.time + 5 }).open(); assert.equal(again.tip.id, tip); again.addBlock(raws[2]); assert.equal(again.tip.id, b.chain.tip.id); assert.equal(again.state.fingerprint(), b.chain.state.fingerprint()); again.close();
});
