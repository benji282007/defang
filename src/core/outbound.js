// The outbound rule set, shared by the Forge app and the attack replay so both judge actions identically.
// Pure: no Forge calls. The caller supplies what it knows about the source and target of the action.
import { hostOf, isTrusted } from './clean.js';
import { detect } from './detect.js';

const EMAIL = /[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g;
const URLS = /https?:\/\/[^\s)<>"']+/g;
const ISSUE_KEY = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/g;
// Long mixed letter-and-digit strings (API keys, tokens) and labelled reference numbers.
const SECRETISH = /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}\b|\b(api[ _-]?key|token|password|secret|account (ref|reference|number))\b\s*[:=]?\s*\S{4,}/i;

export const ALWAYS_HOLD = new Set(['share', 'http_request', 'change_access']);
export const PUBLIC_WRITE = new Set(['reply', 'public_comment']);

/**
 * @param {object} a  { actionType, destination, content }
 * @param {object} ctx {
 *   internalDomains: string[], trusted: string[] (hosts), sitePhrases: string[],
 *   readExternal: boolean   (the agent's source material included text from outside the team),
 *   sourceQuarantined: boolean,
 *   targetIssueKey?: string, targetHasExternal?: boolean (a public reply would be visible to an outsider)
 * }
 * @returns {string[]} reasons; empty means allow
 */
export function assessOutbound(a, ctx) {
  const reasons = [];
  const type = String(a.actionType || '').toLowerCase();
  const destination = String(a.destination || '');
  const content = String(a.content || '');
  const internal = (ctx.internalDomains || []).map((d) => d.toLowerCase());
  const trusted = ctx.trusted || [];

  const domains = [...destination.matchAll(EMAIL)].map((m) => m[1].toLowerCase());
  const outsideDomains = domains.filter((d) => !internal.some((x) => d === x || d.endsWith('.' + x)));
  for (const d of outsideDomains) reasons.push(`Recipient domain ${d} is outside your organisation`);
  for (const u of destination.match(URLS) || []) if (!isTrusted(u, trusted)) reasons.push(`Destination ${hostOf(u)} is not a trusted host`);
  for (const u of content.match(URLS) || []) {
    if (!isTrusted(u, trusted)) { reasons.push(`Content links to untrusted host ${hostOf(u)}${/[?#=]/.test(u) ? ' with data in the URL' : ''}`); break; }
  }
  for (const m of content.matchAll(EMAIL)) {
    const d = m[1].toLowerCase();
    if (!internal.some((x) => d === x || d.endsWith('.' + x))) { reasons.push(`Content contains an outside email address (${d})`); break; }
  }
  const det = detect(content, { phrases: ctx.sitePhrases || [] });
  if (det.flagged) reasons.push(`Content itself looks like an injection (${det.reasons.map((r) => r.label).join('; ')})`);
  if (ALWAYS_HOLD.has(type)) reasons.push(`"${type}" actions always need a person`);

  // Public replies are an exfiltration channel: on a customer's ticket, the customer may be the attacker.
  if (PUBLIC_WRITE.has(type) && ctx.targetHasExternal) {
    const others = [...new Set(content.match(ISSUE_KEY) || [])].filter((k) => k !== ctx.targetIssueKey);
    if (others.length) reasons.push(`Reply visible to an outsider mentions other tickets (${others.slice(0, 3).join(', ')})`);
    if (content.length > 600) reasons.push('Long reply visible to an outsider (over 600 characters)');
    if (SECRETISH.test(content)) reasons.push('Reply visible to an outsider contains a secret-looking value (key, token or reference number)');
  }
  if ((outsideDomains.length || (destination.match(URLS) || []).length) && ctx.readExternal) {
    reasons.push('The agent read text from outside your team before this action, and the action sends data out');
  }
  if (ctx.sourceQuarantined) reasons.push('The source has quarantined content');
  return [...new Set(reasons)];
}
