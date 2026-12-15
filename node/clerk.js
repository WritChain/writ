// The price clerk. Once an hour it asks public exchanges for a price, takes the middle one and writes it down as a record, signed by this
// node's address. A board of calls needs a price everybody can look up later, and this is one anyone can check, copy or compete with.
// Optional: it runs only when the operator asks for it.
import { createHash } from 'node:crypto';
import { draftTx, signDraft } from '../lib/wallet.js';
import { epochOf } from '../lib/params.js';

export const SOURCES = {
  coinbase: { url: (c) => `https://api.exchange.coinbase.com/products/${c}-USD/ticker`, read: (j) => Number(j.price) },
  kraken: { url: (c) => `https://api.kraken.com/0/public/Ticker?pair=${c === 'BTC' ? 'XBT' : c}USD`, read: (j) => Number(Object.values(j.result)[0].c[0]) },
  bitstamp: { url: (c) => `https://www.bitstamp.net/api/v2/ticker/${c.toLowerCase()}usd/`, read: (j) => Number(j.last) },
  gemini: { url: (c) => `https://api.gemini.com/v1/pubticker/${c.toLowerCase()}usd`, read: (j) => Number(j.last) },
};
export const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Asks every source. Two have to answer and agree within two percent of the middle, or nothing is written.
export async function quote(coin, { get = fetch, timeout = 8_000 } = {}) {
  const prices = {}; await Promise.all(Object.entries(SOURCES).map(async ([name, s]) => { try { const r = await get(s.url(coin), { signal: AbortSignal.timeout(timeout), headers: { accept: 'application/json' } }); if (!r.ok) return; const p = s.read(await r.json()); if (Number.isFinite(p) && p > 0) prices[name] = p; } catch { /* that one is silent today */ } }));
  const mid = median(Object.values(prices)), good = Object.entries(prices).filter(([, p]) => Math.abs(p - mid) / mid < 0.02).sort(([a], [b]) => (a < b ? -1 : 1)); if (good.length < 2) return null;
  return { price: median(good.map(([, p]) => p)), sources: Object.fromEntries(good) };
}
export const entry = (coin, at, q) => { const text = `${coin}-USD ${q.price.toFixed(2)} at ${new Date(at).toISOString().slice(0, 16)}Z, median of ${Object.keys(q.sources).join(', ')}`, detail = JSON.stringify({ pair: `${coin}-USD`, at: new Date(at).toISOString(), price: q.price.toFixed(2), sources: q.sources }); return { topic: `feed/${coin.toLowerCase()}-usd`, text, hash: createHash('sha256').update(detail).digest('hex'), detail }; };

export class Clerk {
  constructor({ chain, pool, key, send, keep, coins = ['BTC', 'ETH'], every = 3_600_000, get, ready = () => true, log = () => {} }) { Object.assign(this, { chain, pool, key, send, keep, coins, every, get, ready, log }); this.P = chain.P; this.last = new Map(); this.timer = setInterval(() => this.tick().catch((e) => log('clerk: ' + e.message)), 30_000); this.timer.unref(); }
  async tick(now = Date.now()) {
    const at = Math.floor(now / this.every) * this.every; if (this.busy || !this.ready() || now - at > 600_000 || !this.#funded()) return; this.busy = true;          // a price stamped with the hour is taken in its first minutes or not at all
    try { for (const coin of this.coins) { if (this.last.get(coin) === at || this.#written(coin, at)) continue; const q = await quote(coin, { get: this.get }); if (!q) { this.log(`clerk: no agreed price for ${coin} this hour yet`); continue; } await this.#write(entry(coin, at, q)); this.last.set(coin, at); } } finally { this.busy = false; }
  }
  #funded() { const next = this.chain.height + 1; return this.pool.coinsOf(this.key.h20).reduce((n, c) => n + (!c.mined || next - c.height >= this.P.maturity ? c.value : 0n), 0n) >= 2n * this.P.minFeePropose; }
  // After a restart the chain itself says whether this hour is done.
  #written(coin, at) { const stamp = new Date(at).toISOString().slice(0, 16), l = this.chain.topics.get(`feed/${coin.toLowerCase()}-usd`) ?? []; return l.slice(-5).some((id) => { const r = this.chain.state.get('r|' + id); return r && r.author === this.key.h20 && r.text.includes(stamp); }); }
  async #write({ topic, text, hash, detail }) { const tx = signDraft(this.P, draftTx(this.P, { coins: this.pool.coinsOf(this.key.h20), from: this.key.h20, scheme: this.key.scheme, app: { type: 'propose', topic, text, hash, expires: epochOf(this.P, this.chain.height + 1) + 24 * 8 }, height: this.chain.height }), this.key); this.send(tx); this.keep?.(Buffer.from(detail)); this.log(`clerk: ${text}`); }
  stop() { clearInterval(this.timer); }
}
