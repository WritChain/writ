// Keys are made and used here, in a worker, so signing never freezes the page. It gets the words and answers with public keys or with
// one signature. Nothing in here talks to the network.
import { walletKeys, sign } from '/lib/keys.js';

let held = null;
const keys = (words) => { if (held?.words !== words) held = { words, ...walletKeys(words) }; return held; };

onmessage = ({ data: { n, words, kind, digest } }) => {
  try {
    const k = keys(words); if (!digest) return postMessage({ n, hash: { h20: k.hash.h20, pub: k.hash.pub }, curve: { h20: k.curve.h20, pub: k.curve.pub } });
    postMessage({ n, scheme: k[kind].scheme, pub: k[kind].pub, sig: sign(k[kind], digest) });
  } catch (e) { postMessage({ n, error: e.message }); }
};
