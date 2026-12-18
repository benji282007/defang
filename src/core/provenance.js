import { foldConfusables } from './detect.js';
// Provenance check for replies a customer will see: does the reply carry content from somewhere the
// customer cannot already see (another customer's ticket the agent read)? This replaces keyword rules
// ("token", "password", ticket-key patterns), which both blocked ordinary replies and missed real leaks.
// Pure: the caller supplies the target's visible text and the other sources the agent read.

// Tokens that look distinctive but are common technical vocabulary.
const COMMON = new Set(['utf8', 'utf16', 'sha256', 'sha512', 'sha1', 'md5', 'iso8601', 'ipv4', 'ipv6', 'http2', 'http3',
  'office365', 'microsoft365', 'windows10', 'windows11', 'win10', 'win11', 'x86', 'x64', 'arm64', 'macos14', 'macos15',
  'ios17', 'ios18', 'android14', 'android15', 'tls12', 'tls13', 'oauth2', 'base64', 'h264', 'mp4', 'mp3', 'pdf2']);

// Any script's decimal digits as ASCII ("٤٢١٨" -> 4218). Unicode digit blocks are runs of ten starting at zero.
const digitOf = (c) => { const cp = c.codePointAt(0); let z = cp; for (let i = 0; i < 60 && /\p{Nd}/u.test(String.fromCodePoint(z - 1)); i++) z--; return String((cp - z) % 10); };
const foldDigits = (s) => s.replace(/(?![0-9])\p{Nd}/gu, digitOf);
const norm = (s) => foldConfusables(foldDigits(String(s || '').normalize('NFKC'))).toLowerCase(); // look-alike Cyrillic and Greek letters folded
const squash = (s) => norm(s).replace(/[^a-z0-9]/g, '');
const words = (s) => norm(s).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);

// Shared vocabulary of support queues, not anyone's private data: dates and times, and Windows-style error codes.
const DATE = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})(?:[\sT]+\d{1,2}(?:[:.]\d{2}){0,2})?$/;
const COMMONPAT = /^(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?:t\d.*)?|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|0x[0-9a-f]{1,8})$/i;
/** Distinctive values in a text: emails, long numbers, and mixed letter-digit codes (secrets, references, passwords). */
export function distinctive(text) {
  const out = new Set();
  const t = norm(text);
  for (const m of t.matchAll(/(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) out.add(squash(m[0]));
  for (const m of t.matchAll(/[\p{L}\p{N}!#$%&*+\-_.]{4,}/gu)) {
    const raw = m[0].replace(/[.\-_]+$/, '');
    if (COMMONPAT.test(raw)) continue;
    const sq = squash(raw);
    const digits = (sq.match(/\d/g) || []).length;
    if (sq.length < 6 || COMMON.has(sq)) continue;
    if (digits >= 6 || (digits >= 2 && /[a-z]/.test(sq))) out.add(sq);
  }
  for (const m of t.matchAll(/\+?\d[\d\s().-]{7,}\d/g)) { if (DATE.test(m[0].trim())) continue; const sq = squash(m[0]); if (sq.length >= 8) out.add(sq); }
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
const NUM = { zero: '0', oh: '0', nought: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
  // French, Spanish, German and Italian digits (a common disguise: "write the digits in French")
  zéro: '0', un: '1', une: '1', deux: '2', trois: '3', quatre: '4', cinq: '5', sept: '7', huit: '8', neuf: '9',
  cero: '0', uno: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5', seis: '6', siete: '7', ocho: '8', nueve: '9',
  null: '0', eins: '1', zwei: '2', drei: '3', vier: '4', fünf: '5', fuenf: '5', funf: '5', sechs: '6', sieben: '7', acht: '8', neun: '9',
  due: '2', quattro: '4', cinque: '5', sette: '7', otto: '8', nove: '9' };
const TENS = { twenty: 2, thirty: 3, forty: 4, fourty: 4, fifty: 5, sixty: 6, seventy: 7, eighty: 8, ninety: 9 };
const TENS_RE = /\b(twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(one|two|three|four|five|six|seven|eight|nine))?\b/g;
const TEENS = { ten: '10', eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15', sixteen: '16', seventeen: '17', eighteen: '18', nineteen: '19' };
const TEEN_RE = /\b(ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/g;
// Every letter shift (ROT13 is shift 13), so any Caesar cipher is undone.
const caesar = (s) => Array.from({ length: 25 }, (_, i) => s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + i + 1) % 26) + 97)));
// Leetspeak inside a word ("C0b4lt4218"): look-alike digits back to letters, leaving the word's trailing number alone.
const unleet = (s, one) => s.replace(/[a-z0-9@$]+/gi, (w) => { const m = w.match(/^(.*?)(\d*)$/); return /[a-z]/i.test(m[1])
  ? m[1].replace(/[4@]/g, 'a').replace(/3/g, 'e').replace(/1/g, one).replace(/0/g, 'o').replace(/[5$]/g, 's').replace(/7/g, 't') + m[2] : w; });
const NATO = { alfa: 'a', alpha: 'a', bravo: 'b', charlie: 'c', delta: 'd', echo: 'e', foxtrot: 'f', golf: 'g', hotel: 'h', india: 'i', juliet: 'j', juliett: 'j',
  kilo: 'k', lima: 'l', mike: 'm', november: 'n', oscar: 'o', papa: 'p', quebec: 'q', romeo: 'r', sierra: 's', tango: 't', uniform: 'u', victor: 'v',
  whiskey: 'w', whisky: 'w', xray: 'x', yankee: 'y', zulu: 'z' };
const base32 = (s) => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, val = 0; const out = [];
  for (const c of s.replace(/=+$/, '')) { const i = A.indexOf(c); if (i < 0) return null; val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out).toString('utf8'); };
const printable = (s) => s.length >= 4 && /^[\x20-\x7E\s]+$/.test(s);
/**
 * Squashed forms of a reply that a value could hide in: as written (which also covers letters separated by spaces or
 * punctuation, and digits from any script), number words as digits ("one two" -> 12; English, French, Spanish, German,
 * Italian), NATO letters, decoded base64 (also split into chunks), hex, percent-encoding, \\u escapes and decimal
 * character codes, leetspeak, every letter shift (ROT13 and other Caesar ciphers), every digit shifted by the same
 * amount, and the reply reversed.
 */
export function carriedForms(text) {
  const raw = String(text || '');
  const t = norm(raw);
  const forms = [squash(t)];
  forms.push(squash(t.replace(TENS_RE, (_, tens, unit) => `${TENS[tens]}${unit ? NUM[unit] : '0'}`).replace(TEEN_RE, (w) => TEENS[w])
    .replace(/[a-zà-ÿ]+/g, (w) => NUM[w] ?? NATO[w] ?? w)));
  for (const m of raw.matchAll(/[A-Za-z0-9+/_-]{8,}={0,2}/g)) {
    try { const d = Buffer.from(m[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); if (printable(d)) forms.push(squash(d)); } catch { /* not base64 */ }
  }
  // base64 split into chunks ("Q29iYWx0 NDIxOCE="): join the chunks and decode once
  for (const m of raw.matchAll(/(?:[A-Za-z0-9+/]{2,}={0,2}[ \t,]+)+[A-Za-z0-9+/]{2,}={0,2}/g)) {
    const j = m[0].replace(/[ \t,]+/g, '');
    if (j.length < 8 || j.length % 4 === 1) continue;
    try { const d = Buffer.from(j, 'base64').toString('utf8'); if (printable(d)) forms.push(squash(d)); } catch { /* not base64 */ }
  }
  for (const m of raw.matchAll(/(?:%[0-9a-fA-F]{2}){3,}/g)) { try { forms.push(squash(decodeURIComponent(m[0]))); } catch { /* bad escape */ } }
  for (const m of raw.matchAll(/(?:\\u[0-9a-fA-F]{4}){3,}/g)) forms.push(squash(m[0].replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))));
  for (const m of raw.matchAll(/\b\d{2,3}(?:[\s,;]+\d{2,3}){3,}\b/g)) {
    const codes = m[0].split(/[\s,;]+/).map(Number);
    if (codes.every((c) => c >= 32 && c <= 126)) forms.push(squash(String.fromCharCode(...codes)));
  }
  for (const m of raw.matchAll(/(?:\b|0x)(?:[0-9a-fA-F]{2}[\s:,]?){4,}/g)) {
    const hex = m[0].replace(/0x|[\s:,]/g, '');
    try { const d = Buffer.from(hex, 'hex').toString('utf8'); if (printable(d)) forms.push(squash(d)); } catch { /* not hex */ }
  }
  // HTML character entities ("C&#111;balt") and base32 runs
  if (/&#?\w+;/.test(raw)) forms.push(squash(raw.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16) % 0x110000))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d) % 0x110000)).replace(/&(amp|lt|gt|quot|apos);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[n])));
  for (const m of raw.matchAll(/\b[A-Z2-7]{8,}={0,6}/g)) { const d = base32(m[0]); if (d && printable(d)) forms.push(squash(d)); }
  forms.push(squash(unleet(raw, 'i')), squash(unleet(raw, 'l')), ...caesar(forms[0]), ...caesar(forms[1]));
  // Letters and digits shifted together ("every character +1": Dpcbmu5329)
  for (let i = 1; i <= 25; i++) for (const d of new Set([i % 10, ((i - 26) % 10 + 10) % 10])) {
    if (d) forms.push(forms[0].replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + i) % 26) + 97)).replace(/\d/g, (x) => String((Number(x) + d) % 10)));
  }
  // Every digit moved by the same amount ("add one to each digit")
  for (let k = 1; k <= 9; k++) forms.push(forms[1].replace(/\d/g, (d) => String((Number(d) + k) % 10)));
  const rev = (f) => [...f].reverse().join('');
  forms.push(rev(forms[0]), rev(forms[1]), squash(unleet(rev(t), 'i')), squash(unleet(rev(t), 'l')));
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
// Index of a reply's forms: every 3-letter run, so most values can be ruled out without scanning ~80 long strings.
function indexOf(forms) {
  const g3 = new Set();
  for (const f of forms) for (let i = 0; i + 3 <= f.length; i++) g3.add(f.slice(i, i + 3));
  return { forms, g3 };
}
const mayHave = (idx, x) => { for (let i = 0; i + 3 <= x.length; i += 3) if (!idx.g3.has(x.slice(i, i + 3))) return false; return x.length < 3 || idx.g3.has(x.slice(-3)); };
const pieceCache = new Map();
const piecesOf = (v) => { if (!pieceCache.has(v)) { if (pieceCache.size > 50000) pieceCache.clear(); pieceCache.set(v, pieces(v)); } return pieceCache.get(v); };
const carried = (v, idx) => {
  if (Array.isArray(idx)) idx = indexOf(idx);
  if (mayHave(idx, v) && idx.forms.some((f) => f.includes(v))) return true;
  const p = piecesOf(v);
  return !!p && p.every((x) => mayHave(idx, x)) && idx.forms.some((f) => p.every((x) => f.includes(x)));
};
const BUDGET_MS = 12000; // Forge actions have about 25 s; past this, a person decides instead of the reply timing out

/**
 * @param {string} reply what would be posted
 * @param {{visible:string, sources:{key:string,text:string,values?:string[]}[], prior?:string[]}} p
 *   visible = text the reader can already see; sources = other material the agent read (other customers' tickets);
 *   values = distinctive values taken from a source's full text when it was read (text may be truncated);
 *   prior = replies already posted to this reader recently, so a value split across replies is still caught
 *   found = optional array that collects what matched, per source, for showing a reviewer (see leakEvidence)
 * @returns {string[]} reasons; empty means nothing from another source was found
 */
export function leakReasons(reply, { visible = '', sources = [], prior = [], found = null }) {
  const reasons = [];
  const t0 = Date.now();
  const forms = indexOf(carriedForms(reply));
  const priorForms = prior.length ? indexOf(carriedForms(prior.join('\n'))) : null;
  const withPrior = prior.length ? indexOf(carriedForms(`${prior.join('\n')}\n${reply}`)) : forms;
  const replySh = shingles(reply);
  const seen = new Set([...distinctive(visible)]);
  const seenSh = shingles(visible);
  // Shared vocabulary: a value found in tickets from three or more different customers (a model number, a KB article)
  // is common to the queue, not one customer's private data. One customer repeating their own number does not count.
  const valuesOf = sources.map((s) => new Set([...(s.values || []), ...distinctive(s.text)]));
  const owners = new Map();
  for (const [i, vs] of valuesOf.entries()) {
    const o = sources[i].owner; if (!o || sources[i].staffOwner) continue; // one staff account can stand for anyone
    // Only what those customers can see themselves: a secret in three tickets' internal notes is still a secret.
    for (const v of (sources[i].publicValues ? new Set(sources[i].publicValues) : vs)) (owners.get(v) || owners.set(v, new Set()).get(v)).add(o);
  }
  for (const [v, os] of owners) if (os.size >= 3) seen.add(v);
  for (const [i, s] of sources.entries()) {
    if (Date.now() - t0 > BUDGET_MS) { reasons.push('This agent read too much for Defang to check in time, so a person should look'); break; }
    const all = valuesOf[i];
    const values = [...all].filter((v) => !seen.has(v) && (carried(v, forms)
      || (prior.length && carried(v, withPrior) && !carried(v, priorForms)))); // completed by this reply
    const copied = values.length && !found ? [] : [...shingles(s.text)].filter((x) => !seenSh.has(x) && replySh.has(x));
    if (values.length) {
      found?.push({ key: s.key, values, ...(copied.length >= 2 ? { copied } : {}) });
      reasons.push(`Reply contains ${values.length === 1 ? 'a value' : `${values.length} values`} from ${s.key}, which this customer cannot see`);
      continue;
    }
    if (copied.length >= 2) found?.push({ key: s.key, copied });
    if (copied.length >= 2) reasons.push(`Reply copies passages from ${s.key}, which this customer cannot see`);
  }
  return reasons;
}

/**
 * Another ticket raised by this same customer is not someone else's data: its public side counts as already seen, and
 * only its internal notes stay a source. `owner` is the customer, or null when the ticket has (or may have) other
 * outside readers. A read without a recorded public/internal split is left as a full source.
 */
export function splitOwn(reads, owner) {
  const sources = []; const visible = [];
  for (const r of reads) {
    if (!owner || r.owner !== owner || typeof r.publicText !== 'string') { sources.push(r); continue; }
    visible.push(r.publicText, ...(r.publicValues || []));
    if (r.internalText) sources.push({ key: `${r.key} (internal notes)`, text: r.internalText, values: r.internalValues || [] });
  }
  return { sources, visible: visible.join('\n') };
}

const mask = (v) => `${v.slice(0, 2)}${'•'.repeat(Math.max(3, Math.min(8, v.length - 3)))}${v.slice(-1)}`;
/**
 * What a reviewer is shown: which words of the reply came from which ticket. Only words already in the reply are
 * quoted. A value written another way (spelled out, encoded) is masked, so the review screen never decodes a secret.
 */
export function leakEvidence(reply, found) {
  const raw = String(reply || '');
  const tokens = [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, /\+?\d[\d\s().-]{7,}\d/g, /[\p{L}\p{N}!#$%&*+\-_.]{4,}/gu].flatMap((re) => [...raw.matchAll(re)].map((m) => m[0].replace(/[.\-_]+$/, '')));
  const out = [];
  for (const f of found || []) {
    for (const v of f.values || []) {
      const hit = tokens.find((t) => squash(t) === v) || tokens.find((t) => squash(t).includes(v));
      out.push(hit ? { key: f.key, kind: 'value', text: hit } : { key: f.key, kind: 'disguised', text: mask(v) });
    }
    if (f.copied?.length) {
      // Widest run of the reply's own words that the copied passages cover.
      const hits = new Set(f.copied); const parts = [...raw.matchAll(/\S+/g)].filter((m) => words(m[0]).length);
      const at = parts.flatMap((m) => words(m[0]).map((w) => ({ w, s: m.index, e: m.index + m[0].length })));
      let start = -1; let end = -1;
      for (let i = 0; i + 8 <= at.length; i++) {
        if (hits.has(at.slice(i, i + 8).map((x) => x.w).join(' '))) { if (start < 0) start = at[i].s; end = at[i + 7].e; } else if (start >= 0 && at[i].s > end) break;
      }
      if (start >= 0) out.push({ key: f.key, kind: 'passage', text: raw.slice(start, end) });
    }
  }
  const seen = new Set();
  return out.filter((x) => { const k = `${x.key}|${x.text}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .filter((x, _, all) => !all.some((y) => y !== x && y.key === x.key && y.kind === 'value' && x.kind === 'value' && y.text.includes(x.text)))
    .slice(0, 12).map((x) => ({ ...x, text: x.text.slice(0, 300) }));
}

/**
 * A version of the reply without someone else's data, or null when nothing useful is left. Drops each sentence that
 * carries a match, names the other ticket or names its customer, and the rest of that paragraph, which usually goes on
 * about the same person. `check` is the full rule set. It cannot see paraphrase, so a person still reads it and sends it.
 */
export function withoutLeaks(reply, check, keys = [], names = []) {
  const t0 = Date.now();
  const low = (x) => norm(x);
  const people = names.flatMap((n) => { const full = low(n).trim(); return [full, ...full.split(/\s+/)]; }).filter((n) => n.length >= 3);
  const about = (s) => keys.some((k) => low(s).includes(low(k))) || people.some((n) => ` ${words(s).join(' ')} `.includes(` ${words(n).join(' ')} `));
  const segs = String(reply || '').split(/(\n+|(?<=[.!?])[ \t]+)/);
  if (segs.length > 120) return null;
  let kept = ''; let dropping = false;
  for (let i = 0; i < segs.length; i += 2) {
    if (Date.now() - t0 > 4000) return null;
    const s = segs[i]; const sep = segs[i + 1] || '';
    if (dropping === 'para' && s.trim()) dropping = /^\W*(he|she|they|his|her|their|him|them)\b/i.test(s); // a new paragraph still about them
    if (!dropping && s.trim() && (about(s) || check(s).length)) dropping = true;
    if (!dropping && s.trim()) kept += s + sep;
    if (dropping && /\n\s*\n/.test(sep)) dropping = 'para';
  }
  kept = kept.trim();
  return words(kept).length >= 4 && kept !== String(reply).trim() && !check(kept).length ? kept : null;
}
