// A weekly board of price calls that lives on records alone. Each week is a topic of its own, calls/<year>-w<week>, and anyone with the
// same records and these rules gets the same winner.
//
//   · a call is a record whose text is a coin and a price: BTC 48000
//   · it asks where that coin stands at the weekly close: the end of Sunday, 24:00 UTC
//   · only calls in a block stamped before Friday, 00:00 UTC, count
//   · an address has one call for each coin, the last one it wrote in time
//   · the price is the feed's first record stamped at the close or within a day after it: topic feed/<coin>-usd, written by the feed's
//     address
//   · the closest call wins, and the one that was there first wins a tie
export const COINS = ['BTC', 'ETH'];
const DAY = 86_400_000, CALL = /^([A-Z]{2,6}) (\d{1,9}(?:\.\d{1,2})?)$/, FEED = /^([A-Z]{2,6})-USD (\d+\.\d{2}) at (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z), /;

// The ISO week a moment falls in: weeks start on Monday and belong to the year of their Thursday.
export function weekOf(ms) {
  const d = new Date(Math.floor(ms / DAY) * DAY), day = (d.getUTCDay() + 6) % 7, monday = d.getTime() - day * DAY, thursday = new Date(monday + 3 * DAY), year = thursday.getUTCFullYear(), first = Date.UTC(year, 0, 4), week = 1 + Math.round((monday - (first - ((new Date(first).getUTCDay() + 6) % 7) * DAY)) / (7 * DAY));
  return { year, week, name: `${year}-w${String(week).padStart(2, '0')}`, topic: `calls/${year}-w${String(week).padStart(2, '0')}`, opens: monday, closes: monday + 4 * DAY, settles: monday + 7 * DAY };
}
export const shift = (w, weeks) => weekOf(w.opens + weeks * 7 * DAY + DAY);
export const callText = (coin, price) => `${coin} ${price}`;
export function parse(text) { const m = CALL.exec(text ?? ''); return m && COINS.includes(m[1]) && Number(m[2]) > 0 ? { coin: m[1], price: Number(m[2]) } : null; }

// records: those of the week's topic. Waiting ones are shown as such, they count once a block holds them in time.
export function calls(week, records) {
  const out = new Map(), late = []; const order = [...records].sort((a, b) => (a.height ?? Infinity) - (b.height ?? Infinity) || (a.number ?? 0) - (b.number ?? 0));
  for (const r of order) { const c = r.topic === week.topic ? parse(r.text) : null; if (!c) continue; const call = { ...r, ...c }; if (r.time !== null && r.time * 1000 >= week.closes) { late.push(call); continue; } const k = r.by + c.coin; out.delete(k); out.set(k, call); }
  return { calls: [...out.values()], late };
}
// The closing price of a coin from the feed's records, or null while there is none. A feed that missed the hour settles with its next one.
export function closing(week, coin, feed, by) {
  let best = null;
  for (const r of feed) { if (by && r.by !== by) continue; const m = FEED.exec(r.text ?? ''); if (!m || m[1] !== coin) continue; const at = Date.parse(m[3]), n = r.number ?? 0; if (!(at >= week.settles && at < week.settles + DAY) || (best && (at > best.at || (at === best.at && n > best.n)))) continue; best = { price: Number(m[2]), record: r.id, by: r.by, at, n }; }
  return best && { price: best.price, record: best.record, by: best.by, at: best.at };
}
export function settle(list, coin, price) { return list.filter((c) => c.coin === coin).map((c) => ({ ...c, off: Math.abs(c.price - price), share: Math.abs(c.price - price) / price })).sort((a, b) => a.off - b.off || (a.height ?? Infinity) - (b.height ?? Infinity) || (a.number ?? 0) - (b.number ?? 0)); }
