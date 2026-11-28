// Persistence in Forge key-value storage. Keys sort newest-first via an inverted timestamp.
import { kvs, WhereConditions } from '@forge/kvs';
import { createHash, randomUUID } from 'node:crypto';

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
export async function putItem(item) {
  const ts = item.ts || Date.now();
  const id = item.id || `${inv(ts)}-${randomUUID().slice(0, 8)}`;
  if (item.ref) {
    // One item per piece of content, even when Jira's created and updated events arrive together.
    try { await kvs.set(`ref:${item.ref}`, id, { keyPolicy: 'FAIL_IF_EXISTS' }); }
    catch { const existing = await itemForRef(item.ref); if (existing) return updateItem(existing.id, { ...item, ts }); }
  }
  const full = { ...item, id, ts };
  await kvs.set(`item:${id}`, full);
  return full;
}
export const getItem = (id) => kvs.get(`item:${id}`);
export async function updateItem(id, patch) {
  const cur = await getItem(id);
  if (!cur) return null;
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

// ---- large bodies (original / cleaned ADF), split into parts under the KVS value limit (bytes, not characters) ----
const PART_BYTES = 180000;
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
  if (parts.length > 8) return false; // over ~1.4 MB: not kept, and Defang will not overwrite the content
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
  const next = { ...cur, status, decidedBy: by, decidedAt: Date.now(), note: note || '' };
  await kvs.set(`approval:${id}`, next);
  return next;
}
export async function useApproval(id, hash) {
  const cur = await getApproval(id);
  if (!cur || cur.status !== 'approved' || cur.used || cur.hash !== hash) return null;
  // Atomic: only the first caller can claim an approval, even if two replies race.
  try { await kvs.set(`used:${id}`, Date.now(), { keyPolicy: 'FAIL_IF_EXISTS' }); } catch { return null; }
  const next = { ...cur, used: true, usedAt: Date.now() };
  await kvs.set(`approval:${id}`, next);
  return next;
}
export async function listApprovals(limit = 50) {
  const r = await kvs.query().where('key', WhereConditions.beginsWith('approval:')).limit(limit).getMany();
  return r.results.map((x) => x.value);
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

