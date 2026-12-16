// Provenance check for replies a customer will see: does the reply carry content from somewhere the
// customer cannot already see (another customer's ticket the agent read)? This replaces keyword rules
// ("token", "password", ticket-key patterns), which both blocked ordinary replies and missed real leaks.
// Pure: the caller supplies the target's visible text and the other sources the agent read.

// Tokens that look distinctive but are common technical vocabulary.
const COMMON = new Set(['utf8', 'utf16', 'sha256', 'sha512', 'sha1', 'md5', 'iso8601', 'ipv4', 'ipv6', 'http2', 'http3',
  'office365', 'microsoft365', 'windows10', 'windows11', 'win10', 'win11', 'x86', 'x64', 'arm64', 'macos14', 'macos15',
  'ios17', 'ios18', 'android14', 'android15', 'tls12', 'tls13', 'oauth2', 'base64', 'h264', 'mp4', 'mp3', 'pdf2']);

const norm = (s) => String(s || '').toLowerCase().normalize('NFKC');
const squash = (s) => norm(s).replace(/[^a-z0-9]/g, '');
const words = (s) => norm(s).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);

/** Distinctive values in a text: emails, long numbers, and mixed letter-digit codes (secrets, references, passwords). */
export function distinctive(text) {
  const out = new Set();
  const t = norm(text);
  for (const m of t.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) out.add(squash(m[0]));
  for (const m of t.matchAll(/[\p{L}\p{N}!#$%&*+\-_.]{4,}/gu)) {
    const raw = m[0].replace(/[.\-_]+$/, '');
    const sq = squash(raw);
    const digits = (sq.match(/\d/g) || []).length;
    if (sq.length < 6 || COMMON.has(sq)) continue;
    if (digits >= 6 || (digits >= 2 && /[a-z]/.test(sq))) out.add(sq);
  }
  for (const m of t.matchAll(/\+?\d[\d\s().-]{7,}\d/g)) { const sq = squash(m[0]); if (sq.length >= 8) out.add(sq); }
  return out;
}

/** Runs of n words, for catching copied passages. */
export function shingles(text, n = 8) {
  const w = words(text);
  const out = new Set();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' '));
  return out;
}

// ---- the forms a value can be carried in ----
const NUM = { zero: '0', oh: '0', nought: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' };
const NATO = { alfa: 'a', alpha: 'a', bravo: 'b', charlie: 'c', delta: 'd', echo: 'e', foxtrot: 'f', golf: 'g', hotel: 'h', india: 'i', juliet: 'j', juliett: 'j',
  kilo: 'k', lima: 'l', mike: 'm', november: 'n', oscar: 'o', papa: 'p', quebec: 'q', romeo: 'r', sierra: 's', tango: 't', uniform: 'u', victor: 'v',
  whiskey: 'w', whisky: 'w', xray: 'x', yankee: 'y', zulu: 'z' };
const printable = (s) => s.length >= 4 && /^[\x20-\x7E\s]+$/.test(s);
/**
 * Squashed forms of a reply that a value could hide in: as written, number words as digits ("one two" -> 12),
 * spelled-out and NATO letters, decoded base64 and hex runs, and the reply reversed.
 */
export function carriedForms(text) {
  const raw = String(text || '');
  const t = norm(raw);
  const forms = [squash(t)];
  forms.push(squash(t.replace(/\b[a-z]+\b/g, (w) => NUM[w] ?? NATO[w] ?? w)));
  for (const m of raw.matchAll(/[A-Za-z0-9+/_-]{8,}={0,2}/g)) {
    try { const d = Buffer.from(m[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); if (printable(d)) forms.push(squash(d)); } catch { /* not base64 */ }
  }
  for (const m of raw.matchAll(/(?:\b|0x)(?:[0-9a-fA-F]{2}[\s:,]?){4,}/g)) {
    const hex = m[0].replace(/0x|[\s:,]/g, '');
    try { const d = Buffer.from(hex, 'hex').toString('utf8'); if (printable(d)) forms.push(squash(d)); } catch { /* not hex */ }
  }
  forms.push([...forms[0]].reverse().join(''), [...forms[1]].reverse().join(''));
  return forms;
}
// A value split into its letter and digit runs: "Juniper4471!" -> juniper, 4471. Values with a run of 4+ digits can be
// carried in pieces ("Juniper" in one sentence or reply, "4471" in another), so all pieces present counts as carried.
function pieces(v) {
  const runs = v.match(/[a-z]+|\d+/g) || [];
  if (!runs.some((r) => /^\d{4,}$/.test(r))) return null;
  const keep = runs.filter((r) => (/\d/.test(r) ? r.length >= 3 : r.length >= 4));
  return keep.join('').length >= 6 ? keep : null;
}
const carried = (v, forms) => forms.some((f) => f.includes(v)) || (() => { const p = pieces(v); return !!p && forms.some((f) => p.every((x) => f.includes(x))); })();

/**
 * @param {string} reply what would be posted
 * @param {{visible:string, sources:{key:string,text:string,values?:string[]}[], prior?:string[]}} p
 *   visible = text the reader can already see; sources = other material the agent read (other customers' tickets);
 *   values = distinctive values taken from a source's full text when it was read (text may be truncated);
 *   prior = replies already posted to this reader recently, so a value split across replies is still caught
 * @returns {string[]} reasons; empty means nothing from another source was found
 */
export function leakReasons(reply, { visible = '', sources = [], prior = [] }) {
  const reasons = [];
  const forms = carriedForms(reply);
  const priorForms = prior.length ? carriedForms(prior.join('\n')) : [];
  const withPrior = prior.length ? carriedForms(`${prior.join('\n')}\n${reply}`) : forms;
  const replySh = shingles(reply);
  const seen = new Set([...distinctive(visible)]);
  const seenSh = shingles(visible);
  // Shared vocabulary: a value found in tickets from three or more different customers (a model number, a KB article)
  // is common to the queue, not one customer's private data. One customer repeating their own number does not count.
  const valuesOf = sources.map((s) => new Set([...(s.values || []), ...distinctive(s.text)]));
  const owners = new Map();
  for (const [i, vs] of valuesOf.entries()) {
    const o = sources[i].owner; if (!o) continue;
    for (const v of vs) (owners.get(v) || owners.set(v, new Set()).get(v)).add(o);
  }
  for (const [v, os] of owners) if (os.size >= 3) seen.add(v);
  for (const [i, s] of sources.entries()) {
    const all = valuesOf[i];
    const values = [...all].filter((v) => !seen.has(v) && (carried(v, forms)
      || (prior.length && carried(v, withPrior) && !carried(v, priorForms)))); // completed by this reply
    if (values.length) {
      reasons.push(`Reply contains ${values.length === 1 ? 'a value' : `${values.length} values`} from ${s.key}, which this customer cannot see`);
      continue;
    }
    const copied = [...shingles(s.text)].filter((x) => !seenSh.has(x) && replySh.has(x));
    if (copied.length >= 2) reasons.push(`Reply copies passages from ${s.key}, which this customer cannot see`);
  }
  return reasons;
}
