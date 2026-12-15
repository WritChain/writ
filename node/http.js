// The web server in front of the node: the API, the live stream, the site's files, limits per caller and the headers a browser needs.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { RuleError } from '../lib/rules.js';
import { Orphan, Early } from './chain.js';
import { ApiError } from './api.js';

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2', txt: 'text/plain; charset=utf-8', xml: 'application/xml; charset=utf-8', mp4: 'video/mp4', webmanifest: 'application/manifest+json' };
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const SITE = { 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'DENY', 'permissions-policy': 'camera=(), microphone=(), geolocation=()', 'cross-origin-opener-policy': 'same-origin' };
const OPEN = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400', 'cross-origin-resource-policy': 'cross-origin', 'x-content-type-options': 'nosniff' };
const plain = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x));
const MAX_BODY = 2 * 1024 * 1024 + 4_096;

// A caller has a bucket that refills: plenty for a page that reads, little for a script that hammers.
class Limits {
  constructor({ rate = 40, burst = 600 }) { this.rate = rate; this.burst = burst; this.m = new Map(); this.timer = setInterval(() => { const t = Date.now(); for (const [k, v] of this.m) if (t - v.at > 120_000) this.m.delete(k); }, 60_000); this.timer.unref(); }
  take(who, cost) { const t = Date.now(), b = this.m.get(who) ?? { left: this.burst, at: t }; b.left = Math.min(this.burst, b.left + ((t - b.at) / 1000) * this.rate); b.at = t; this.m.set(who, b); if (b.left < cost) return false; b.left -= cost; return true; }
}

// Behind a web host the connection comes from the host's own network and the caller is the last address it noted down.
const inside = (ip) => /^(::1|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|f[cd]|fe80)/i.test(ip);
export function callerOf(req) { const direct = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''), noted = req.headers['x-forwarded-for']; return noted && inside(direct) ? String(noted).split(',').at(-1).trim() : direct; }

export function createServer({ api, node, roots, rewrite = (p) => p, vars = () => ({}), limits = {}, log = () => {} }) {
  const limit = new Limits(limits), cache = new Map(), streams = new Set();

  function reply(req, res, status, body, type, headers = {}, packed = null) {
    const b = Buffer.isBuffer(body) ? body : body instanceof Uint8Array ? Buffer.from(body.buffer, body.byteOffset, body.length) : Buffer.from(body), accepts = String(req.headers['accept-encoding'] ?? ''), text = /^(text|application\/(json|xml|manifest)|image\/svg)/.test(type);
    let out = b, enc = null; if (text && b.length > 900) { if (/\bbr\b/.test(accepts) && packed?.br) [out, enc] = [packed.br, 'br']; else if (/\bgzip\b/.test(accepts)) [out, enc] = [packed?.gz ?? zlib.gzipSync(b, { level: 5 }), 'gzip']; }
    res.writeHead(status, { 'content-type': type, 'content-length': out.length, ...(enc ? { 'content-encoding': enc } : {}), ...(text ? { vary: 'accept-encoding' } : {}), ...headers }); res.end(req.method === 'HEAD' ? undefined : out);
  }
  const json = (req, res, status, v) => reply(req, res, status, plain(v), TYPES.json, { ...OPEN, 'cache-control': 'no-store' });

  // ---------- the API ----------
  function readBody(req) {
    return new Promise((ok, no) => { const parts = []; let n = 0, over = Number(req.headers['content-length']) > MAX_BODY; const stop = () => { over = true; parts.length = 0; no(new ApiError(413, 'too much data')); }; if (over) stop(); req.on('data', (c) => { n += c.length; if (over) return; if (n > MAX_BODY) stop(); else parts.push(c); }); req.on('end', () => ok(Buffer.concat(parts))); req.on('error', no); });
  }
  async function serveApi(req, res, url, ip) {
    if (req.method === 'OPTIONS') { res.writeHead(204, OPEN); return res.end(); } const method = req.method === 'HEAD' ? 'GET' : req.method;
    if (url.pathname === '/v1/live' && method === 'GET') return stream(req, res); if (url.pathname === '/v1' || url.pathname === '/v1/') return json(req, res, 200, { network: node.P.id, routes: api.routes, live: 'GET /v1/live', peers: 'WebSocket /p2p' });
    let parts; try { parts = url.pathname.slice(4).split('/').map(decodeURIComponent); } catch { throw new ApiError(400, 'the address is not valid'); }
    const r = api.match(method, parts, Object.fromEntries(url.searchParams)); if (!r) throw new ApiError(404, 'there is no such route, GET /v1 lists them'); if (r.allow) { res.setHeader('allow', r.allow.join(', ')); throw new ApiError(405, `use ${r.allow.join(' or ')}`); }
    if (!limit.take(ip, r.cost)) { res.setHeader('retry-after', '10'); throw new ApiError(429, 'too many requests, slow down a little'); }
    let body = {}; if (method === 'POST') { const b = await readBody(req); if (/octet-stream/.test(req.headers['content-type'] ?? '')) body = b; else if (b.length) { try { body = JSON.parse(b.toString('utf8')); } catch { throw new ApiError(400, 'the body is not valid JSON'); } if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'the body must be a JSON object'); } }
    const out = await r.run(body, { ip }); if (out?.raw) return reply(req, res, 200, out.raw, out.type, { ...OPEN, 'cache-control': 'no-store', ...out.headers }); json(req, res, 200, out);
  }
  // The live stream: one line for every new block and every new transaction.
  function stream(req, res) {
    if (streams.size >= 1_000) throw new ApiError(503, 'too many live readers'); res.writeHead(200, { ...OPEN, 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }); res.write(`retry: 3000\nevent: tip\ndata: ${plain(node.views.tip())}\n\n`); streams.add(res); res.on('close', () => streams.delete(res));
  }
  const say = (event, data) => { const line = `event: ${event}\ndata: ${plain(data)}\n\n`; for (const s of streams) if (s.writableLength < 1 << 20) s.write(line); else s.destroy(); };
  const beat = setInterval(() => { for (const s of streams) s.write(': still here\n\n'); }, 20_000); beat.unref();

  // ---------- the site ----------
  function load(file) {
    const had = cache.get(file); let st; try { st = fs.statSync(file); } catch { return null; } if (!st.isFile()) return null; if (had && had.mtime === st.mtimeMs && had.size === st.size) return had;
    const ext = path.extname(file).slice(1), type = TYPES[ext] ?? 'application/octet-stream'; let body = fs.readFileSync(file); if (ext === 'html') body = Buffer.from(body.toString('utf8').replace(/\{\{([a-z.]+)\}\}/g, (m, k) => String(vars()[k] ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])));
    const text = /^(text|application\/(json|xml|manifest)|image\/svg)/.test(type), e = { mtime: st.mtimeMs, size: st.size, body, type, etag: '"' + createHash('sha256').update(body).digest('hex').slice(0, 20) + '"', packed: text && body.length > 900 ? { gz: zlib.gzipSync(body, { level: 9 }), br: zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: body.length > 300_000 ? 7 : 10 } }) } : null }; cache.set(file, e); return e;
  }
  function resolve(pathname) {
    for (const [prefix, dir] of roots) { if (!pathname.startsWith(prefix)) continue; let rel; try { rel = decodeURIComponent(pathname.slice(prefix.length)); } catch { return null; } if (rel.includes('\0') || rel.split(/[\\/]/).some((s) => s === '..' || (s.startsWith('.') && s !== '.well-known'))) return null; const full = path.join(dir, rel || 'index.html'); if (!full.startsWith(dir)) return null; const f = load(full) ?? (path.extname(full) ? null : load(full + '.html')); if (f) return f; }
    return null;
  }
  function serveSite(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { allow: 'GET' }); return res.end(); }
    const f = resolve(rewrite(url.pathname)), miss = !f, e = f ?? resolve('/404.html'); if (!e) { res.writeHead(404); return res.end('not found'); }
    const long = /^\/(vendor|fonts|img)\//.test(url.pathname) && !miss, headers = { ...SITE, etag: e.etag, 'cache-control': miss ? 'no-store' : long ? 'public, max-age=86400' : 'no-cache', ...(url.pathname.startsWith('/lib/') && !miss ? { 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' } : {}) };          // any page may import the library
    if (/^video\//.test(e.type) && req.headers.range) { const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range), n = e.body.length, a = m?.[1] ? +m[1] : Math.max(0, n - +(m?.[2] || 0)), b = m?.[1] && m[2] ? Math.min(+m[2], n - 1) : n - 1; if (m && a <= b && a < n) { res.writeHead(206, { ...headers, 'content-type': e.type, 'content-range': `bytes ${a}-${b}/${n}`, 'accept-ranges': 'bytes', 'content-length': b - a + 1 }); return res.end(e.body.subarray(a, b + 1)); } }
    if (!miss && req.headers['if-none-match'] === e.etag) { res.writeHead(304, headers); return res.end(); } reply(req, res, miss ? 404 : 200, e.body, e.type, headers, e.packed);
  }

  const server = http.createServer((req, res) => {
    let url; try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); }
    if (url.pathname !== '/v1' && !url.pathname.startsWith('/v1/')) { try { return serveSite(req, res, url); } catch (e) { log('site: ' + e.stack); if (!res.headersSent) res.writeHead(500); return res.end(); } }
    serveApi(req, res, url, callerOf(req)).catch((e) => {
      if (res.headersSent) return res.destroy(); const status = e instanceof ApiError ? e.status : e instanceof RuleError || e instanceof Orphan || e instanceof Early ? 422 : 500; if (status === 500) log('api: ' + e.stack);
      if (status === 413) { res.setHeader('connection', 'close'); setTimeout(() => req.socket.destroy(), 1_000).unref(); }          // whatever is still coming is not worth reading
      json(req, res, status, { error: e instanceof Orphan ? 'its parent block is not known here' : status === 500 ? 'something went wrong here' : e.message });
    });
  });
  server.on('upgrade', (req, socket, head) => { socket.on('error', () => {}); if (new URL(req.url, 'http://x').pathname !== '/p2p') { socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; } node.peers.upgrade(req, socket, head, callerOf(req)); });
  server.headersTimeout = 20_000; server.requestTimeout = 60_000; server.keepAliveTimeout = 75_000; server.on('close', () => { clearInterval(beat); clearInterval(limit.timer); for (const s of streams) s.destroy(); });
  return { server, say };
}
