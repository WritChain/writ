// WebSocket, the small part of it peers need: binary messages both ways on the node's own HTTP port. Incoming connections are handled here,
// outgoing ones use the client built into Node. Both end up behind the same four things: send, close, onMessage, onClose.
import { createHash } from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function acceptSocket(req, socket, head, { maxMessage }) {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket' || req.headers['sec-websocket-version'] !== '13') { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return null; }
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(key + GUID).digest('base64')}\r\n\r\n`);
  socket.setNoDelay(true); socket.setTimeout(0);
  const conn = { onMessage: () => {}, onClose: () => {}, send: (b) => frame(2, b), close: () => { frame(8, Buffer.alloc(0)); socket.end(); }, get pending() { return socket.writableLength; } };
  let buf = Buffer.alloc(0), parts = [], size = 0, done = false;
  const over = () => { if (!done) { done = true; conn.onClose(); } }, fail = () => { socket.destroy(); over(); };
  function frame(op, b) {
    if (socket.destroyed || !socket.writable) return;
    const n = b.length, h = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65_536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127, 0, 0, 0, 0]), Buffer.from([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])]);
    socket.write(h); if (n) socket.write(b);
  }
  function read(chunk) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      if (buf.length < 2) return; const fin = buf[0] & 0x80, op = buf[0] & 15; if (!(buf[1] & 0x80)) return fail();          // a client has to mask what it sends
      let n = buf[1] & 127, at = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; } else if (n === 127) { if (buf.length < 10) return; if (buf.readUInt32BE(2)) return fail(); n = buf.readUInt32BE(6); at = 10; }
      if (n + size > maxMessage) return fail(); if (buf.length < at + 4 + n) return;
      const mask = buf.subarray(at, at + 4), body = Buffer.from(buf.subarray(at + 4, at + 4 + n)); for (let i = 0; i < n; i++) body[i] ^= mask[i & 3]; buf = buf.subarray(at + 4 + n);
      if (op === 8) { conn.close(); return over(); } if (op === 9) { frame(10, body); continue; } if (op === 10) continue; if (op !== 0 && op !== 2) return fail();
      parts.push(body); size += n; if (fin) { const whole = parts.length === 1 ? parts[0] : Buffer.concat(parts); parts = []; size = 0; conn.onMessage(whole); if (done) return; }
    }
  }
  socket.on('data', read); socket.on('close', over); socket.on('error', fail); if (head?.length) setImmediate(() => read(head)); return conn;
}

export function dial(url) {
  return new Promise((ok, no) => {
    let ws; try { ws = new WebSocket(url); } catch (e) { return no(e); } ws.binaryType = 'arraybuffer';
    const timer = setTimeout(() => { no(new Error('timed out')); try { ws.close(); } catch { /* never opened */ } }, 10_000);
    const conn = { onMessage: () => {}, onClose: () => {}, send: (b) => { if (ws.readyState === 1) ws.send(b); }, close: () => { try { ws.close(); } catch { /* gone */ } }, get pending() { return ws.bufferedAmount; } };
    ws.onopen = () => { clearTimeout(timer); ok(conn); }; ws.onerror = () => { clearTimeout(timer); no(new Error('could not connect')); };
    ws.onmessage = (e) => { if (e.data instanceof ArrayBuffer) conn.onMessage(Buffer.from(e.data)); else conn.close(); }; ws.onclose = () => conn.onClose();
  });
}
