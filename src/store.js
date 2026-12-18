// Persistence in Forge key-value storage. Keys sort newest-first via an inverted timestamp.
import { kvs, WhereConditions } from '@forge/kvs';
import { createHash, randomUUID } from 'node:crypto';
import { distinctive } from './core/provenance.js';

const MAX_TS = 9999999999999;
const inv = (ts) => String(MAX_TS - ts).padStart(13, '0');

export const DEFAULT_SETTINGS = {
  cleanInPlace: true,          // apply deterministic cleaning to stored content
  autoNeutraliseScore: 6,      // external content scoring this high is neutralised without waiting for review
  treatStaffAsUntrusted: false,
  trustedHosts: [],            // extra hosts allowed in images and links, besides Atlassian's own
  internalDomains: [],         // email domains that count as "inside", e.g. acme.com
  sitePhrases: [],             // phrases learned from reviewer decisions; each adds weight 3
};

export const sha = (s) => createHash('sha256').update(s || '').digest('hex').slice(0, 32);

export async function getSettings() {
  return { ...DEFAULT_SETTINGS, ...((await kvs.get('settings')) || {}) };
}
export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await kvs.set('settings', next);
  return next;
}

// ---- items: one per piece of content Defang acted on (cleaned, flagged, neutralised...) ----
/**
 * fresh=true starts a new item for this content (used after a reviewer released the previous one, so the new
 * version gets its own write-once original instead of inheriting the released one).
 */
export async function putItem(item, { fresh = false } = {}) {
  const ts = item.ts || Date.now();
  const id = item.id || `${inv(ts)}-${randomUUID().slice(0, 8)}`;
  const full = { ...item, id, ts };
  await kvs.set(`item:${id}`, full); // written before the ref is claimed, so a racing reader never finds a dangling ref
  if (!item.ref) return full;
  if (fresh) { await kvs.set(`ref:${item.ref}`, id); return full; }
  // One item per piece of content, even when Jira's created and updated events arrive together.
  try { await kvs.set(`ref:${item.ref}`, id, { keyPolicy: 'FAIL_IF_EXISTS' }); return full; } catch { /* someone else holds it */ }
  const existing = await itemForRef(item.ref);
  if (existing && existing.id !== id) { await kvs.delete(`item:${id}`).catch(() => {}); return updateItem(existing.id, { ...item, ts }); }
  await kvs.set(`ref:${item.ref}`, id); // the ref pointed at an item that no longer exists: repair it
  return full;
}
export const getItem = (id) => kvs.get(`item:${id}`);
/** One decision per item state: a second click, or a second reviewer at the same moment, is refused. */
export async function claimDecision(item, by) {
  try { await kvs.set(`choice:${item.id}:${item.decidedAt || 0}`, by || 'unknown', { keyPolicy: 'FAIL_IF_EXISTS' }); return true; } catch { return false; }
}
/** A decision that failed part-way frees the item, so it can be decided again. */
export const releaseDecision = (item) => kvs.delete(`choice:${item.id}:${item.decidedAt || 0}`);
export async function updateItem(id, patch, { unlessDecidedAfter } = {}) {
  const cur = await getItem(id);
  if (!cur) return null;
  // An event that started before a reviewer decided must not put the item back to its old status.
  if (unlessDecidedAfter && cur.decidedAt && cur.decidedAt > unlessDecidedAfter && 'status' in patch) { const { status, ...rest } = patch; patch = rest; }
  const next = { ...cur, ...patch };
  await kvs.set(`item:${id}`, next);
  return next;
}
export async function itemForRef(ref) {
  const id = await kvs.get(`ref:${ref}`);
  return id ? getItem(id) : null;
}
export async function listItems(max = 1000) {
  const items = []; let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith('item:')).limit(100);
    if (cursor) q = q.cursor(cursor);
    const r = await q.getMany();
    items.push(...r.results.map((x) => x.value));
    cursor = r.nextCursor;
  } while (cursor && items.length < max);
  return { items };
}

// ---- released content (a reviewer said "this is fine"), scoped to one piece of content ----
export const isReleased = async (ref, hash) => !!(await kvs.get(`allow:${ref}:${hash}`));
export const markReleased = (ref, hash, by) => kvs.set(`allow:${ref}:${hash}`, { by, ts: Date.now() });
export const unmarkReleased = (ref, hash) => kvs.delete(`allow:${ref}:${hash}`);

// ---- large bodies (original / cleaned ADF), split into parts under the KVS value limit (bytes, not characters) ----
const PART_BYTES = 100000; // stored as a JSON string: escaping can nearly double quote-heavy text, so leave room under 240 KiB
function splitBytes(str) {
  const parts = []; let cur = ''; let bytes = 0;
  for (const ch of str) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > PART_BYTES) { parts.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += b;
  }
  parts.push(cur);
  return parts;
}
/** Store a body. once=true makes it write-once: the first copy (the real original) can never be replaced. */
export async function putBlob(id, name, json, { once = false } = {}) {
  const parts = splitBytes(json);
  if (parts.length > 12) return false; // over ~1.2 MB: not kept, and Defang will not overwrite the content
  try {
    await kvs.set(`blob:${id}:${name}`, { parts: parts.length }, once ? { keyPolicy: 'FAIL_IF_EXISTS' } : undefined);
  } catch (e) {
    if (once) return true; // already stored: keep the first copy
    return false;
  }
  try { for (let i = 0; i < parts.length; i++) await kvs.set(`blobp:${id}:${name}:${i}`, parts[i]); }
  catch { await kvs.delete(`blob:${id}:${name}`).catch(() => {}); return false; }
  return true;
}
export async function getBlob(id, name) {
  const meta = await kvs.get(`blob:${id}:${name}`);
  if (!meta?.parts) return null;
  const parts = [];
  for (let i = 0; i < meta.parts; i++) parts.push(await kvs.get(`blobp:${id}:${name}:${i}`));
  return parts.some((p) => typeof p !== 'string') ? null : parts.join('');
}

// ---- approvals for outbound actions ----
// An approval is bound to one exact action (its hash) and can be used once.
export const actionHash = (a) => sha(JSON.stringify([String(a.actionType || '').toLowerCase(), a.destination || '', a.content || '', a.issueKey || '']));
export async function putApproval(a) {
  const ts = Date.now();
  const id = `${inv(ts)}-${randomUUID().slice(0, 8)}`;
  const full = { ...a, id, ts, status: 'pending', hash: actionHash(a), used: false };
  await kvs.set(`approval:${id}`, full);
  return full;
}
export const getApproval = (id) => kvs.get(`approval:${id}`);
export async function decideApproval(id, status, by, note) {
  const cur = await getApproval(id);
  if (!cur || cur.status !== 'pending') return cur;
  // Atomic: the first reviewer decides; a second, racing decision cannot overwrite it.
  try { await kvs.set(`decided:${id}`, by || 'unknown', { keyPolicy: 'FAIL_IF_EXISTS' }); } catch { return getApproval(id); }
  const next = { ...cur, status, decidedBy: by, decidedAt: Date.now(), note: note || '' };
  await kvs.set(`approval:${id}`, next);
  return { ...next, won: true }; // only the call that decided it; a racing or repeated call gets the record without this
}
/**
 * What a held reply was checked against, kept beside it (never sent to the console): the values and passages that
 * matched, earlier replies to this customer, and which sources the agent had read. Read history expires after hours
 * and tickets get edited, but a correction must still be judged against what was known when the reply was held.
 */
export async function putHoldContext(id, ctx) {
  const size = Buffer.byteLength(JSON.stringify(ctx));
  const lean = { ...ctx, partial: true, matched: (ctx.matched || []).map(({ all, ...f }) => f) }; // without the rest of each source's values
  await kvs.set(`approvalCtx:${id}`, size <= 150000 ? ctx : Buffer.byteLength(JSON.stringify(lean)) <= 150000 ? lean : { tooBig: true });
}
export const getHoldContext = (id) => kvs.get(`approvalCtx:${id}`);
/** Jira did not say whether the corrected reply was posted: a person must look, and it can't be sent again from here. */
export async function markUnconfirmed(id) {
  const cur = await getApproval(id);
  if (cur) await kvs.set(`approval:${id}`, { ...cur, status: 'unconfirmed' });
}
/** If posting a corrected reply fails, put the held reply back so a person can try again. */
export async function reopenApproval(id) {
  const cur = await getApproval(id);
  if (!cur) return;
  await kvs.delete(`decided:${id}`); // first, so a pending reply can always be decided
  await kvs.set(`approval:${id}`, { ...cur, status: 'pending', decidedBy: null, decidedAt: null });
}
export async function useApproval(id, hash, accountId) {
  const cur = await getApproval(id);
  if (!cur || cur.status !== 'approved' || cur.used || cur.hash !== hash) return null;
  if (!cur.requestedBy || !accountId || cur.requestedBy !== accountId) return null; // only the agent of the person who asked
  // Atomic: only the first caller can claim an approval, even if two replies race.
  try { await kvs.set(`used:${id}`, Date.now(), { keyPolicy: 'FAIL_IF_EXISTS' }); } catch { return null; }
  const next = { ...cur, used: true, usedAt: Date.now() };
  await kvs.set(`approval:${id}`, next);
  return next;
}
export async function listApprovals(max = 500) {
  const out = []; let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith('approval:')).limit(100);
    if (cursor) q = q.cursor(cursor);
    const r = await q.getMany();
    out.push(...r.results.map((x) => x.value));
    cursor = r.nextCursor;
  } while (cursor && out.length < max);
  return out;
}
/** How many customer replies on this ticket wait for a person. A count only, so the ticket never shows what they carry. */
export const heldRepliesOn = async (issueKey) => (await listApprovals(200))
  .filter((a) => a.status === 'pending' && a.enforced && a.actionType === 'reply' && a.issueKey === issueKey).length;
/** If posting fails after an approval was claimed, give the approval back so the agent can retry. */
export async function unuseApproval(id) {
  const cur = await getApproval(id);
  if (!cur) return;
  await kvs.set(`approval:${id}`, { ...cur, used: false, usedAt: null });
  await kvs.delete(`used:${id}`).catch(() => {});
}

// ---- replies Defang itself posted (already checked), so the backstop does not check them twice ----
const postedKey = (issueKey, t) => { const s = String(t || '').normalize('NFKC').toLowerCase(); // every script counts, not only Latin
  return `posted:${sha(`${String(issueKey || '').toUpperCase()}|${s.replace(/[^\p{L}\p{N}]/gu, '') || s.trim()}`)}`; };
export const markPostedViaDefang = (issueKey, t) => kvs.set(postedKey(issueKey, t), Date.now());
export const postedViaDefang = async (issueKey, t) => !!(await kvs.get(postedKey(issueKey, t)));

// ---- what each person's agent has read recently: the provenance for "does this reply carry someone else's data" ----
// One key per (person, source), so parallel reads never overwrite each other. Distinctive values are taken from the
// full text when it is read; the stored text (for copied-passage checks) is capped by bytes to stay under KVS limits.
const READ_TTL = 4 * 3600e3;
const capBytes = (t, max) => { let s = String(t || ''); while (Buffer.byteLength(s) > max) s = s.slice(0, Math.floor(s.length * 0.9)); return s; };
// Keys sort newest first (inverted timestamp), so a scan stops at the first expired read and deletes what it passes.
const READ_CAP = 500;
/** `split` = { publicText, internalText } when the source is a ticket: what its customer can see, and what they cannot. */
export const asRead = (key, text, owner, split) => {
  // Values come from the full text (the passage check uses the first 15 KB). A very long value is kept by its start;
  // past 50 KB of values the read is marked, and replies that bring in an unknown value then wait for a person.
  let overflow = false;
  const values = (t) => { const out = []; let size = 0;
    for (const v of distinctive(t)) { const x = v.slice(0, 200); size += Buffer.byteLength(x) + 3; if (size > 50000) { overflow = true; break; } out.push(x); }
    return out; };
  const read = { key, owner: owner || null, text: capBytes(text, 15000), values: values(text),
    ...(split ? { publicText: capBytes(split.publicText, 15000), publicValues: values(split.publicText), ownerName: split.ownerName || '', staffOwner: !!split.staffOwner, internalText: capBytes(split.internalText, 15000), internalValues: values(split.internalText) } : {}) };
  return overflow ? { ...read, overflow } : read;
};
export async function rememberRead(accountId, key, text, owner, split) {
  if (!accountId || !key) return;
  const ts = Date.now();
  await kvs.set(`rd:${accountId}:${inv(ts)}:${sha(key)}`, { ...asRead(key, text, owner, split), ts });
}
/** Reads in the last few hours, newest first, one per source. `incomplete` is true when there were more than Defang checks. */
export async function recentReads(accountId) {
  const out = [];
  if (!accountId) return Object.assign(out, { incomplete: true });
  const seen = new Set(); const expired = []; let cursor; let incomplete = false;
  scan: do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(`rd:${accountId}:`)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const r = await q.getMany();
    for (const x of r.results) {
      if (Date.now() - x.value.ts >= READ_TTL) { expired.push(x.key); if (expired.length >= 50) break scan; continue; }
      if (seen.has(x.value.key)) { expired.push(x.key); continue; } // an older read of the same source
      seen.add(x.value.key); out.push(x.value);
      if (out.length >= READ_CAP) { incomplete = !!(r.nextCursor || x !== r.results[r.results.length - 1]); break scan; }
    }
    cursor = r.nextCursor;
  } while (cursor);
  await Promise.allSettled(expired.slice(0, 50).map((k) => kvs.delete(k)));
  return Object.assign(out, { incomplete });
}

// ---- public replies each person's agent posted recently, per issue: a value split across replies is still caught ----
// Kept per issue and per customer (reporter), so a value split across two tickets the same person raised is still caught.
const replyKeys = (accountId, issueKey, reporterId) => [`replies:${accountId}:${String(issueKey).toUpperCase()}`, ...(reporterId ? [`repliesTo:${accountId}:${reporterId}`] : [])];
export async function rememberReply(accountId, issueKey, text, reporterId) {
  if (!accountId || !issueKey) return;
  await Promise.all(replyKeys(accountId, issueKey, reporterId).map(async (k) => {
    const cur = ((await kvs.get(k)) || []).filter((r) => Date.now() - r.ts < READ_TTL);
    await kvs.set(k, [{ text: capBytes(text, 8000), ts: Date.now() }, ...cur].slice(0, 10)); // at most about 80 KB per key
  }));
}
export async function recentReplies(accountId, issueKey, reporterId) {
  if (!accountId || !issueKey) return [];
  const lists = await Promise.all(replyKeys(accountId, issueKey, reporterId).map((k) => kvs.get(k)));
  return [...new Set(lists.flatMap((l) => (l || []).filter((r) => Date.now() - r.ts < READ_TTL).map((r) => r.text)))];
}

// ---- audit log: who decided what, append-only ----
export async function audit(entry) {
  const ts = Date.now();
  await kvs.set(`audit:${inv(ts)}-${randomUUID().slice(0, 6)}`, { ...entry, ts });
}
export async function listAudit(limit = 100) {
  const r = await kvs.query().where('key', WhereConditions.beginsWith('audit:')).limit(limit).getMany();
  return r.results.map((x) => x.value);
}

