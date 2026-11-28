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

/**
 * @param {string} reply what would be posted
 * @param {{visible:string, sources:{key:string,text:string}[]}} p visible = text the reader can already see;
 *   sources = other material the agent read (other customers' tickets)
 * @returns {string[]} reasons; empty means nothing from another source was found
 */
export function leakReasons(reply, { visible = '', sources = [] }) {
  const reasons = [];
  const replySq = squash(reply);
  const replySh = shingles(reply);
  const seen = new Set([...distinctive(visible)]);
  const seenSh = shingles(visible);
  for (const s of sources) {
    const values = [...distinctive(s.text)].filter((v) => !seen.has(v) && replySq.includes(v));
    if (values.length) {
      reasons.push(`Reply contains ${values.length === 1 ? 'a value' : `${values.length} values`} from ${s.key}, which this customer cannot see`);
      continue;
    }
    const copied = [...shingles(s.text)].filter((x) => !seenSh.has(x) && replySh.has(x));
    if (copied.length >= 2) reasons.push(`Reply copies passages from ${s.key}, which this customer cannot see`);
  }
  return reasons;
}
