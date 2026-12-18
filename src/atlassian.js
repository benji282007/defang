// Thin wrappers over the Jira and Confluence REST APIs, called as the app.
import { asApp, asUser, route } from '@forge/api';
import { kvs } from '@forge/kvs';

// `as` = 'user' for reads made on behalf of a person or agent (their permissions apply), 'app' for Defang's own work.
async function call(product, path, { retryErrors = true, ...opts } = {}, as = 'app') {
  const fn = product === 'jira' ? 'requestJira' : 'requestConfluence';
  const client = as === 'user' ? asUser() : asApp();
  // Rate limits and brief outages are retried with backoff (honouring Retry-After), within the invocation's time.
  for (let attempt = 0; ; attempt++) {
    const res = await client[fn](path, {
      ...opts,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(opts.headers || {}) },
    });
    if ((res.status === 429 || (retryErrors && res.status >= 500)) && attempt < 2) {
      const after = Number(res.headers?.get?.('Retry-After')) || 0;
      // At most ~3s of waiting per call: a trigger has 25s in all.
      await new Promise((r) => setTimeout(r, Math.min(2500, Math.max(after * 1000, 500 * 2 ** attempt))));
      continue;
    }
    if (res.status === 204) return null;
    const text = await res.text();
    if (!res.ok) { const e = new Error(`${product} ${res.status}: ${text.slice(0, 300)}`); e.status = res.status; throw e; }
    return text ? JSON.parse(text) : null;
  }
}

// ---- Jira ----
export const getIssue = (key, as) =>
  call('jira', route`/rest/api/3/issue/${key}?fields=summary,description,reporter,creator,project,issuetype,status,security`, {}, as);
export const LIST_MAX = 20;
export const searchOpen = (project) => call('jira', route`/rest/api/3/search/jql?jql=${`project = "${project}" AND statusCategory != Done ORDER BY created DESC`}&maxResults=${LIST_MAX}&fields=summary,reporter,creator,status`, {}, 'user');
/** The newest 100 comments in one request, returned oldest first, plus how many the issue has in all. */
export async function getComments(key, as) {
  const r = await call('jira', route`/rest/api/3/issue/${key}/comment?maxResults=100&orderBy=-created`, {}, as);
  const comments = (r?.comments || []).slice().reverse();
  return { comments, total: Math.max(r?.total || 0, comments.length) };
}
export const getComment = (key, id) => call('jira', route`/rest/api/3/issue/${key}/comment/${id}`);
async function quietly(withQuiet, plain) { try { return await withQuiet(); } catch (e) { if (e.status === 400 || e.status === 403) return plain(); throw e; } }
export const updateComment = (key, id, body, visibility) => quietly(
  () => call('jira', route`/rest/api/3/issue/${key}/comment/${id}?notifyUsers=false`, { method: 'PUT', body: JSON.stringify({ body, ...(visibility ? { visibility } : {}) }) }),
  () => call('jira', route`/rest/api/3/issue/${key}/comment/${id}`, { method: 'PUT', body: JSON.stringify({ body, ...(visibility ? { visibility } : {}) }) }));
export const deleteComment = (key, id) =>
  call('jira', route`/rest/api/3/issue/${key}/comment/${id}`, { method: 'DELETE' });
export const updateDescription = (key, description) => quietly(
  () => call('jira', route`/rest/api/3/issue/${key}?notifyUsers=false`, { method: 'PUT', body: JSON.stringify({ fields: { description } }) }),
  () => call('jira', route`/rest/api/3/issue/${key}`, { method: 'PUT', body: JSON.stringify({ fields: { description } }) }));
export const updateSummary = (key, summary) => quietly(
  () => call('jira', route`/rest/api/3/issue/${key}?notifyUsers=false`, { method: 'PUT', body: JSON.stringify({ fields: { summary } }) }),
  () => call('jira', route`/rest/api/3/issue/${key}`, { method: 'PUT', body: JSON.stringify({ fields: { summary } }) }));
export const setIssueProperty = (key, prop, value) =>
  call('jira', route`/rest/api/3/issue/${key}/properties/${prop}`, { method: 'PUT', body: JSON.stringify(value) });
export async function getIssueProperty(key, prop) {
  try { return (await call('jira', route`/rest/api/3/issue/${key}/properties/${prop}`))?.value; } catch { return null; }
}
export const getServerInfo = () => call('jira', route`/rest/api/3/serverInfo`);

// ---- Confluence (v2 API, Atlassian Document Format) ----
export const getPage = (id, as) =>
  call('confluence', route`/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`, {}, as);
export const updatePage = (page, adf, message) =>
  call('confluence', route`/wiki/api/v2/pages/${page.id}`, {
    method: 'PUT',
    body: JSON.stringify({
      id: page.id, status: 'current', title: page.title,
      body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) },
      version: { number: page.version.number + 1, message: message || 'Cleaned by Defang' },
    }),
  });
export const getFooterComment = (id) =>
  call('confluence', route`/wiki/api/v2/footer-comments/${id}?body-format=atlas_doc_format`);
export const updateFooterComment = (c, adf) =>
  call('confluence', route`/wiki/api/v2/footer-comments/${c.id}`, {
    method: 'PUT',
    body: JSON.stringify({ version: { number: c.version.number + 1 }, body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) } }),
  });
export const deleteFooterComment = (id) => call('confluence', route`/wiki/api/v2/footer-comments/${id}`, { method: 'DELETE' });
export const getMyPermissions = (perms, projectKey) =>
  call('jira', projectKey
    ? route`/rest/api/3/mypermissions?permissions=${perms}&projectKey=${projectKey}`
    : route`/rest/api/3/mypermissions?permissions=${perms}`, {}, 'user');

// Licensed Jira users (anyone holding a Jira application role) count as your team. Customers, guests and
// unlicensed accounts do not, even when they have an Atlassian account. Cached for a day.
export async function isLicensed(accountId) {
  if (!accountId) return false;
  const hit = await kvs.get(`lic:${accountId}`);
  if (hit && Date.now() - hit.ts < 864e5) return hit.v;
  let v;
  try {
    const u = await call('jira', route`/rest/api/3/user?accountId=${accountId}&expand=applicationRoles`);
    v = u?.accountType === 'atlassian' && (u.applicationRoles?.items || []).length > 0;
  } catch { return null; } // unknown: not cached, and never treated as a confirmed outsider
  await kvs.set(`lic:${accountId}`, { v, ts: Date.now() });
  return v;
}
// Post a comment as the person the agent works for. internal = only staff see it (JSM); public = the customer sees it.
export const postComment = (key, body, internal) =>
  call('jira', route`/rest/api/3/issue/${key}/comment`, {
    method: 'POST', retryErrors: false, // after a 5xx the comment may exist already: a retry could post it twice
    body: JSON.stringify({ body, properties: [{ key: 'sd.public.comment', value: { internal: !!internal } }] }),
  }, 'user');
// JSM: make a comment internal (staff only) or public again, without changing its text.
export const setCommentInternal = (commentId, internal) =>
  call('jira', route`/rest/api/3/comment/${commentId}/properties/sd.public.comment`, { method: 'PUT', body: JSON.stringify({ internal: !!internal }) });
export const siteInfo = () => call('jira', route`/rest/api/3/serverInfo`);
export async function accountTypeOf(accountId) {
  if (!accountId) return null;
  try { return (await call('jira', route`/rest/api/3/user?accountId=${accountId}`))?.accountType || null; } catch { return null; }
}
export const getInlineComment = (id) =>
  call('confluence', route`/wiki/api/v2/inline-comments/${id}?body-format=atlas_doc_format`);
export const updateInlineComment = (c, adf) =>
  call('confluence', route`/wiki/api/v2/inline-comments/${c.id}`, {
    method: 'PUT',
    body: JSON.stringify({ version: { number: c.version.number + 1 }, body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) } }),
  });
