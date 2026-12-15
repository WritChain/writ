// Gives newcomers the first coins to write with, out of what this node has mined itself. One gift for an address, a few for a caller a
// day, and a ceiling for everybody together.
import fs from 'node:fs';
import path from 'node:path';
import { draftTx, signDraft } from '../lib/wallet.js';
import { RuleError } from '../lib/rules.js';
import { toAddress } from '../lib/address.js';

const DAY = 86_400_000;

export class Faucet {
  constructor({ chain, pool, key, dir = null, gift = 200_000_000n, perCaller = 3, perHour = 120, send }) {
    Object.assign(this, { chain, pool, key, gift, perCaller, perHour, send }); this.P = chain.P; this.file = dir && path.join(dir, 'faucet.json'); this.given = new Map(); this.callers = new Map(); this.recent = [];
    if (this.file) try { this.given = new Map(Object.entries(JSON.parse(fs.readFileSync(this.file, 'utf8')))); } catch { /* first start */ }
  }
  #funds() { const next = this.chain.height + 1; return this.pool.coinsOf(this.key.h20).filter((c) => !c.mined || next - c.height >= this.P.maturity).reduce((n, c) => n + c.value, 0n); }
  status() {
    const funds = this.#funds(), open = funds > this.gift * 2n; let at = null; if (!open) { const c = this.pool.coinsOf(this.key.h20).filter((x) => x.mined).map((x) => x.height + this.P.maturity).sort((a, b) => a - b)[0]; at = c ?? null; }
    return { open, gift: this.gift, address: toAddress(this.P, this.key.h20), funds, given: this.given.size, ...(open ? {} : { reason: at ? `the faucet gives out what this node mines, and its first coins can be spent from block ${at}` : 'the faucet is empty until this node has mined', from: at }) };
  }
  give(h20, caller) {
    const t = Date.now(); this.recent = this.recent.filter((x) => x > t - 3_600_000); const mine = (this.callers.get(caller) ?? []).filter((x) => x > t - DAY);
    if ((this.given.get(h20) ?? 0) > t - DAY) return { error: 'this address already had its coins today' }; if (mine.length >= this.perCaller) return { error: 'that is all the faucet gives you today, you can mine more in this browser' }; if (this.recent.length >= this.perHour) return { error: 'the faucet is busy, try again in an hour or mine in this browser' };
    const s = this.status(); if (!s.open) return { error: s.reason, status: 503 };
    let tx; try { tx = signDraft(this.P, draftTx(this.P, { coins: this.pool.coinsOf(this.key.h20), from: this.key.h20, scheme: this.key.scheme, pay: [{ to: h20, value: this.gift }], height: this.chain.height }), this.key); this.send(tx); } catch (e) { if (e instanceof RuleError || e.short) return { error: 'the faucet is waiting for the next block, try again in a minute', status: 503 }; throw e; }
    this.given.set(h20, t); this.callers.set(caller, [...mine, t]); this.recent.push(t); if (this.callers.size > 20_000) this.callers.clear(); for (const [k, v] of this.given) if (v < t - DAY) this.given.delete(k);
    if (this.file) try { fs.writeFileSync(this.file, JSON.stringify(Object.fromEntries(this.given))); } catch { /* it only forgets who came */ } return { id: tx.id, value: this.gift };
  }
}
