// The documentation and the whitepaper: colours and copies code, marks the section in view, and answers the "try it" box.
import { $, $$, put, make, h, paint, copyable, cfg } from '/common.js';

const here = location.origin, clone = cfg.github ? `git clone https://github.com/${cfg.github} && cd ${cfg.github.split('/')[1]}` : 'cd writ', fill = (t) => t.replaceAll('%NODE%', here).replaceAll('%P2P%', here.replace(/^http/, 'ws') + '/p2p').replaceAll('%CLONE%', clone);
for (const p of $$('.prose pre')) { const t = fill(p.textContent), box = make(h`<div class="codebox"></div>`); put(p, p.matches('.plain') ? h`${t}` : paint(t)); p.replaceWith(box); box.append(p, make(copyable(t, 'Copied'))); }

// ---------- the section in view ----------
const toc = $$('.toc a'), parts = toc.map((a) => $(a.getAttribute('href'))), mark = () => { let k = 0; parts.forEach((s, i) => { if (s && s.getBoundingClientRect().top < innerHeight * 0.35) k = i; }); if (scrollY + innerHeight > document.documentElement.scrollHeight - 40) k = parts.length - 1; toc.forEach((a, i) => { if (a.classList.contains('on') !== (i === k)) { a.classList.toggle('on', i === k); if (i === k && getComputedStyle(a.parentElement).display === 'flex') a.parentElement.scrollTo({ left: a.offsetLeft - 20, behavior: 'smooth' }); } }); };
addEventListener('scroll', mark, { passive: true }); mark(); if (location.hash && $(location.hash)) requestAnimationFrame(() => $(location.hash).scrollIntoView());

// ---------- ask the node ----------
const form = $('#try'); if (form) {
  const route = $('#route'), out = $('#answer'), ms = $('#tms'); const ask = async () => { const t0 = performance.now(), path = route.value.trim().replace(/^\/?(v1\/)?/, ''); out.textContent = 'Asking'; try { const r = await fetch('/v1/' + path), t = await r.text(); ms.textContent = `${r.status} · ${Math.round(performance.now() - t0)} ms`; let s = t; try { s = JSON.stringify(JSON.parse(t), null, 2); } catch { /* not JSON */ } out.textContent = s.length > 20_000 ? s.slice(0, 20_000) + '\n…' : s; out.scrollTop = 0; } catch { out.textContent = 'The node does not answer.'; } };
  form.onsubmit = (e) => { e.preventDefault(); ask(); }; document.addEventListener('click', (e) => { const b = e.target.closest('.api th button'); if (!b) return; route.value = b.textContent; $('.panel:has(#try)').scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); ask(); });
}
