// Makes the first block of a network: looks for the nonce that gives it the proof of work every other block has. Prints the values for
// lib/params.js. Usage: node tools/genesis.mjs testnet
import { NETWORKS } from '../lib/params.js';
import { genesis } from '../lib/block.js';
import { bestKernel, search } from '../lib/pow.js';
import { headerId, meetsTarget, NONCE_AT } from '../lib/header.js';
import { hex } from '../lib/bytes.js';

const P = NETWORKS[process.argv[2] ?? 'testnet'], g = genesis(P), kernel = bestKernel(); let nonce = null;
for (let high = 0; !nonce; high++) nonce = search(kernel, g.head, P.startBits, high, 0, 0xffffff00);
const head = Uint8Array.from(g.head); head.set(nonce, NONCE_AT); if (!meetsTarget(headerId(head), P.startBits)) throw new Error('this cannot happen');
console.log(`${P.id}\n  time   ${P.genesis.time} (${new Date(P.genesis.time * 1000).toISOString()})\n  extra  ${P.genesis.extra}\n  nonce  ${hex(nonce)}\n  id     ${headerId(head)}`);
