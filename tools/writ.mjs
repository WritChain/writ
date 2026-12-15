#!/usr/bin/env node
// WRIT on the command line. `node tools/writ.mjs help` lists what it does.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { connect, signer, newWords, wordsOk, walletKeys, coins, hashOf, isHash } from '../lib/sdk.js';
import { NETWORKS } from '../lib/params.js';
import { toAddress } from '../lib/address.js';
import { manifest, belongs, proofOf, describe, lineOf, sizeText, PREFIX } from '../lib/apps/files.js';
import * as pages from '../lib/apps/pages.js';
import { end } from '../node/end.js';

const HELP = `writ <command> [options]

  new [--save]                         twelve new words and their address
  address                              the addresses of your words
  balance [address]
  send <address> <amount|all>
  write <topic> <text> [--hash H] [--epochs N]
  attest <record> [--weight 0.05] [--score 1] [--confidence 100]
  read <topic> [--count 20]            records of a topic, each one proven
  check <id>                           one record, attestation or payment, proven
  tally <record>                       every attestation on a record, proven and added up
  anchor <file|folder> [--topic files/name] [--out receipt.json]
  verify <file|folder> <receipt.json|record>
  prove <folder> <path in it>          shows that one file belongs to an anchored folder
  publish <name> <file> [--title T]    a page under a name
  page <name> [--out file]             fetches a page and checks it
  move-key                             moves your secp256k1 address to your hash-based key
  mine [--to writ1…] [--threads N]

  --node URL       the node to ask, or WRIT_NODE (default http://localhost:8390)
  --words-file F   your words, or WRIT_WORDS, or ~/.writ/words
  --classic        use the secp256k1 address of your words
  --network N      testnet or regtest
  --wait           wait until it is in a block
`;

export async function run(argv, { env = process.env, print = console.log, home = os.homedir() } = {}) {
  const { values: f, positionals: [cmd, ...args] } = parseArgs({ args: argv, allowPositionals: true, options: { node: { type: 'string' }, 'words-file': { type: 'string' }, classic: { type: 'boolean' }, network: { type: 'string' }, save: { type: 'boolean' }, hash: { type: 'string' }, epochs: { type: 'string' }, weight: { type: 'string' }, score: { type: 'string' }, confidence: { type: 'string' }, count: { type: 'string' }, topic: { type: 'string' }, out: { type: 'string' }, title: { type: 'string' }, to: { type: 'string' }, threads: { type: 'string' }, duty: { type: 'string' }, blocks: { type: 'string' }, wait: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
  if (!cmd || cmd === 'help' || f.help) return print(HELP); const network = f.network ?? env.WRIT_NETWORK ?? 'testnet', P = NETWORKS[network], saved = path.join(home, '.writ', 'words'), usage = (t) => { throw new Error(`usage: writ ${t}`); }, when = (t) => new Date(t * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const words = () => { const w = f['words-file'] ? fs.readFileSync(f['words-file'], 'utf8') : env.WRIT_WORDS ?? (fs.existsSync(saved) ? fs.readFileSync(saved, 'utf8') : null); if (!w) throw new Error('no wallet yet: run `writ new --save`, or point --words-file at your words'); if (!wordsOk(w)) throw new Error('those are not twelve valid words'); return w; };
  const me = () => { const kind = f.classic ? 'curve' : 'hash'; return signer(P, walletKeys(words(), kind)[kind]); }, store = { get: (k) => { try { return fs.readFileSync(path.join(home, '.writ', k), 'utf8'); } catch { return null; } }, set: (k, v) => { try { fs.mkdirSync(path.join(home, '.writ'), { recursive: true }); fs.writeFileSync(path.join(home, '.writ', k), v); } catch { /* only slower next time */ } } };
  const open = (sync = true) => connect({ node: f.node ?? env.WRIT_NODE ?? 'http://localhost:8390', network, store, sync }), sent = async (w, r, what) => { print(`${what}\n  id   ${r.id}\n  fee  ${coins(r.fee)} ${P.coin}`); if (f.wait) { const s = await w.settled(r.id); print(`  in block ${s.height}, ${when(s.time)}`); } return r; };

  switch (cmd) {
    case 'new': { const w = newWords(), k = walletKeys(w); print(`${w}\n\n  hash-based address  ${toAddress(P, k.hash.h20)}\n  secp256k1 address   ${toAddress(P, k.curve.h20)}\n\nWrite the words down. Whoever has them has the coins, and nobody can bring them back.`); if (f.save) { if (fs.existsSync(saved)) throw new Error(`${saved} exists already, move it away first`); fs.mkdirSync(path.dirname(saved), { recursive: true }); fs.writeFileSync(saved, w + '\n', { mode: 0o600 }); print(`saved to ${saved}`); } return w; }
    case 'address': { const k = walletKeys(words()); print(`hash-based  ${toAddress(P, k.hash.h20)}\nsecp256k1   ${toAddress(P, k.curve.h20)}`); return; }
    case 'balance': { const w = await open(false), a = args[0] ?? me().address, r = await w.address(a); print(`${a}\n  ${coins(r.balance)} ${P.coin}${r.maturing !== '0' ? `, of it ${coins(r.maturing)} still maturing` : ''}${r.waiting !== '0' ? `, ${coins(r.waiting)} on the way` : ''}${r.key.moved ? '\n  moved to a hash-based key' : ''}`); return r; }
    case 'send': { if (args.length !== 2) usage('send <address> <amount|all>'); const w = await open(false); return sent(w, await w.send(me(), args[0], args[1], { all: args[1] === 'all' }), `sent to ${args[0]}`); }
    case 'write': { if (args.length < 2) usage('write <topic> <text>'); const w = await open(false); return sent(w, await w.write(me(), args[0], args.slice(1).join(' '), { hash: f.hash, ...(f.epochs ? { epochs: Number(f.epochs) } : {}) }), `written to ${args[0]}`); }
    case 'attest': { if (!isHash(args[0])) usage('attest <record id> [--weight 0.05]'); const w = await open(false); return sent(w, await w.attest(me(), args[0], { weight: f.weight ?? '0.05', score: Number(f.score ?? 1), confidence: Number(f.confidence ?? 100) }), `attested with a weight of ${f.weight ?? '0.05'}`); }
    case 'read': { if (!args[0]) usage('read <topic>'); const w = await open(), list = await w.read(args[0], { count: Number(f.count ?? 20) }); if (!list.length) print('nothing has been written there yet'); for (const r of list) print(`${r.hidden ? '(hidden by this node)' : r.text}\n  ${r.by}  block ${r.height}, ${when(r.time)}  weight ${coins(r.weight)}\n  ${r.id}`); print(`\n${list.length} record(s), each proven against block ${w.tip().height}`); return list; }
    case 'check': { if (!isHash(args[0])) usage('check <id>'); const w = await open(), r = await w.check(args[0]); print(JSON.stringify(r, (_, v) => (typeof v === 'bigint' ? coins(v) : v), 2)); print(`proven: in block ${r.height}, ${r.depth} block(s) deep`); return r; }
    case 'tally': { if (!isHash(args[0])) usage('tally <record id>'); const w = await open(), r = await w.tally(args[0]); print(`${r.record.text}\n  ${r.attestations.length} attestation(s), weight ${coins(r.weight)}, each one proven`); for (const a of r.attestations) print(`  ${coins(a.weight).padStart(12)}  score ${a.score}, confidence ${a.confidence}  ${a.by}`); return r; }
    case 'anchor': {
      if (!args[0]) usage('anchor <file|folder>'); const s = summarise(args[0]), name = path.basename(path.resolve(args[0])), topic = f.topic ?? PREFIX + (name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+|-+$/g, '').slice(0, 80) || 'anchor'), w = await open(false), r = await w.write(me(), topic, describe(name.slice(0, 200), s.manifest ? s.manifest.count : null, s.bytes), { hash: s.hash, expires: 0xffffffff });
      await sent(w, r, `anchored ${args[0]}\n  hash ${s.hash}`); const out = f.out ?? `${name}.writ.json`; fs.writeFileSync(out, JSON.stringify({ writ: 1, network: P.id, record: r.id, topic, hash: s.hash, kind: s.manifest ? 'folder' : 'file', ...(s.manifest ? { files: s.manifest.files.map(lineOf) } : { name, size: s.bytes }) }, null, 2) + '\n'); print(`receipt  ${out}`); return { ...r, hash: s.hash, receipt: out };
    }
    case 'verify': {
      if (args.length !== 2) usage('verify <file|folder> <receipt.json|record id>'); const id = isHash(args[1]) ? args[1] : JSON.parse(fs.readFileSync(args[1], 'utf8')).record, w = await open(), r = await w.check(id); if (r.type !== 'record') throw new Error('that id is not a record'); const s = summarise(args[0]);
      if (s.hash !== r.hash) { const receipt = isHash(args[1]) ? null : JSON.parse(fs.readFileSync(args[1], 'utf8')); if (receipt?.files && s.manifest) { const was = new Set(receipt.files), is = new Set(s.manifest.files.map(lineOf)); for (const l of was) if (!is.has(l)) print(`  changed or gone  ${l.split(' ').slice(2).join(' ')}`); for (const l of is) if (!was.has(l)) print(`  new or changed   ${l.split(' ').slice(2).join(' ')}`); } throw new Error(`this is not what was anchored: the record says ${r.hash} and this is ${s.hash}`); }
      print(`unchanged since block ${r.height}, ${when(r.time)}\n  written by ${r.by}\n  ${r.depth} block(s) deep, proven against headers this machine checked`); return r;
    }
    case 'prove': { if (args.length !== 2) usage('prove <folder> <path in it>'); const s = summarise(args[0]); if (!s.manifest) throw new Error('that is a single file'); const p = proofOf(s.manifest, args[1]); if (!belongs(p, s.hash)) throw new Error('this cannot happen'); print(JSON.stringify({ root: s.hash, ...p }, null, 2)); return p; }
    case 'publish': {
      const [name, file] = args; if (!name || !file) usage('publish <name> <file>'); if (!pages.nameOk(name)) throw new Error('a name is 1 to 40 characters of a-z 0-9 - and does not start or end with -'); const bytes = new Uint8Array(fs.readFileSync(file)); if (bytes.length > pages.MOST) throw new Error(`a page may have ${sizeText(pages.MOST)} at most`);
      const w = await open(), mine = me(), had = await pages.look(w, name); if (had && had.owner !== mine.address) throw new Error(`that name belongs to ${had.owner}`); const r = await w.write(mine, pages.topicOf(name), f.title ?? name, { hash: hashOf(bytes), expires: 0xffffffff }); await sent(w, r, `published ${name}`); if (!f.wait) print('  waiting for its block before the node takes the file'); await w.settled(r.id, { every: 1_000 }); await w.keep(bytes); print(`  the node keeps ${sizeText(bytes.length)}`); return r;
    }
    case 'page': { if (!args[0]) usage('page <name>'); const w = await open(), p = await pages.look(w, args[0]); if (!p) throw new Error('nobody has that name yet'); const b = await w.file(p.hash); print(`${p.title}\n  owner ${p.owner}\n  ${sizeText(b.length)}, matches the record of block ${p.record.height}`); if (f.out) fs.writeFileSync(f.out, b); return { ...p, bytes: b }; }
    case 'move-key': { const k = walletKeys(words()), w = await open(false), classic = signer(P, k.curve); await sent(w, await w.moveKey(classic, k.hash.pub), `${classic.address} now answers to your hash-based key`); return; }
    case 'mine': { const { mine } = await import('./miner.mjs'); return mine({ node: f.node ?? env.WRIT_NODE ?? 'http://localhost:8390', to: f.to ?? me().address, ...(f.threads ? { threads: Number(f.threads) } : {}), ...(f.duty ? { duty: Number(f.duty) } : {}), ...(f.blocks ? { blocks: Number(f.blocks) } : {}), log: print }); }
    default: throw new Error(`there is no command called ${cmd}, try writ help`);
  }
}

// The hash of a file, or the tree over a folder. Files are read in pieces, so their size does not matter.
function hashFile(file) { const h = createHash('sha256'), fd = fs.openSync(file, 'r'), b = Buffer.alloc(1 << 20); try { for (let n; (n = fs.readSync(fd, b, 0, b.length, null)) > 0; ) h.update(b.subarray(0, n)); } finally { fs.closeSync(fd); } return h.digest('hex'); }
export function summarise(target) {
  const st = fs.statSync(target); if (st.isFile()) return { hash: hashFile(target), bytes: st.size, manifest: null }; const files = [];
  (function walk(dir, rel) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, e.name), name = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(full, name); else if (e.isFile()) files.push({ path: name, size: fs.statSync(full).size, hash: hashFile(full) }); } })(target, ''); const m = manifest(files); return { hash: m.root, bytes: m.bytes, manifest: m };
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) run(process.argv.slice(2)).then(() => end(0), (e) => { console.error(e.message); return end(1); });
