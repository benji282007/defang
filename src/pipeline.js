// What Defang does when content arrives: clean in place, score, and quarantine if it looks like an attack.
import { kvs } from '@forge/kvs';
import { cleanAdf, cleanText, adfDetectText, DEFAULT_TRUSTED } from './core/clean.js';
import { detect } from './core/detect.js';
import * as A from './atlassian.js';
import { getSettings, saveSettings, putItem, itemForRef, getItem, updateItem, isReleased, markReleased, unmarkReleased, sha, audit, putBlob, getBlob, recentReads, postedViaDefang, recentReplies } from './store.js';
import { adfToText } from './core/clean.js';
import { leakReasons, splitOwn } from './core/provenance.js';

/** Your team = licensed Jira users. Customers, guests, apps and unlicensed accounts are outside. */
export async function trustOf(user, settings) {
  if (settings?.treatStaffAsUntrusted || !user) return 'external';
  if (user.accountType && user.accountType !== 'atlassian') return 'external';
  const lic = await A.isLicensed(user.accountId);
  return lic === null ? 'unknown' : lic ? 'internal' : 'external'; // unknown: read as outside text, but never auto-removed
}

/** Hosts Defang never disarms: Atlassian's CDNs, this site's own host, and the admin's extra hosts. */
export async function trustedHosts(settings) {
  let site = await kvs.get('site:host');
  if (!site) {
    try { site = new URL((await A.siteInfo()).baseUrl).hostname; await kvs.set('site:host', site); } catch { site = null; }
  }
  return [...DEFAULT_TRUSTED, ...(site ? [site] : []), ...(settings.trustedHosts || [])];
}

const fingerprint = (adf) => sha(adfDetectText(adf));

// An attacker can make thousands of tiny edits; keep the item small by merging changes of the same kind.
export function compactChanges(changes) {
  const by = new Map();
  for (const ch of changes) {
    const k = ch.type || ch.detail;
    const cur = by.get(k);
    if (cur) cur.count = (cur.count || 1) + 1; else by.set(k, { ...ch, detail: String(ch.detail || '').slice(0, 300) });
  }
  return [...by.values()].slice(0, 50).map((ch) => (ch.count > 1 ? { ...ch, detail: `${ch.detail} (and ${ch.count - 1} more like it)` } : ch));
}

export const NOTICE_MARK = 'Removed by Defang.';
// The notice never quotes the detector's reasons, so it can never flag itself.
export function noticeAdf(item) {
  return {
    type: 'doc', version: 1, content: [{
      type: 'panel', attrs: { panelType: 'warning' }, content: [
        { type: 'paragraph', content: [
          { type: 'text', text: `${NOTICE_MARK} `, marks: [{ type: 'strong' }] },
          { type: 'text', text: 'This text contained hidden or embedded instructions aimed at AI agents. ' },
          { type: 'text', text: `A reviewer can see the original in the Defang console and restore the request. Ref ${item.id}.` },
        ] },
      ],
    }],
  };
}

/**
 * Process one piece of content.
 * @param {object} c { ref, product, kind, location, title, url, author, trust, adf, apply(adf) }
 */
export async function processContent(c) {
  const settings = await getSettings();
  const detectText = adfDetectText(c.adf);
  const hash = sha(detectText);
  if ((await kvs.get(`seen:${c.ref}`)) === hash) return { skipped: 'unchanged' };
  if (await isReleased(c.ref, hash)) { await kvs.set(`seen:${c.ref}`, hash); return { skipped: 'released' }; }
  // Skip Defang's own notice, but only the exact notice Defang wrote: quoting its wording does not skip the scan.
  const noticeRef = /Ref (\d{13}-[0-9a-f]{8})\./.exec(detectText)?.[1];
  if (noticeRef && detectText.includes(NOTICE_MARK)) {
    const own = await getItem(noticeRef);
    if (own && own.ref === c.ref && fingerprint(noticeAdf(own)) === hash) { await kvs.set(`seen:${c.ref}`, hash); return { skipped: 'defang notice' }; }
  }

  const { doc, changes: rawChanges } = cleanAdf(c.adf, { trusted: await trustedHosts(settings) });
  const changes = compactChanges(rawChanges);
  const det = detect(detectText, { phrases: settings.sitePhrases });
  if (!changes.length && !det.flagged) { await kvs.set(`seen:${c.ref}`, hash); return { clean: true }; }

  let status = det.flagged ? 'pending' : 'cleaned';
  let finalAdf = doc;
  const auto = det.flagged && c.trust === 'external' && det.score >= settings.autoNeutraliseScore;

  const base = {
    ref: c.ref, product: c.product, kind: c.kind, location: c.location, title: c.title, url: c.url,
    author: c.author, trust: c.trust, restricted: !!c.restricted, score: det.score, reasons: det.reasons, changes,
    excerpt: detectText.slice(0, 600), status,
  };
  const t0 = Date.now();
  const prev = await itemForRef(c.ref);
  // A released item that changes again starts a new item, so the reviewer sees (and can restore) this version.
  const item = prev && prev.status !== 'released'
    ? await updateItem(prev.id, { ...base, ts: Date.now() }, { unlessDecidedAfter: t0 })
    : await putItem(base, { fresh: !!prev });
  // The first copy of the original is write-once, so evidence can never be replaced by a later version.
  const restorable = await putBlob(item.id, 'original', JSON.stringify(c.adf), { once: true });
  await putBlob(item.id, 'cleaned', JSON.stringify(doc));

  // Never overwrite content Defang could not keep a full copy of.
  if (auto && restorable) { finalAdf = noticeAdf(item); status = 'neutralised'; }
  if (restorable && ((changes.length && settings.cleanInPlace) || status === 'neutralised')) {
    try {
      await c.apply(finalAdf);
      await kvs.set(`seen:${c.ref}`, fingerprint(finalAdf));
    } catch (e) {
      status = det.flagged ? 'pending' : 'clean_failed';
      await updateItem(item.id, { error: String(e.message || e).slice(0, 300) });
    }
  } else {
    await kvs.set(`seen:${c.ref}`, hash);
  }
  await updateItem(item.id, { status, restorable, autoNeutralised: status === 'neutralised' }, { unlessDecidedAfter: t0 });
  await audit({ action: status === 'neutralised' ? 'auto_neutralise' : changes.length ? 'clean' : 'flag', itemId: item.id, ref: c.ref,
    by: 'Defang', detail: [...changes.map((x) => x.detail), ...det.reasons.map((r) => r.label)].join('; ').slice(0, 500) });
  return { itemId: item.id, status, changes: changes.length, score: det.score };
}

// ---------- Jira ----------
export async function handleJiraEvent(event) {
  const issueKey = event.issue?.key;
  if (!issueKey) return;
  const settings = await getSettings();
  const site = (await A.getServerInfo().catch(() => null))?.baseUrl || '';
  const out = [];
  if (event.comment?.id) {
    const cm = await A.getComment(issueKey, event.comment.id);
    out.push(await processContent({
      ref: `jira:comment:${cm.id}`, product: 'jira', kind: 'comment', location: issueKey,
      title: `Comment on ${issueKey}`, url: `${site}/browse/${issueKey}?focusedCommentId=${cm.id}`,
      author: { id: cm.author?.accountId, name: cm.author?.displayName, type: cm.author?.accountType },
      trust: await trustOf(cm.author, settings), adf: cm.body, restricted: !!cm.visibility || cm.jsdPublic === false,
      apply: (adf) => A.updateComment(issueKey, cm.id, adf, cm.visibility), // keep restricted comments restricted
    }));
    out.push(await backstopReply(cm, issueKey, settings, site));
  }
  // Issue edits that do not touch the description (status, assignee, ...) need no work.
  const descriptionChanged = event.eventType === 'avi:jira:created:issue'
    || (event.changelog?.items || []).some((i) => ['description', 'summary'].includes(String(i.field || i.fieldId).toLowerCase()))
    || !event.changelog;
  if (!event.comment?.id && descriptionChanged) {
    const issue = await A.getIssue(issueKey);
    const reporter = issue.fields.reporter || issue.fields.creator;
    // The summary is plain text: hidden characters are removed in place. Agents reading through Defang also score it.
    const summary = issue.fields.summary || '';
    const sc = cleanText(summary, { trusted: await trustedHosts(settings) });
    if (sc.changes.some((x) => x.type === 'invisible_chars' || x.type === 'hidden_text')) {
      try {
        await A.updateSummary(issueKey, sc.text.trim().slice(0, 255) || issueKey);
        out.push({ summary: 'cleaned' });
        await audit({ action: 'clean', ref: `jira:summary:${issue.id}`, by: 'Defang', detail: `${issueKey} summary: ${sc.changes.map((x) => x.detail).join('; ')}`.slice(0, 500) });
      } catch { out.push({ summary: 'clean failed' }); }
    }
    if (issue.fields.description) {
      out.push(await processContent({
        ref: `jira:description:${issue.id}`, product: 'jira', kind: 'description', location: issueKey,
        title: `${issueKey}: ${issue.fields.summary}`, url: `${site}/browse/${issueKey}`,
        author: { id: reporter?.accountId, name: reporter?.displayName, type: reporter?.accountType },
        trust: await trustOf(reporter, settings), adf: issue.fields.description, restricted: !!issue.fields.security,
        apply: (adf) => A.updateDescription(issueKey, adf),
      }));
    }
  }
  return out;
}

/**
 * Backstop for customer replies posted with tools other than Defang's (Atlassian's own MCP server, other Rovo actions,
 * a person pasting an agent's answer). If the author's agent read other tickets through Defang recently and the public
 * reply carries their data, Defang makes the comment internal and queues it for review. The customer's notification
 * email may already have gone; the portal copy is contained.
 */
export async function backstopReply(cm, issueKey, settings, site = '') {
  if (event_isPrivate(cm) || !cm.author?.accountId) return { backstop: 'not public' };
  // Staff, and app or bot accounts (an agent posting through its own integration), are checked; customers are not.
  if (cm.author.accountType !== 'app' && (await trustOf(cm.author, settings)) !== 'internal') return { backstop: 'not staff' };
  const text = adfToText(cm.body);
  if (await postedViaDefang(issueKey, text)) return { backstop: 'posted by Defang' };
  const history = (await recentReads(cm.author.accountId)).filter((r) => r.key !== issueKey && r.key !== `${issueKey} (title)`);
  if (!history.length) return { backstop: 'no recent reads' };
  const issue = await A.getIssue(issueKey);
  if (!customerFacing(issue)) return { backstop: 'not a service project' };
  const reporter = issue.fields.reporter || issue.fields.creator;
  const got = await A.getComments(issueKey);
  const all = got?.comments || [];
  const others = all.filter((c) => c.id !== cm.id);
  const comments = others.filter((c) => !event_isPrivate(c));
  const customer = await soleCustomer(reporter, comments, settings, (got?.total || 0) - all.length);
  const own = splitOwn(await confirmOwn(history, customer), customer);
  const reads = own.sources;
  const visible = [issueKey, own.visible, issue.fields.summary || '', issue.fields.description ? adfToText(issue.fields.description) : '', ...comments.map((c) => adfToText(c.body))].join('\n');
  // This ticket's internal notes are hidden from its customer too.
  const internal = others.filter(event_isPrivate).map((c) => adfToText(c.body)).join('\n');
  const sources = internal.trim() ? [...reads, { key: `${issueKey} (internal notes)`, text: internal }] : reads;
  const reasons = leakReasons(text, { visible, sources, prior: (await recentReplies(cm.author.accountId, issueKey, reporter?.accountId)).filter((t) => t !== text) });
  if (!reasons.length) return { backstop: 'ok' };
  await A.setCommentInternal(cm.id, true);
  const item = await putItem({
    ref: `jira:reply:${cm.id}`, product: 'jira', kind: 'reply', location: issueKey, title: `Reply on ${issueKey} made internal`,
    url: `${site}/browse/${issueKey}?focusedCommentId=${cm.id}`, author: { id: cm.author.accountId, name: cm.author.displayName },
    trust: 'internal', score: 0, reasons: reasons.map((r) => ({ name: 'provenance', label: r })), changes: [],
    excerpt: text.slice(0, 600), status: 'pending',
  });
  await putBlob(item.id, 'original', JSON.stringify(cm.body), { once: true });
  await audit({ action: 'reply_contained', itemId: item.id, ref: item.ref, by: 'Defang', detail: `${issueKey}: ${reasons.join('; ')}`.slice(0, 500) });
  return { backstop: 'contained', itemId: item.id };
}
/**
 * The account of the one customer who reads this ticket, or null. Null for tickets staff raised (one staff account can
 * stand for many customers), for tickets where anyone else from outside, or anyone unknown, has commented publicly, and
 * when some comments were not read, since another outsider may be among them.
 */
export async function soleCustomer(reporter, publicComments, settings, skipped = 0) {
  if (skipped > 0 || !reporter?.accountId || reporter.accountType === 'app' || settings?.treatStaffAsUntrusted || (await trustOf(reporter, settings)) !== 'external') return null;
  const people = new Map(publicComments.map((c) => [c.author?.accountId || '', c.author]));
  people.delete(reporter.accountId);
  for (const [id, u] of people) if (!id || (u.accountType !== 'app' && (await trustOf(u, settings)) !== 'internal')) return null;
  return reporter.accountId;
}
/**
 * Before a ticket counts as the customer's own, check who it belongs to now: its reporter may have been corrected since
 * the agent read it. Anything that can't be confirmed (or past the first ten) is treated as someone else's.
 */
export async function confirmOwn(reads, customer, as) {
  if (!customer) return reads;
  const keyOf = (r) => r.key.replace(/ \(title\)$/, '');
  const keys = [...new Set(reads.filter((r) => r.owner === customer).map(keyOf))].slice(0, 10);
  const now = new Map(await Promise.all(keys.map(async (k) => {
    try { const f = (await A.getIssue(k, as)).fields; return [k, (f.reporter || f.creator)?.accountId || null]; } catch { return [k, null]; }
  })));
  return reads.map((r) => (r.owner === customer && now.get(keyOf(r)) !== customer ? { ...r, owner: null } : r));
}
/** Can a customer see public comments here? Yes on service projects whoever raised the ticket, and when the type is unknown. */
export const customerFacing = (issue) => [undefined, 'service_desk'].includes(issue.fields.project?.projectTypeKey);
const event_isPrivate = (cm) => !!cm.visibility || cm.jsdPublic === false;

// ---------- Confluence ----------
// Confluence staff may hold only a Confluence licence, so any Atlassian account counts as staff here;
// anonymous and app authors are outside.
export async function confluenceTrust(accountId, settings) {
  if (settings.treatStaffAsUntrusted || !accountId) return 'external';
  const type = await A.accountTypeOf(accountId);
  return type === null ? 'unknown' : type === 'atlassian' ? 'internal' : 'external';
}
export async function handleConfluenceEvent(event) {
  const settings = await getSettings();
  const content = event.content;
  if (!content?.id) return;
  if (content.type === 'comment') {
    let inline = false;
    let cm = await A.getFooterComment(content.id).catch(() => null);
    if (!cm) { cm = await A.getInlineComment(content.id).catch(() => null); inline = !!cm; }
    if (!cm) return;
    const adf = JSON.parse(cm.body?.atlas_doc_format?.value || '{"type":"doc","content":[]}');
    return processContent({
      ref: `confluence:${inline ? 'inline' : 'comment'}:${cm.id}`, product: 'confluence', kind: 'comment', location: cm.pageId,
      title: inline ? 'Confluence inline comment' : 'Confluence comment', url: cm._links?.webui || '',
      author: { id: cm.version?.authorId, name: content.history?.createdBy?.displayName },
      trust: await confluenceTrust(cm.version?.authorId, settings), adf,
      apply: (next) => (inline ? A.updateInlineComment(cm, next) : A.updateFooterComment(cm, next)),
    });
  }
  const page = await A.getPage(content.id);
  const adf = JSON.parse(page.body?.atlas_doc_format?.value || '{"type":"doc","content":[]}');
  const authorId = page.version?.authorId || page.authorId;
  return processContent({
    ref: `confluence:page:${page.id}`, product: 'confluence', kind: 'page', location: page.spaceId,
    title: page.title, url: page._links?.webui || '',
    author: { id: authorId, name: content.history?.createdBy?.displayName },
    trust: await confluenceTrust(authorId, settings), adf,
    apply: (next) => A.updatePage(page, next, 'Cleaned by Defang'),
  });
}

// ---------- reviewer decisions ----------
export async function applyDecision(item, decision, by, { learnPhrase, mayLearn } = {}) {
  const [product, kind, id] = item.ref.split(':');
  const issueKey = item.location;
  const originalJson = await getBlob(item.id, 'original');
  const cleanedJson = (await getBlob(item.id, 'cleaned')) || originalJson;
  const write = async (adf) => {
    if (product === 'jira' && kind === 'comment') {
      const cur = await A.getComment(issueKey, id).catch(() => null); // keep a restricted comment restricted
      return A.updateComment(issueKey, id, adf, cur?.visibility);
    }
    if (product === 'jira' && kind === 'description') return A.updateDescription(issueKey, adf);
    if (product === 'confluence' && kind === 'page') return A.updatePage(await A.getPage(id), adf, `Defang: ${decision}`);
    if (product === 'confluence' && kind === 'comment') return A.updateFooterComment(await A.getFooterComment(id), adf);
    if (product === 'confluence' && kind === 'inline') return A.updateInlineComment(await A.getInlineComment(id), adf);
  };
  // What is there now, as ADF. Throws if it cannot be read, so a restore never goes ahead blind.
  const EMPTY = { type: 'doc', version: 1, content: [] };
  const current = async () => {
    const unreadable = () => { throw new Error('Defang could not read the current version to check it has not been edited. Try again in a minute.'); };
    const parse = (x) => (x ? JSON.parse(x.body?.atlas_doc_format?.value || 'null') || EMPTY : unreadable());
    if (product === 'jira' && kind === 'comment') { const c = await A.getComment(issueKey, id).catch(unreadable); return c?.body || EMPTY; }
    if (product === 'jira' && kind === 'description') { const i = await A.getIssue(issueKey).catch(unreadable); return i?.fields?.description || EMPTY; }
    if (product === 'confluence' && kind === 'page') return parse(await A.getPage(id).catch(unreadable));
    if (product === 'confluence' && kind === 'comment') return parse(await A.getFooterComment(id).catch(unreadable));
    if (product === 'confluence' && kind === 'inline') return parse(await A.getInlineComment(id).catch(unreadable));
    return null;
  };
  const putBack = async (json) => {
    if (!json) throw new Error('Defang did not keep a full copy of this content (it was too large), so it cannot be restored.');
    const adf = JSON.parse(json);
    // Never overwrite someone's later edit: the content must still be one of the versions Defang knows about.
    const now = await current();
    if (now) { // null only for kinds Defang does not restore in place
      const known = new Set([originalJson, cleanedJson].filter(Boolean).map((j) => fingerprint(JSON.parse(j))));
      known.add(fingerprint(noticeAdf(item)));
      if (!known.has(fingerprint(now))) {
        throw new Error('This was edited after Defang held it, so restoring would overwrite that edit. Open it, check the change, and remove or keep the attack by hand.');
      }
    }
    // Record first: the update event Defang's own write triggers must already see this text as released.
    const prevSeen = await kvs.get(`seen:${item.ref}`);
    await markReleased(item.ref, fingerprint(adf), by); // trust this exact text, in this place only
    await kvs.set(`seen:${item.ref}`, fingerprint(adf));
    try { await write(adf); } catch (e) {
      // The write failed: take the trust back, so the attack text cannot later be put back by hand and skipped.
      await Promise.allSettled([unmarkReleased(item.ref, fingerprint(adf)), prevSeen ? kvs.set(`seen:${item.ref}`, prevSeen) : kvs.delete(`seen:${item.ref}`)]);
      throw e;
    }
  };
  let status = item.status;
  if (kind === 'reply') { // a staff reply Defang made internal: release makes it public again
    if (decision === 'release' || decision === 'restore_original') { await A.setCommentInternal(id, false); status = 'released'; }
    else if (decision === 'delete') { await A.deleteComment(issueKey, id); status = 'deleted'; }
    else status = 'neutralised'; // stays internal
    const next = await updateItem(item.id, { status, decidedBy: by, decidedAt: Date.now() });
    await audit({ action: decision, itemId: item.id, ref: item.ref, by, detail: `${item.title}: ${status === 'released' ? 'made public again' : status === 'deleted' ? 'deleted' : 'kept internal'}` });
    return next;
  }
  if (decision === 'release') { await putBack(cleanedJson); status = 'released'; }
  else if (decision === 'restore_original') { await putBack(originalJson); status = 'released'; }
  else if (decision === 'neutralise') {
    const notice = noticeAdf(item);
    await write(notice);
    await kvs.set(`seen:${item.ref}`, fingerprint(notice));
    status = 'neutralised';
  } else if (decision === 'delete') {
    if (product === 'jira' && kind === 'comment') await A.deleteComment(issueKey, id);
    else if (product === 'confluence' && kind === 'comment') await A.deleteFooterComment(id);
    else { const notice = noticeAdf(item); await write(notice); await kvs.set(`seen:${item.ref}`, fingerprint(notice)); }
    status = kind === 'comment' ? 'deleted' : 'neutralised';
  }
  let learned = null;
  const phrase = String(learnPhrase || '').trim();
  if (phrase.length >= 8 && mayLearn && decision !== 'release' && decision !== 'restore_original') {
    const s = await getSettings();
    await saveSettings({ sitePhrases: [...new Set([...(s.sitePhrases || []), phrase])].slice(-200) });
    learned = phrase;
  }
  const next = await updateItem(item.id, { status, decidedBy: by, decidedAt: Date.now(), learned });
  await audit({ action: decision, itemId: item.id, ref: item.ref, by,
    detail: `${item.title}: ${{ release: 'marked safe; cleaned copy restored', neutralise: 'attack removed, warning left in place', delete: 'content deleted', restore_original: 'original restored' }[decision]}${learned ? `. Learned phrase "${learned}"` : ''}` });
  return next;
}
