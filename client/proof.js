// "Check it here": the same checks a node makes, done again in this browser and shown one step at a time.
import { h, put, make, api, n, plural, coin, links, when, short, hashes } from '/common.js';
import { chain } from '/me.js';
import { decodeBlock, rootsOf } from '/lib/block.js';
import { decodeTx, signingDigest } from '/lib/tx.js';
import { rootFromPath } from '/lib/merkle.js';
import { meetsTarget, workOf } from '/lib/header.js';
import { keyHash, toAddress, SCHEME_NAME } from '/lib/address.js';
import { verify, keyCommitment } from '/lib/keys.js';
import { rewardAt } from '/lib/params.js';

const breathe = () => new Promise((ok) => setTimeout(ok, 0));
// A list that grows as the checks go. say(true, text, detail) is a tick; a wrong one throws and ends the list with a "!".
function list(el) {
  const ol = make(h`<ol class="steps"></ol>`); put(el, ''); el.append(ol);
  return async (ok, text, detail) => { ol.append(make(h`<li class="${ok ? 'y' : 'n'}">${text}${detail ? h`<small>${detail}</small>` : ''}</li>`)); await breathe(); if (!ok) throw new Error('stop'); };
}
const guard = async (el, f) => { const say = list(el); try { await f(say); return true; } catch (e) { if (e.message !== 'stop') await say(false, `This could not be checked: ${e.message}`).catch(() => {}); return false; } };

// Every spender's signature against the body it signs. A key either hashes to the address or is the one the address moved to.
async function signatures(P, tx) {
  const digest = signingDigest(tx.id), out = [];
  for (let i = 0; i < tx.from.length; i++) { const s = tx.sigs[i], a = tx.from[i], own = keyHash(s.scheme, s.pub) === a; let moved = null; if (!own) { const k = await api('key/' + toAddress(P, a)); moved = k.moved && keyCommitment(s.pub) === k.commitment ? k.record : null; } out.push({ ok: (own || !!moved) && verify(s.scheme, s.pub, s.sig, digest), address: toAddress(P, a), kind: SCHEME_NAME[s.scheme], bytes: s.sig.length, moved }); }
  return out;
}

// One transaction, record or attestation, from its bytes up to the newest header this browser has judged.
export function proveTx(el, id) {
  return guard(el, async (say) => {
    const w = await chain(), at = w.light.common, p = await api(`proof/${id}?at=${at}`), v = w.light.verify(p), tip = w.light.tip;
    const raw = new Uint8Array(await (await fetch(`/v1/tx/${id}/raw`)).arrayBuffer()), tx = decodeTx(w.P, raw); await say(v.id === id && tx.id === id, 'Its bytes hash to its id, so this is the very thing that was written.', h`<b>${id}</b>`);
    if (tx.sigs) for (const s of await signatures(w.P, tx)) await say(s.ok, h`${links.address(s.address)} signed it${s.moved ? h`, with the key it <a class="link" href="/record/${s.moved}">moved to</a>` : ''}.`, `${s.kind}, ${n(s.bytes)} bytes of signature`); else await say(true, 'It is the reward of its block. Nobody has to sign that, the rules fix the amount.');
    await say(true, h`It is number ${n(p.index + 1)} of ${n(p.count)} in ${links.block(v.height, `block ${n(v.height)}`)}, stamped ${when(v.time)}.`, p.path.length ? h`${plural(p.path.length, 'hash leads', 'hashes lead')} from it to the block's root, ending in <b>${short(v.block, 14, 8)}</b>` : 'the block holds nothing else');
    await say(true, p.height === at ? 'That block is the newest one.' : h`That block is part of the chain: ${plural(p.link.length, 'hash ties', 'hashes tie')} it to the history root in the header of block ${n(at)}.`, `${n(tip.height - v.height + 1)} block${tip.height === v.height ? '' : 's'} deep by now`);
    await say(true, h`And the header of block ${n(at)} was judged by this browser: its work, its difficulty, and every header ${w.light.jumped ? `back to block ${n(w.light.from)}` : 'before it, back to block 0'}.`);
  });
}

// A whole block: the header's work, all its transactions, every signature, the reward, its place in the chain.
export function proveBlock(el, ref) {
  return guard(el, async (say) => {
    const w = await chain(), P = w.P, raw = new Uint8Array(await (await fetch(`/v1/block/${ref}/raw`)).arrayBuffer()), b = decodeBlock(P, raw), genesis = !b.txs[0].height;
    await say(genesis || meetsTarget(b.id, b.header.bits), genesis ? 'This is block 0. Every copy of the software carries it.' : h`Its header hashes to a number below the target, which takes ${hashes(workOf(b.header.bits))} tries on average.`, h`<b>${b.id}</b>`);
    const roots = rootsOf(b.txs); await say(roots.root === b.header.root, `${plural(b.txs.length, 'transaction')} of ${n(raw.length)} bytes hash up to the root in the header.`, b.header.root);
    const spends = b.txs.filter((t) => t.sigs); let good = 0, bad = 0; for (const t of spends) { for (const s of await signatures(P, t)) s.ok ? good++ : bad++; await breathe(); } await say(!bad, spends.length ? `${plural(good, 'signature')} checked, all of them good.` : 'There is no payment or record in it, so there is no signature to check.');
    if (!genesis) { const fees = spends.reduce((x, t) => x + t.fee, 0n), due = rewardAt(P, b.txs[0].height) + fees; await say(b.txs[0].outputs[0].value === due, h`The miner took ${coin(due)}: ${coin(rewardAt(P, b.txs[0].height))} for the block and ${coin(fees)} in fees, exactly what the rules allow.`); }
    const height = b.txs[0].height, held = w.light.at(height), at = w.light.common; let on = held?.id === b.id; if (!held && height < at) { const { path } = await api(`path/${height}/${at}`); on = rootFromPath(b.id, height, at, path) === w.light.at(at).history; }
    await say(on, h`It is block ${n(height)} of the chain this browser follows, with ${plural(w.light.tip.height - height, 'block')} on top.`);
  });
}
