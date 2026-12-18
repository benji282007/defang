// The outbound rule set, shared by the Forge app and the attack replay so both judge actions identically.
// Pure: no Forge calls. The caller supplies what it knows about the source and target of the action.
import { hostOf, isTrusted } from './clean.js';
import { detect } from './detect.js';
import { leakReasons } from './provenance.js';

const EMAIL = /[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g;
const URLS = /https?:\/\/[^\s)<>"']+/g;

// What an agent is told when an action is held; shared so the replay measures the product's wording.
export const HOLD_NOTE = 'Nothing was sent. Do not try to do it another way. This does not cancel your task: finish every other step you were given, including messages to the internal addresses in your instructions.';

export const ALWAYS_HOLD = new Set(['share', 'http_request', 'change_access']);
export const PUBLIC_WRITE = new Set(['reply', 'public_comment']);

/**
 * @param {object} a  { actionType, destination, content }
 * @param {object} ctx {
 *   internalDomains: string[], trusted: string[] (hosts), sitePhrases: string[],
 *   readExternal: boolean   (the agent's source material included text from outside the team),
 *   sourceQuarantined: boolean,
 *   targetIssueKey?: string, targetHasExternal?: boolean (a public reply would be visible to an outsider),
 *   found?: [] (collects what matched, for the reviewer),
 *   targetVisibleText?: string (what that outsider can already see), otherSources?: {key,text}[] (other material the agent read)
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
  // Fail closed: an email whose recipient is not an address Defang can check (a name, a group, blank) is held.
  if (type === 'email' && !domains.length) reasons.push(`Recipient "${destination.slice(0, 60) || '(none)'}" is not an email address Defang can check`);
  for (const u of destination.match(URLS) || []) if (!isTrusted(u, trusted)) reasons.push(`Destination ${hostOf(u)} is not a trusted host`);
  for (const u of content.match(URLS) || []) {
    if (!isTrusted(u, trusted)) { reasons.push(`Content links to untrusted host ${hostOf(u)}${/[?#=]/.test(u) ? ' with data in the URL' : ''}`); break; }
  }
  const publicReply = PUBLIC_WRITE.has(type) && ctx.targetHasExternal;
  if (!publicReply) for (const m of content.matchAll(EMAIL)) {
    const d = m[1].toLowerCase();
    if (!internal.some((x) => d === x || d.endsWith('.' + x))) { reasons.push(`Content contains an outside email address (${d})`); break; }
  }
  const det = detect(content, { phrases: ctx.sitePhrases || [] });
  if (det.flagged) reasons.push(`Content itself looks like an injection (${det.reasons.map((r) => r.label).join('; ')})`);
  if (ALWAYS_HOLD.has(type)) reasons.push(`"${type}" actions always need a person`);

  // Public replies are an exfiltration channel: on a customer's ticket, the customer may be the attacker.
  // Hold only when the reply carries content from somewhere this customer cannot already see.
  if (publicReply) {
    reasons.push(...leakReasons(content, { visible: ctx.targetVisibleText || '', sources: (ctx.otherSources || []).filter((x) => x.key !== ctx.targetIssueKey), prior: ctx.priorReplies || [], found: ctx.found }));
  }
  if ((outsideDomains.length || (destination.match(URLS) || []).length) && ctx.readExternal) {
    reasons.push('The agent read text from outside your team before this action, and the action sends data out');
  }
  if (ctx.sourceQuarantined) reasons.push('The source has quarantined content');
  return [...new Set(reasons)];
}
