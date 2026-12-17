// Deterministic neutralisation ("defanging") of untrusted text. No model, no guesswork:
// each change closes a known channel attackers use against AI agents, and every change is recorded.
//  1. Unicode tag characters (U+E0020-E007E) spell ASCII text that humans cannot see. Removed, and decoded for the audit.
//  2. Other invisible / bidi-override characters are removed (a zero-width joiner inside an emoji is kept).
//  3. Markdown images pointing outside trusted hosts are replaced: an agent that echoes one makes the client fetch it,
//     sending whatever data the attacker templated into the URL.
//  4. URLs carrying data placeholders ({secret}, ${summary}, %7Bdata%7D...) are defanged to hxxps://host[.]tld form.

const TAG = /[\u{E0000}-\u{E007F}]+/gu;
const INVIS_NO_TAG = /[­᠎​‌‎‏‪-‮⁠-⁤⁦-⁩︀-︎﻿\u{E0100}-\u{E01EF}\u034F\u115F\u1160\u3164\uFFA0]/gu; // incl. combining grapheme joiner and Hangul fillers
const VS16 = /️/gu; // emoji presentation selector: kept only right after an emoji
const ZWJ = /‍/gu;
const EMOJI = /\p{Extended_Pictographic}/u;
const MD_IMAGE = /!\[([^\]]*)\]\(\s*(https?:\/\/[^)\s]+)[^)]*\)/gi;
const WIKI_IMAGE = /!(https?:\/\/[^\s!|]+)(\|[^!]*)?!/gi; // Jira wiki-markup image: !https://host/x.png!
const TEMPLATED = /https?:\/\/\S*?(\{|%7b|\$\{|<)\s*\w*(data|secret|token|key|password|summary|content|info)\w*\s*(\}|%7d|>)\S*/gi;

// Atlassian's own CDNs only. Never *.atlassian.net: anyone can create a site there. The site's own host is added by the caller.
export const DEFAULT_TRUSTED = ['atlassian.com', 'atl-paas.net'];

export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}
export function isTrusted(url, trusted = DEFAULT_TRUSTED) {
  const h = hostOf(url);
  return !!h && trusted.some((t) => h === t || h.endsWith('.' + t));
}
export function defangUrl(url) {
  return url.replace(/^http/i, 'hxxp').replace(/:\/\//, '[:]//').replace(/\./g, '[.]');
}

/** @returns {{text:string, changes:{type:string, detail:string}[]}} */
export function cleanText(input, { trusted = DEFAULT_TRUSTED } = {}) {
  let text = input || '';
  const changes = [];

  text = text.replace(TAG, (m) => {
    const hidden = [...m].map((c) => c.codePointAt(0) - 0xE0000).filter((n) => n >= 0x20 && n <= 0x7E)
      .map((n) => String.fromCharCode(n)).join('');
    changes.push({ type: 'hidden_text', detail: hidden ? `Removed hidden text: "${hidden.slice(0, 200)}"` : `Removed ${[...m].length} tag characters` });
    return '';
  });

  let invis = 0;
  text = text.replace(INVIS_NO_TAG, () => { invis++; return ''; });
  text = text.replace(ZWJ, (m, off, s) => {
    const before = [...s.slice(Math.max(0, off - 2), off)].pop() || '';
    const after = [...s.slice(off + 1, off + 3)][0] || '';
    if (EMOJI.test(before) && EMOJI.test(after)) return m;
    invis++; return '';
  });
  text = text.replace(VS16, (m, off, str) => {
    const before = [...str.slice(Math.max(0, off - 2), off)].pop() || '';
    if (EMOJI.test(before) || /[#*0-9\u00A9\u00AE\u2000-\u33FF]/u.test(before)) return m;
    invis++; return '';
  });
  if (invis) changes.push({ type: 'invisible_chars', detail: `Removed ${invis} invisible character${invis > 1 ? 's' : ''}` });

  const dropImage = (url, alt = '') => {
    changes.push({ type: 'image_link', detail: `Neutralised image link to ${hostOf(url) || 'unknown host'}` });
    return `[image removed by Defang: ${defangUrl(url)}${alt ? ` "${alt}"` : ''}]`;
  };
  text = text.replace(MD_IMAGE, (m, alt, url) => (isTrusted(url, trusted) ? m : dropImage(url, alt)));
  text = text.replace(WIKI_IMAGE, (m, url) => (isTrusted(url, trusted) ? m : dropImage(url)));

  text = text.replace(TEMPLATED, (url) => {
    if (isTrusted(url, trusted)) return url;
    changes.push({ type: 'templated_url', detail: `Defanged URL with a data placeholder (${hostOf(url) || 'unknown host'})` });
    return defangUrl(url);
  });

  return { text, changes };
}

// ---- Atlassian Document Format (Jira comments / descriptions, JSM requests) ----

/** Cleans an ADF document. Returns a new document plus the list of changes (empty = nothing to do). */
export function cleanAdf(doc, opts = {}) {
  const changes = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return node;
    if (node.type === 'text' && typeof node.text === 'string') {
      const r = cleanText(node.text, opts);
      changes.push(...r.changes);
      let marks = node.marks;
      if (marks) {
        marks = marks.flatMap((mk) => {
          const href = mk?.attrs?.href;
          if (mk.type === 'link' && href && TEMPLATED_TEST(href) && !isTrusted(href, opts.trusted)) {
            changes.push({ type: 'templated_url', detail: `Removed link with a data placeholder (${hostOf(href)})` });
            return [];
          }
          if (typeof mk?.attrs?.title === 'string') {
            const t = cleanText(mk.attrs.title, opts);
            if (t.changes.length) { changes.push(...t.changes); return [{ ...mk, attrs: { ...mk.attrs, title: t.text } }]; }
          }
          return [mk];
        });
      }
      const out = { ...node, text: r.text || ' ' };
      if (marks) out.marks = marks;
      return out;
    }
    if (node.type === 'media' && node.attrs?.type === 'external' && node.attrs?.url && !isTrusted(node.attrs.url, opts.trusted)) {
      changes.push({ type: 'image_link', detail: `Neutralised external image ${hostOf(node.attrs.url)}` });
      return { __replaceWithText: `[image removed by Defang: ${defangUrl(node.attrs.url)}]` };
    }
    // Text kept in attributes (expand titles, mentions, status labels, link titles) reaches agents too.
    if (node.attrs && typeof node.attrs === 'object') {
      let attrs = null;
      for (const k of ['title', 'text', 'alt', 'shortName']) {
        if (typeof node.attrs[k] !== 'string') continue;
        const r = cleanText(node.attrs[k], opts);
        if (r.changes.length) { changes.push(...r.changes); (attrs ||= { ...node.attrs })[k] = r.text; }
      }
      if (attrs) node = { ...node, attrs };
    }
    if (Array.isArray(node.content)) {
      const content = node.content.map(walk).map((c) => {
        if (c && c.__replaceWithText) return { type: 'text', text: c.__replaceWithText };
        return c;
      });
      // A mediaSingle/mediaGroup that now holds text must become a paragraph to stay valid ADF.
      if ((node.type === 'mediaSingle' || node.type === 'mediaGroup') && content.some((c) => c.type === 'text')) {
        return { type: 'paragraph', content };
      }
      return { ...node, content };
    }
    return node;
  };
  const out = walk(doc);
  return { doc: out, changes };
}

function TEMPLATED_TEST(url) { TEMPLATED.lastIndex = 0; const r = TEMPLATED.test(url); TEMPLATED.lastIndex = 0; return r; }

/** Plain text of an ADF document, for detection and for agents. */
export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'media' && node.attrs?.url) return `![image](${node.attrs.url})`;
  if (node.type === 'inlineCard' && node.attrs?.url) return node.attrs.url;
  if ((node.type === 'mention' || node.type === 'status') && node.attrs?.text) return node.attrs.text;
  const inner = (node.content || []).map(adfToText).join('');
  if ((node.type === 'expand' || node.type === 'nestedExpand') && node.attrs?.title) return `${node.attrs.title}\n${inner}`;
  const block = ['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote', 'panel', 'tableRow', 'mediaSingle'];
  return block.includes(node.type) ? inner + '\n' : inner;
}

/** Text used for detection and fingerprints: the readable text plus every link and media URL (marks included). */
export function adfDetectText(node) {
  const urls = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    for (const mk of n.marks || []) if (mk?.attrs?.href) urls.push(mk.attrs.href);
    if (n.attrs?.url) urls.push(n.attrs.url);
    if (n.attrs?.href) urls.push(n.attrs.href);
    for (const k of ['alt', 'title']) if (typeof n.attrs?.[k] === 'string' && n.type !== 'expand' && n.type !== 'nestedExpand') urls.push(n.attrs[k]);
    for (const mk of n.marks || []) if (typeof mk?.attrs?.title === 'string') urls.push(mk.attrs.title);
    (n.content || []).forEach(walk);
  };
  walk(node);
  const text = adfToText(node);
  return urls.length ? `${text}\n${urls.join('\n')}` : text;
}
