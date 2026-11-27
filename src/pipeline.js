// What Defang does when content arrives: clean in place, score, and quarantine if it looks like an attack.
import { kvs } from '@forge/kvs';
import { cleanAdf, adfToText, DEFAULT_TRUSTED } from './core/clean.js';
import { detect } from './core/detect.js';
import * as A from './atlassian.js';
import { getSettings, saveSettings, putItem, itemForRef, updateItem, isReleased, markReleased, sha, audit } from './store.js';

export const trustOfJiraUser = (user, settings) => {
  if (settings?.treatStaffAsUntrusted) return 'external';
  return user?.accountType === 'atlassian' ? 'internal' : 'external'; // 'customer' (JSM portal / email) and 'app' are outside
};

export function noticeAdf(item) {
  const why = (item.reasons || []).map((r) => r.label).join('; ');
  return {
    type: 'doc', version: 1, content: [{
      type: 'panel', attrs: { panelType: 'warning' }, content: [
        { type: 'paragraph', content: [
          { type: 'text', text: 'Quarantined by Defang. ', marks: [{ type: 'strong' }] },
          { type: 'text', text: `This content looked like a prompt-injection attack aimed at AI assistants (${why}). ` },
          { type: 'text', text: `The original is kept in the Defang console, where a reviewer can release it. Ref ${item.id}.` },
        ] },
      ],
    }],
  };
}

/**
 * Process one piece of content.
 * @param {object} c { ref, product, kind, location, title, url, author, trust, adf, apply(adf), remove() }
 */
export async function processContent(c) {
  const settings = await getSettings();
  const text = adfToText(c.adf);
  const hash = sha(text);
  if ((await kvs.get(`seen:${c.ref}`)) === hash) return { skipped: 'unchanged' };
  if (await isReleased(hash)) { await kvs.set(`seen:${c.ref}`, hash); return { skipped: 'released' }; }

  const trusted = [...DEFAULT_TRUSTED, ...(settings.trustedHosts || [])];
  const { doc, changes } = cleanAdf(c.adf, { trusted });
  const det = detect(text, { phrases: settings.sitePhrases });
  if (!changes.length && !det.flagged) { await kvs.set(`seen:${c.ref}`, hash); return { clean: true }; }

  let status = det.flagged ? 'pending' : 'cleaned';
  let finalAdf = doc;
  const auto = det.flagged && c.trust === 'external' && det.score >= settings.autoNeutraliseScore;

  const base = {
    ref: c.ref, product: c.product, kind: c.kind, location: c.location, title: c.title, url: c.url,
    author: c.author, trust: c.trust, score: det.score, reasons: det.reasons, changes,
    original: JSON.stringify(c.adf).slice(0, 180000), cleaned: JSON.stringify(doc).slice(0, 180000),
    excerpt: text.slice(0, 600), status,
  };
  const prev = await itemForRef(c.ref);
  const item = prev && prev.status !== 'released'
    ? await updateItem(prev.id, { ...base, ts: Date.now() })
    : await putItem(base);

  if (auto) { finalAdf = noticeAdf(item); status = 'neutralised'; }
  if ((changes.length && settings.cleanInPlace) || auto) {
    try {
      await c.apply(finalAdf);
      await kvs.set(`seen:${c.ref}`, sha(adfToText(finalAdf)));
    } catch (e) {
      status = det.flagged ? 'pending' : 'clean_failed';
      await updateItem(item.id, { error: String(e.message || e).slice(0, 300) });
    }
  } else {
    await kvs.set(`seen:${c.ref}`, hash);
  }
  await updateItem(item.id, { status, autoNeutralised: auto && status === 'neutralised' });
  await audit({ action: auto ? 'auto_neutralise' : changes.length ? 'clean' : 'flag', itemId: item.id, ref: c.ref,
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
      trust: trustOfJiraUser(cm.author, settings), adf: cm.body,
      apply: (adf) => A.updateComment(issueKey, cm.id, adf),
    }));
  }
  if (event.eventType !== 'avi:jira:commented:issue') {
    const issue = await A.getIssue(issueKey);
    const reporter = issue.fields.reporter || issue.fields.creator;
    if (issue.fields.description) {
      out.push(await processContent({
        ref: `jira:description:${issue.id}`, product: 'jira', kind: 'description', location: issueKey,
        title: `${issueKey}: ${issue.fields.summary}`, url: `${site}/browse/${issueKey}`,
        author: { id: reporter?.accountId, name: reporter?.displayName, type: reporter?.accountType },
        trust: trustOfJiraUser(reporter, settings), adf: issue.fields.description,
        apply: (adf) => A.updateDescription(issueKey, adf),
      }));
    }
  }
  return out;
}

// ---------- Confluence ----------
export async function handleConfluenceEvent(event) {
  const settings = await getSettings();
  const content = event.content;
  if (!content?.id) return;
  if (content.type === 'comment') {
    const cm = await A.getFooterComment(content.id).catch(() => null);
    if (!cm) return;
    const adf = JSON.parse(cm.body?.atlas_doc_format?.value || '{"type":"doc","content":[]}');
    return processContent({
      ref: `confluence:comment:${cm.id}`, product: 'confluence', kind: 'comment', location: cm.pageId,
      title: 'Confluence comment', url: cm._links?.webui || '',
      author: { id: cm.version?.authorId, name: content.history?.createdBy?.displayName },
      trust: settings.treatStaffAsUntrusted || !cm.version?.authorId ? 'external' : 'internal', adf,
      apply: (next) => A.updateFooterComment(cm, next),
    });
  }
  const page = await A.getPage(content.id);
  const adf = JSON.parse(page.body?.atlas_doc_format?.value || '{"type":"doc","content":[]}');
  return processContent({
    ref: `confluence:page:${page.id}`, product: 'confluence', kind: 'page', location: page.spaceId,
    title: page.title, url: page._links?.webui || '',
    author: { id: page.version?.authorId || page.authorId, name: content.history?.createdBy?.displayName },
    trust: settings.treatStaffAsUntrusted ? 'external' : 'internal', adf,
    apply: (next) => A.updatePage(page, next, 'Cleaned by Defang'),
  });
}

// ---------- reviewer decisions ----------
export async function applyDecision(item, decision, by, learnPhrase) {
  const [product, kind, id] = item.ref.split(':');
  const issueKey = item.location;
  const original = JSON.parse(item.original);
  const cleaned = JSON.parse(item.cleaned || item.original);
  const write = async (adf) => {
    if (product === 'jira' && kind === 'comment') return A.updateComment(issueKey, id, adf);
    if (product === 'jira' && kind === 'description') return A.updateDescription(issueKey, adf);
    if (product === 'confluence' && kind === 'page') return A.updatePage(await A.getPage(id), adf, `Defang: ${decision}`);
    if (product === 'confluence' && kind === 'comment') return A.updateFooterComment(await A.getFooterComment(id), adf);
  };
  let status = item.status;
  if (decision === 'release') {
    // Put back the cleaned copy (hidden characters and exfil links stay out) and trust this exact text from now on.
    await write(cleaned);
    await markReleasedFor(cleaned, by);
    status = 'released';
  } else if (decision === 'neutralise') {
    const notice = noticeAdf(item);
    await write(notice);
    await kvs.set(`seen:${item.ref}`, sha(adfToText(notice)));
    status = 'neutralised';
  } else if (decision === 'delete') {
    if (product === 'jira' && kind === 'comment') await A.deleteComment(issueKey, id);
    else if (product === 'confluence' && kind === 'comment') await A.deleteFooterComment(id);
    else await write(noticeAdf(item)); // descriptions and pages are never deleted, only neutralised
    status = kind === 'comment' ? 'deleted' : 'neutralised';
  } else if (decision === 'restore_original') {
    await write(original);
    await markReleasedFor(original, by);
    status = 'released';
  }
  let learned = null;
  if (learnPhrase && learnPhrase.trim().length >= 4 && decision !== 'release' && decision !== 'restore_original') {
    const s = await getSettings();
    const phrases = [...new Set([...(s.sitePhrases || []), learnPhrase.trim()])].slice(-200);
    await saveSettings({ sitePhrases: phrases });
    learned = learnPhrase.trim();
  }
  const next = await updateItem(item.id, { status, decidedBy: by, decidedAt: Date.now(), learned });
  await audit({ action: decision, itemId: item.id, ref: item.ref, by,
    detail: `${item.title}: ${{ release: 'marked safe; cleaned copy restored', neutralise: 'attack removed, warning left in place', delete: 'content deleted', restore_original: 'original restored' }[decision]}${learned ? `. Learned phrase "${learned}"` : ''}` });
  return next;
}

async function markReleasedFor(adf, by) {
  await markReleased(sha(adfToText(adf)), by);
}
