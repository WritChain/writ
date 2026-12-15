// The front page: the mark, the sentences that light up, and numbers that this page checks for itself.
import { $, $$, h, raw, put, api, keep, cfg, MARK, BADGE, token, n, coin, ago, short, plural } from '/common.js';

const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
put($('#hb'), BADGE(124)); put($('#rb'), BADGE(262, 'ON THE RECORD · ON THE RECORD · ON THE RECORD · ')); put($('#t2'), MARK(78, '#05130a')); put($('#token'), token());
for (const e of $$('[data-ico]')) put(e, MARK(64));
if (cfg.ca) { $('#roadtoken').classList.add('on'); $('#roadtoken .ph b').textContent = 'live'; $('#roadtoken p').lastChild.textContent = 'The token is live on Robinhood Chain and carries the project to mainnet.'; }

// ---------- words that light up, things that slide in, the ring in the corner ----------
const words = $$('[data-words]');
for (const el of words) for (const node of [...el.childNodes]) {
  if (node.nodeType !== 3) continue; const f = document.createDocumentFragment();
  for (const t of node.textContent.split(/(\s+)/)) { if (!t.trim()) { f.append(t); continue; } const s = document.createElement('span'); s.className = 'w'; s.textContent = t; f.append(s); } node.replaceWith(f);
}
const seen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.classList.add('in'); seen.unobserve(e.target); } }, { threshold: 0.12 }); for (const el of $$('.rv')) seen.observe(el);
const mq = $('.mq'), foot = $('.hfoot'), cue = $('.cue'), badge = $('#hb'); let sp = 0;
function scrolled() {
  const vh = innerHeight, max = document.documentElement.scrollHeight - vh, p = max > 0 ? scrollY / max : 0;
  $('#pc').style.strokeDashoffset = 157.1 * (1 - p); $('#pt').textContent = Math.round(p * 100) + '%'; document.body.classList.toggle('scrolled', scrollY > 30);
  sp = Math.min(1, scrollY / vh); const fade = Math.max(0, 1 - sp * 1.7); for (const e of [mq, foot, cue, badge]) e.style.opacity = fade; foot.style.visibility = fade < 0.05 ? 'hidden' : '';
  for (const el of words) { const r = el.getBoundingClientRect(), ws = el.querySelectorAll('.w'), q = Math.max(0, Math.min(1, (vh * 0.86 - r.top) / (r.height + vh * 0.3))); ws.forEach((w, i) => w.classList.toggle('on', i < q * ws.length * 1.15)); }
}
addEventListener('scroll', scrolled, { passive: true }); addEventListener('resize', scrolled); scrolled();

// ---------- drawings ----------
function fan(svg, count) {
  const id = svg.id + 'g'; let s = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d6ffe0" stop-opacity="0"/><stop offset=".5" stop-color="#7dffa0" stop-opacity=".35"/><stop offset="1" stop-color="#ccff00" stop-opacity=".95"/></linearGradient></defs>`;
  for (let i = 0; i < count; i++) {
    const f = i / (count - 1) - 0.5, d = `M${(500 + f * 1150).toFixed(1)} -10 C${(500 + f * 760).toFixed(1)} 330 ${(500 + f * 60).toFixed(1)} 300 ${(500 + f * 26).toFixed(1)} 610`;
    s += `<path d="${d}" stroke="url(#${id})" opacity=".45"/><path class="p" d="${d}" stroke="#eaffd0" style="animation-delay:${(-Math.random() * 5.5).toFixed(2)}s;animation-duration:${(4 + Math.random() * 4).toFixed(2)}s"/>`;
  }
  put(svg, raw(s));
}
fan($('#fan1'), 26); fan($('#fan2'), 22);
const petals = (k, rx, ry) => Array.from({ length: k }, (_, i) => `<ellipse cx="42" cy="42" rx="${rx}" ry="${ry}" transform="rotate(${(180 / k) * i} 42 42)"/>`).join('');
put($('#g1'), raw(petals(5, 36, 12) + '<circle cx="42" cy="42" r="5"/>')); put($('#g3'), raw([10, 19, 28, 37].map((r) => `<circle cx="42" cy="42" r="${r}" stroke-dasharray="${r} ${r / 2.2}"/>`).join('')));
// the middle one is a clock whose hand goes round in half a minute, about the time a block takes
put($('#g2'), raw(`<circle cx="42" cy="42" r="37"/>${Array.from({ length: 30 }, (_, i) => `<path d="M42 ${i % 5 ? 8 : 6}v${i % 5 ? 3 : 7}" transform="rotate(${i * 12} 42 42)"/>`).join('')}<path id="hand" d="M42 42V14" stroke-width="2"/>`));
const hand = $('#hand'); setInterval(() => hand.setAttribute('transform', `rotate(${((Date.now() / 1000) % 30) * 12} 42 42)`), still ? 1_000 : 100);

const USES = [
  ['calls/', 'Price calls', 'Say where BTC stands on Sunday night. The closest call wins the week, and a bad one stays up too.', '/calls'],
  ['files/', 'File proofs', 'Anchor the hash of a file or a whole folder. Prove later that it was there and has not changed.', '/anchor'],
  ['page/', 'Pages', 'Take a name and publish a page behind it. Whoever opens it checks it against the record.', '/pages'],
  ['guestbook', 'Guestbooks', 'Comments for any site, with no account to make and no database to run.', '/guestbook'],
  ['reviews/', 'Reviews', 'Give a product its own topic. A review costs something to write, and that thins out the noise.', '/board'],
  ['feed/btc-usd', 'Price feeds', 'A node can write the middle of four exchange prices every hour, for any page to read.', '/topic/feed/btc-usd'],
  ['sealed/', 'Sealed notes', 'Write down only the hash today. Show the text when you are ready and everyone can match the two.', '/board'],
  ['vote/', 'Votes with a price', 'Let people put coins behind the option they want, and let anyone recount.', '/board'],
];
put($('#track'), [...USES, ...USES].map(([topic, title, text, to], i) => h`<a class="orb" href="${to}" ${i >= USES.length ? raw('aria-hidden="true" tabindex="-1"') : ''}><span class="cap">${topic}</span><h4>${title}</h4><p>${text}</p></a>`));

// ---------- live numbers ----------
keep(async () => {
  const s = await api('stats'); for (const id of ['#pH', '#nH']) $(id).textContent = n(s.height);
  $('#nR').textContent = n(s.records); $('#nA').textContent = n(s.attestations); $('#nP').textContent = plural(s.topics, 'topic'); $('#nT').textContent = s.height > 45 ? n(s.blockTime) : s.target;
  $('#cR').textContent = `${coin(s.reward)} for a block`; $('#cN').textContent = `block ${n(s.halving.at)}, ${n(s.halving.blocks)} to go`; $('#cI').textContent = `${coin(s.issued)} of ${coin(s.supply, 0)}`;
});

// The plate shows a real record, and calls it proven only after this page has proven it.
let link, shown = null;
async function writ() {
  if (!link) {
    const r = await api('rules'), { connect } = await import('/lib/sdk.js');
    link = connect({ network: r.network === 'writ-regtest' ? 'regtest' : 'testnet', onProgress: (p) => { $('#nC').textContent = n(p.height); put($('#selfcheck'), h`It is going through the block headers right now: <b>${n(p.height)}</b> of ${n(p.target)}.`); } });
    link.catch(() => { link = null; });
  }
  return link;
}
async function plate() {
  const ok = $('#plok'), say = (cls, text) => { ok.className = 'light ' + cls; $('span', ok).textContent = text; };
  let r = (await api('top/now?count=1')).rank[0], cap = 'the heaviest record of this hour'; if (!r) { r = (await api('top/ever?count=1')).rank[0]; cap = 'the heaviest record so far'; } if (!r) { r = (await api('records?count=1')).items[0]; cap = 'the latest record'; } if (r?.hidden) r = null;
  if (!r) { $('#plcap').textContent = 'the board is open'; $('#pltext').textContent = 'Nobody has written here yet. The first line could be yours.'; $('#plw').textContent = ''; $('#plby').textContent = ''; $('#plate').href = '/board'; }
  else { $('#plcap').textContent = cap; $('#pltext').textContent = r.text.length > 140 ? r.text.slice(0, 138) + '…' : r.text; $('#plw').textContent = BigInt(r.weight) ? `weight ${coin(r.weight, 2)}` : r.topic; put($('#plby'), h`${short(r.by, 9, 4)} · ${ago(r.time)}`); $('#plate').href = `/record/${r.id}`; }
  if (shown !== (r?.id ?? '')) say('busy', 'this page is checking it');
  try {
    const w = await writ(), tip = await w.light.sync(); $('#nC').textContent = n(tip.height + 1);
    put($('#selfcheck'), h`It went through <b>${n(tip.height + 1)}</b> block headers on your device${w.light.jumped ? ' or had them proven to it' : ''}, and does the next one when it arrives.`);
    if (!r) { shown = ''; return say('ok', `${n(tip.height + 1)} block headers checked`); } const c = await w.check(r.id); if (c.text !== r.text) throw new Error('the text does not match'); shown = r.id; say('ok', `proven by this page, in block ${n(c.height)}`);
  } catch (e) { console.warn(e.message); shown = null; say('bad', 'could not be checked right now'); }
}
const begin = () => keep(plate); if ('requestIdleCallback' in window) requestIdleCallback(begin, { timeout: 2_500 }); else setTimeout(begin, 600);

// ---------- coins in existence ----------
// One line, from the same function the nodes use, a point for every month.
async function supply() {
  const { TESTNET: P, emittedAt, rewardAt, maxSupply } = await import('/lib/params.js'), YEAR = (365.25 * 86_400) / P.blockTime, years = 24, small = innerWidth < 760, W = small ? 400 : 720, H = small ? 300 : 360, L = 46, R = 12, T = 16, B = 34, top = 110e6;
  const X = (y) => L + (y / years) * (W - L - R), Y = (c) => T + (1 - c / top) * (H - T - B), at = (y) => Number(emittedAt(P, Math.round(y * YEAR)) / 1_000_000n) / 100, max = Number(maxSupply(P) / 1_000_000n) / 100;
  const line = Array.from({ length: years * 12 + 1 }, (_, i) => `${i ? 'L' : 'M'}${X(i / 12).toFixed(1)} ${Y(at(i / 12)).toFixed(1)}`).join('');
  const grid = [0, 25e6, 50e6, 75e6, 100e6].map((c) => `<path d="M${L} ${Y(c)}H${W - R}" stroke="rgba(214,255,224,${c ? 0.07 : 0.2})"/><text x="${L - 10}" y="${Y(c) + 4}" text-anchor="end">${c / 1e6}${c ? 'M' : ''}</text>`).join(''), ticks = [0, 4, 8, 12, 16, 20, 24].map((y) => `<text x="${X(y)}" y="${H - 8}" text-anchor="middle">${y}</text>`).join('');
  put($('#plot'), raw(`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Coins in existence over 24 years. The curve rises fast, flattens at each halving and approaches 105.12 million."><defs><linearGradient id="pf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#00c805" stop-opacity=".34"/><stop offset="1" stop-color="#00c805" stop-opacity="0"/></linearGradient></defs><g font-family="Outfit" font-size="12.5" fill="#93ab9a">${grid}${ticks}<text x="${L + 8}" y="${Y(max) + 18}" fill="#e6f7ea">limit 105.12M</text></g><path d="M${L} ${Y(max)}H${W - R}" stroke="#93ab9a" stroke-dasharray="2 5"/><path d="${line}L${X(years)} ${Y(0)}L${X(0)} ${Y(0)}Z" fill="url(#pf)"/><path d="${line}" fill="none" stroke="#ccff00" stroke-width="2" stroke-linejoin="round"/><g id="cross" opacity="0"><path id="cv" stroke="rgba(214,255,224,.35)"/><circle id="cp" r="5" fill="#ccff00" stroke="#070d09" stroke-width="2"/></g></svg><div class="tip"></div>`));
  const svg = $('#plot svg'), tip = $('#plot .tip'), cross = $('#cross');
  const move = (e) => {
    const b = svg.getBoundingClientRect(), y = Math.max(0, Math.min(years, (((e.clientX - b.left) / b.width) * W - L) / (W - L - R) * years)), m = Math.round(y * 12) / 12, c = at(m), x = X(m);
    cross.setAttribute('opacity', 1); $('#cv').setAttribute('d', `M${x} ${T}V${Y(0)}`); $('#cp').setAttribute('cx', x); $('#cp').setAttribute('cy', Y(c));
    put(tip, h`<b>${(c / 1e6).toFixed(2)} million</b>after ${m < 1 ? plural(Math.round(m * 12), 'month') : plural(Math.round(m * 10) / 10, 'year')}<br>a block pays ${coin(rewardAt(P, Math.max(1, Math.round(m * YEAR))), 4)}`); tip.style.opacity = 1; tip.style.left = `${Math.max(14, Math.min(86, (x / W) * 100))}%`; tip.style.top = `${(Y(c) / H) * 100 + (Y(c) < 90 ? 34 : 0)}%`;
  }, off = () => { cross.setAttribute('opacity', 0); tip.style.opacity = 0; };
  svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move); svg.addEventListener('pointerleave', off);
  put($('#ptable'), [0, 4, 8, 12, 16, 20, 24].map((y) => { const b = Math.round(y * YEAR), c = at(y); return h`<tr><td>${y}</td><td>${coin(rewardAt(P, Math.max(1, b)), 5)}</td><td>${n(c)}</td><td>${((c / max) * 100).toFixed(1)}%</td></tr>`; }));
}
supply().catch((e) => console.warn(e.message));

// ---------- the mark ----------
async function scene() {
  const { THREE, studio, mark, steel, green } = await import('/scene.js'), mouse = { x: 0, y: 0 }, ease = { x: 0, y: 0 }; addEventListener('pointermove', (e) => { mouse.x = e.clientX / innerWidth - 0.5; mouse.y = e.clientY / innerHeight - 0.5; }, { passive: true });
  function stage(canvas, fov) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' }); r.setPixelRatio(Math.min(innerWidth < 760 ? 1.75 : 2, devicePixelRatio)); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.15;
    const s = { r, scene: new THREE.Scene(), cam: new THREE.PerspectiveCamera(fov, 1, 0.1, 100), seen: true }, fit = () => { const w = canvas.clientWidth, t = canvas.clientHeight; if (!w || !t) return; r.setSize(w, t, false); s.cam.aspect = w / t; s.cam.updateProjectionMatrix(); };
    fit(); addEventListener('resize', fit); new IntersectionObserver((e) => { s.seen = e[0].isIntersecting; }).observe(canvas); return s;
  }
  const A = stage($('#gl'), 32); A.cam.position.set(0, 0, 13); const mA = mark({ first: steel(studio(A.r, { tone: 'white' })), second: green(studio(A.r)) }); A.scene.add(mA);
  // The lower scene is built when the reader gets near it: the mark on a pedestal, with rings around it.
  let B = null, mB, rings;
  function lower() {
    B = stage($('#gl2'), 30); B.cam.position.set(0, 1.2, 15); B.cam.lookAt(0, 0.2, 0); B.r.toneMappingExposure = 1.05; const dark = studio(B.r), white = studio(B.r, { tone: 'white' }); B.scene.environment = studio(B.r, { tone: 'white', back: 0xa9cfae });
    mB = mark({ first: steel(white), second: green(dark) }); mB.scale.setScalar(0.6); B.scene.add(mB); const ped = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 9, 96), new THREE.MeshStandardMaterial({ color: 0xe9fbe6, roughness: 0.55, metalness: 0.05, envMapIntensity: 0.35 })); ped.position.y = -4.4; B.scene.add(ped);
    B.scene.add(new THREE.HemisphereLight(0xffffff, 0x9fd6a6, 1.5)); const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-4, 6, 6); B.scene.add(sun);
    const metal = green(dark); metal.color.set(0x1a2a1d); metal.envMapIntensity = 2.2; rings = [3.1, 3.9, 4.7].map((rad) => { const t = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.05, 20, 260), metal); t.position.y = 1.7; B.scene.add(t); return t; });
  }
  const near = new IntersectionObserver((e) => { if (e[0].isIntersecting && !B) { lower(); near.disconnect(); } }, { rootMargin: '900px' }); near.observe($('#gl2'));
  const t0 = performance.now();
  requestAnimationFrame(function frame(now) {
    const t = still ? 0 : (now - t0) / 1000; ease.x += (mouse.x - ease.x) * 0.06; ease.y += (mouse.y - ease.y) * 0.06;
    if (A.seen) {
      const k = innerWidth < 760 ? 0.5 : innerWidth < 1100 ? 0.8 : 1.04, q = Math.min(1, sp / 0.55), e = q * q * (3 - 2 * q);
      mA.rotation.set(0.12 + ease.y * 0.25 + Math.sin(t * 0.5) * 0.05, -0.56 + ease.x * 0.55 + Math.sin(t * 0.35) * 0.2 + sp * 1.2, Math.sin(t * 0.4) * 0.025); mA.position.set(0, (0.22 + Math.sin(t * 0.8) * 0.12) * (1 - e) + e * 2.45, 0); mA.scale.setScalar(k * (1 - e * 0.74)); A.r.render(A.scene, A.cam);
    }
    if (B?.seen) { mB.rotation.set(0.1, -0.5 + Math.sin(t * 0.3) * 0.42, 0.02); mB.position.y = 1.95 + Math.sin(t * 0.9) * 0.1; rings.forEach((r, i) => r.rotation.set(Math.PI / 2 - 0.2 + Math.sin(t * 0.32 + i * 1.9) * 0.2, Math.cos(t * 0.26 + i * 2.1) * 0.24, 0)); B.r.render(B.scene, B.cam); }
    window.__ready = true; requestAnimationFrame(frame);
  });
}
scene().catch((e) => { console.warn('no 3D here: ' + e.message); const f = document.createElement('div'); f.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center'; put(f, MARK(Math.min(innerWidth, innerHeight) * 0.55)); $('#gl')?.replaceWith(f); window.__flat = true; });
