// What the site says about itself: domain, X account, repository, token address. It all comes from site.json, and the host can set the
// token address and the domain without touching a file. Nothing is shown for what is not set.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), file = JSON.parse(fs.readFileSync(path.join(ROOT, 'site.json'), 'utf8')), env = process.env;
const ca = (env.TOKEN_CA || file.token.address || '').trim(), domain = (env.SITE_DOMAIN || file.domain || '').trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
export const site = {
  name: file.name, ticker: file.ticker, domain, url: domain ? `https://${domain}` : '', x: (env.X_HANDLE || file.x || '').replace(/^@/, ''), github: (env.GITHUB_REPO || file.github || '').replace(/^https:\/\/github\.com\//, ''),
  token: { symbol: file.ticker, address: /^0x[0-9a-fA-F]{40}$/.test(ca) ? ca : null, chain: file.token.chain, chainId: file.token.chainId },
};
if (ca && !site.token.address) console.warn('TOKEN_CA is not an address, it is not shown');
export const pageVars = () => ({ url: site.url, domain: site.domain, x: site.x, github: site.github, ca: site.token.address ?? '' });

// Addresses that name a thing open the page that shows such things, and it reads the rest from the address bar. Everything else is a file.
export const rewrite = (p) => (/^\/(block|tx|record|address)\/./.test(p) ? '/explorer.html' : /^\/topic\/./.test(p) ? '/board.html' : /^\/p\/./.test(p) ? '/pages.html' : p);
