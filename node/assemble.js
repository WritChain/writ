// Puts together the next block for a miner: the coinbase, the best-paying transactions and a header that only needs a nonce.
import { makeCoinbase } from '../lib/tx.js';
import { rewardAt } from '../lib/params.js';
import { rootsOf, encodeBlock } from '../lib/block.js';
import { encodeHeader, HEADER_BYTES, NONCE_AT } from '../lib/header.js';

export function assemble(chain, pool, to, { extra = new Uint8Array(0) } = {}) {
  const P = chain.P, height = chain.height + 1, { txs: picked, fees } = pool ? pool.select(P.maxBlockBytes - HEADER_BYTES - 512, P.maxBlockTxs - 1) : { txs: [], fees: 0n };
  const reward = rewardAt(P, height), coinbase = makeCoinbase(P, { height, to, value: reward + fees, extra }), txs = [coinbase, ...picked], { root } = rootsOf(txs);
  const time = Math.max(chain.now(), chain.earliestTime()), bits = chain.nextBits();
  return { height, prev: chain.tip.id, bits, time, reward, fees, txs, head: encodeHeader({ version: P.version, prev: chain.tip.id, root, history: chain.historyAfter(chain.tip), time, bits, nonce: new Uint8Array(8) }) };
}
export function finish(template, nonce) { const head = Uint8Array.from(template.head); head.set(nonce, NONCE_AT); return encodeBlock(head, template.txs); }
