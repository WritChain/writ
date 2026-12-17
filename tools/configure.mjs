// Puts the project's own facts in every place that shows them: site.json for the site, the README, the security note and the brand kit.
//   node tools/configure.mjs --domain example.org --x handle --github owner/repo --ca 0x…
// Only what is given changes, `--x ""` takes a value out again. Without arguments it shows what is set.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url'; import { parseArgs } from 'node:util';

const CHECK = {
  domain: [(v) => v.replace(/^https?:\/\//, '').replace(/\/+$/, '').toLowerCase(), /^[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'a domain looks like example.org'],
  x: [(v) => v.replace(/^https?:\/\/(x|twitter)\.com\//, '').replace(/^@/, ''), /^[A-Za-z0-9_]{1,15}$/, 'an X handle has up to 15 letters, digits or _'],
  github: [(v) => v.replace(/^https:\/\/github\.com\//, '').replace(/\.git$|\/+$/, ''), /^[\w.-]+\/[\w.-]+$/, 'a repository looks like owner/name'],
  ca: [(v) => v, /^0x[0-9a-fA-F]{40}$/, 'a contract address is 0x and 40 hex digits'],
};
const block = (text, name, inner) => { const re = new RegExp(`(<!-- ${name} -->)[\\s\\S]*?(<!-- /${name} -->)`); if (!re.test(text)) throw new Error(`the marks for "${name}" are missing`); return text.replace(re, (_, a, b) => `${a}\n${inner.trim()}\n${b}`); };

export function readme(text, s) {
  const { domain, x, github, token: { address: ca, chain, chainId } } = s, dir = github ? github.split('/')[1] : 'writ';
  const links = [domain && `- Live testnet, explorer, wallet and apps: https://${domain}`, domain && `- Documentation: https://${domain}/docs · Whitepaper: https://${domain}/whitepaper`, x && `- X: [@${x}](https://x.com/${x})`, ca ? `- Token: $WRIT on ${chain} (chain id ${chainId}), \`${ca}\`. It carries the project to mainnet.` : `- Token: $WRIT launches on ${chain} (chain id ${chainId}) and carries the project to mainnet.`].filter(Boolean).join('\n');
  return block(block(text, 'links', links), 'clone', `\`\`\`bash\n${github ? `git clone https://github.com/${github}\n` : ''}cd ${dir}\nnpm start          # a node that mines, with the site on http://localhost:8390\n\`\`\``);
}
export const security = (text, { x, github }) => block(text, 'contact', github ? `Report it privately at https://github.com/${github}/security/advisories/new${x ? `, or write to [@${x}](https://x.com/${x}) on X and ask for a private channel` : ''}. Please do not open a public issue for it.` : x ? `Write to [@${x}](https://x.com/${x}) on X and ask for a private channel. Please do not post the details in public.` : 'Use the private "Report a vulnerability" form in the Security tab of the repository. Please do not open a public issue for it.');

export async function configure(root, given = {}) {
  const at = (f) => path.join(root, f), s = JSON.parse(fs.readFileSync(at('site.json'), 'utf8')), done = [];
  for (const [k, v] of Object.entries(given)) { if (v === undefined) continue; const [tidy, re, hint] = CHECK[k], t = tidy(v.trim()); if (t && !re.test(t)) throw new Error(`${k}: ${hint}`); if (k === 'ca') s.token.address = t; else s[k] = t; }
  const write = (f, text) => { if (fs.existsSync(at(f)) && fs.readFileSync(at(f), 'utf8') === text) return; fs.writeFileSync(at(f), text); done.push(f); };
  write('site.json', JSON.stringify(s, null, 2) + '\n'); for (const [f, make] of [['README.md', readme], ['SECURITY.md', security]]) if (fs.existsSync(at(f))) write(f, make(fs.readFileSync(at(f), 'utf8'), s));
  const kit = at('_studio/kit-text.mjs'); if (fs.existsSync(kit)) { const { kitText } = await import(pathToFileURL(kit)); fs.mkdirSync(at('brand'), { recursive: true }); write('brand/X-KIT.md', kitText(s)); }
  return { site: s, done };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values: f } = parseArgs({ options: { domain: { type: 'string' }, x: { type: 'string' }, github: { type: 'string' }, ca: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  if (f.help) { console.log('node tools/configure.mjs [--domain example.org] [--x handle] [--github owner/repo] [--ca 0x…]'); process.exit(0); }
  try {
    const { site: s, done } = await configure(path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), f);
    console.log(`domain  ${s.domain || 'not set'}\nX       ${s.x ? '@' + s.x : 'not set'}\nGitHub  ${s.github || 'not set'}\n$WRIT   ${s.token.address || 'not set'}\n\n${done.length ? 'changed: ' + done.join(', ') : 'nothing to change'}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
