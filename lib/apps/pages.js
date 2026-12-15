// Names and pages that live on records alone.
//
//   · a name is a topic: page/<name>, 1 to 40 characters of a-z 0-9 -
//   · the address behind the oldest record in it owns the name
//   · the owner's newest record is the page: its hash is the SHA-256 of the page's bytes, its text the title
//   · any node may keep the bytes, and whoever reads them checks them against the hash
export const PREFIX = 'page/', MOST = 128 * 1024;
export const nameOk = (n) => /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(n);
export const topicOf = (name) => PREFIX + name;

// records: all of the name's topic, newest first, as a node lists them.
export function page(records) {
  const order = [...records].filter((r) => r.height !== null).reverse(); if (!order.length) return null;
  const owner = order[0].by, own = order.filter((r) => r.by === owner), now = own.at(-1); return { owner, since: order[0].time, record: now, title: now.text, hash: now.hash, versions: own.reverse() };
}
// Looks a name up. Its very first record says who owns it, however many others wrote there later, and the owner's newest one is the page.
export async function look(writ, name) {
  const [first] = await writ.read(topicOf(name), { count: 1, before: 1 }); if (!first) return null; const own = await writ.read(topicOf(name), { count: 50, by: first.by }); return page(own.some((r) => r.id === first.id) ? own : [...own, first]);
}
export function kindOf(bytes) {
  const b = bytes, at = (...s) => s.every((x, i) => b[i] === x); if (at(0x89, 0x50, 0x4e, 0x47)) return 'image/png'; if (at(0xff, 0xd8, 0xff)) return 'image/jpeg'; if (at(0x47, 0x49, 0x46, 0x38)) return 'image/gif'; if (at(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57) return 'image/webp'; if (at(0x25, 0x50, 0x44, 0x46)) return 'application/pdf';
  let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return 'application/octet-stream'; } const head = text.trimStart().slice(0, 200).toLowerCase(); return /^<(!doctype html|html|head|body|main|h1|p|div|section|article|style|title)\b/.test(head) ? 'text/html' : 'text/plain';
}
