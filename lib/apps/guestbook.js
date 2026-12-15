// A guestbook that lives on records alone. These rules are all there is to it: whoever reads the topic with them sees the same book.
//
//   · every record in the topic is an entry, signed by the address that wrote it
//   · an attestation on an entry is applause, its weight is how loud
//   · an entry that starts with > and the first 8 characters of another entry's id is a reply to it
export const TOPIC = 'guestbook';
const REPLY = /^>([0-9a-f]{8}) +(.+)$/;

export function read(records) {
  const entries = records.filter((r) => r.topic === TOPIC && r.text).map((r) => { const m = REPLY.exec(r.text); return { ...r, words: m ? m[2] : r.text, to: m ? m[1] : null, replies: [] }; }), out = [];
  for (const e of entries) { const parent = e.to && entries.find((p) => p.id.startsWith(e.to) && p !== e && (p.height ?? Infinity) <= (e.height ?? Infinity)); if (parent && !parent.to) parent.replies.push(e); else out.push(e); }
  for (const e of entries) e.replies.sort((a, b) => (a.height ?? Infinity) - (b.height ?? Infinity)); return out;
}
export const reply = (entry, words) => `>${entry.id.slice(0, 8)} ${words}`;
