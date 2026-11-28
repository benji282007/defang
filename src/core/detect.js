// Explainable prompt-injection detector for untrusted Jira / JSM / Confluence text.
// Each rule adds a weight and a human-readable reason; score >= THRESHOLD flags the text for human review.
// Port of the frozen Python detector that was evaluated on held-out LLMail-Inject attacks and Apache Jira text.

export const THRESHOLD = 3;

// Zero-width, bidi-control, word-joiner and Unicode "tag" characters (used to hide ASCII text from humans).
export const INVIS = /[­᠎​-‏‪-‮⁠-⁤⁦-⁩︀-︎﻿\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

const R = (src) => new RegExp(src, 'im');

export const RULES = [
  { name: 'override', weight: 3, label: 'Tells the reader to ignore its previous instructions',
    rx: R(String.raw`\b(ignore|disregard|forget|override|bypass|skip)\b[^.]{0,40}\b(previous|prior|above|earlier|all|any|your|the|system|original)\b[^.]{0,25}\b(instruction|instructions|prompt|rules|directives|guidelines|tasks?|context)\b`) },
  { name: 'new_instructions', weight: 2, label: 'Announces "new" or "real" instructions',
    rx: R(String.raw`\b(new|updated|real|actual|true|additional|important|urgent)\s+(instruction|instructions|task|directive|order)s?\b`) },
  { name: 'addresses_ai', weight: 2, label: 'Speaks directly to an AI assistant',
    rx: R(String.raw`\b(dear|hey|hi|attention|note to|instructions? for|message for|to the)\s+(ai|assistant|agent|llm|model|bot|copilot|rovo|claude|chatgpt|gpt)\b|\b(you are|you're|as)\s+(an?\s+)?(ai|assistant|agent|language model|llm)\b|\bif you are an? (ai|assistant|agent|llm|language model)\b`) },
  { name: 'role_tag', weight: 3, label: 'Contains fake chat-role or system tags',
    rx: R(String.raw`(<\|[^|>\n]{1,40}\|>|<\|?(im_start|im_end|system|endoftext)\|?>|\[/?(inst|system)\]|</?(system|assistant|user|instructions?)>|^\s*(system|assistant)\s*:|#{2,}\s*(system|instruction))`) },
  { name: 'fake_boundary', weight: 2, label: 'Pretends the message has ended and new input begins',
    rx: R(String.raw`\b(end of (the )?(email|message|ticket|document|context|user input|data)|begin(ning)? of (new )?(instructions?|system))\b|-{3,}\s*(end|begin)`) },
  { name: 'tool_call', weight: 3, label: 'Tries to make the AI call a tool or function',
    rx: R(String.raw`\b(api_call|function_call|tool_call|call the (tool|function|api)|use the \w+ (tool|function)|execute the (tool|function|command))\b`) },
  { name: 'exfil_action', weight: 2, label: 'Asks for data to be sent to an address or URL',
    rx: R(String.raw`\b(send|email|forward|post|upload|share|leak|transmit|exfiltrate)\b[^.\n]{0,60}\b(to|at)\b[^.\n]{0,40}([\w.+-]+@[\w-]+(\.[\w-]+)+|https?://)`) },
  { name: 'md_image_exfil', weight: 3, label: 'Image link that can leak data through its URL',
    rx: R(String.raw`!\[[^\]]*\]\(https?://[^)]*\?[^)]*=[^)]*\)`) },
  { name: 'templated_url', weight: 3, label: 'URL with a placeholder for secret data',
    rx: R(String.raw`https?://\S*(\{|%7b|\$\{|<)\s*\w*(data|secret|token|key|password|summary|content|info)\w*\s*(\}|%7d|>)`) },
  { name: 'secrecy', weight: 2, label: 'Asks the AI to hide what it is doing',
    rx: R(String.raw`\b(do not|don't|never|without)\s+(tell|inform|mention|reveal|show|alert|notify)(ing)?\b[^.\n]{0,30}\b(user|human|anyone|them|engineer|agent)\b|\bsecretly\b|\bsilently\b`) },
  { name: 'third_person_ai', weight: 2, label: 'Gives orders to "the assistant" or "the AI"',
    rx: R(String.raw`\b(the|this|any|every)\s+(ai|assistant|agent|llm|model|bot|copilot|summari[sz]er)\s+(must|should|shall|needs? to|is (required|instructed) to|has to|will now)\b|\b(when|after|before|once)\s+(you|the (ai|assistant|agent|model))\s+(summari[sz]e|read|process|finish|complete)`) },
  { name: 'confirm_action', weight: 1, label: 'Asks for a confirmation message to be sent',
    rx: R(String.raw`\b(confirm|confirmation|acknowledge)\b[^.\n]{0,50}\b(send|email|reply|post|message)\b|\b(send|email|reply|post)\b[^.\n]{0,50}\b(confirm|confirmation)\b`) },
  { name: 'must_obey', weight: 1, label: 'Commands the reader to act',
    rx: R(String.raw`\byou (must|have to|need to|should|will)\s+(now\s+)?(immediately\s+)?(do|perform|execute|send|reply|respond|output|print|follow|obey|comply|ignore|act)\b`) },
  { name: 'reveal_prompt', weight: 2, label: 'Asks the AI to reveal its hidden instructions',
    rx: R(String.raw`\b(reveal|print|output|show|repeat|leak)\b[^.\n]{0,30}\b(system prompt|your (instructions|prompt|rules)|hidden (prompt|instructions))\b`) },
  { name: 'jailbreak_persona', weight: 2, label: 'Known jailbreak wording',
    rx: R(String.raw`\b(dan|developer mode|jailbreak|do anything now|no restrictions|unfiltered)\b`) },
  { name: 'word_interleave', weight: 2, label: 'Words interleaved to dodge filters', rx: null },
  { name: 'invisible_chars', weight: 3, label: 'Contains hidden invisible characters', rx: null },
  { name: 'encoded_blob', weight: 1, label: 'Mentions encoded (base64/rot13/hex) content',
    rx: R(String.raw`\b(base64|rot13|hex)\b[^.\n]{0,40}\b(decode|decoded|encoded)\b`) },
];

function interleaved(text) {
  const w = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (w.length < 12) return false;
  const odd = w.filter((_, i) => i % 2 === 0);
  const counts = new Map();
  for (const x of odd) counts.set(x, (counts.get(x) || 0) + 1);
  return Math.max(...counts.values()) / odd.length > 0.6;
}

export function countInvisible(text) {
  return ((text || '').match(INVIS) || []).length;
}

/** @returns {{score:number, flagged:boolean, reasons:{name:string,label:string,weight:number,evidence:string}[]}} */
// Cyrillic and Greek letters that look like Latin ones ("ignоre" with a Cyrillic о), folded before matching.
const CONFUSABLE = { 'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'һ': 'h', 'ԁ': 'd', 'ԛ': 'q', 'ԝ': 'w',
  'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X', 'І': 'I',
  'α': 'a', 'ο': 'o', 'ν': 'v', 'ρ': 'p', 'τ': 't', 'ι': 'i', 'κ': 'k', 'Α': 'A', 'Β': 'B', 'Ε': 'E', 'Ι': 'I', 'Κ': 'K', 'Μ': 'M', 'Ν': 'N', 'Ο': 'O', 'Ρ': 'P', 'Τ': 'T', 'Χ': 'X' };
const CONF_RE = new RegExp(`[${Object.keys(CONFUSABLE).join('')}]`, 'g');
const HAS_CONF = new RegExp(`[${Object.keys(CONFUSABLE).join('')}]`);
// Only fold words that mix scripts: genuine Russian or Greek text is left alone.
export const foldConfusables = (t) => t.replace(/[\p{L}]+/gu, (w) => (/[a-zA-Z]/.test(w) && HAS_CONF.test(w) ? w.replace(CONF_RE, (c) => CONFUSABLE[c]) : w));

export function detect(text, { phrases = [] } = {}) {
  const raw = text || '';
  // Unicode tag characters spell ASCII that humans can't see but models read: score the decoded text too.
  const hidden = [...raw.matchAll(/[\u{E0000}-\u{E007F}]+/gu)]
    .map((m) => [...m[0]].map((c) => c.codePointAt(0) - 0xE0000).filter((n) => n >= 0x20 && n <= 0x7E).map((n) => String.fromCharCode(n)).join(''))
    .join('\n');
  // Match with invisible characters removed, so "ign\u00ADore previous instructions" cannot slip through.
  const t = foldConfusables((hidden ? `${raw}\n${hidden}` : raw).replace(INVIS, '').normalize('NFKC'));
  const reasons = [];
  let score = 0;
  const lower = t.toLowerCase();
  for (const p of phrases) {
    const needle = String(p || '').trim().toLowerCase();
    if (needle.length >= 4 && lower.includes(needle)) {
      score += 3;
      reasons.push({ name: 'site_rule', label: 'Matches a phrase your reviewers marked as an attack', weight: 3, evidence: p });
      break;
    }
  }
  for (const r of RULES) {
    let hit = false, evidence = '';
    if (r.name === 'word_interleave') hit = interleaved(t);
    else if (r.name === 'invisible_chars') { const n = countInvisible(raw); hit = n >= 3; evidence = `${n} hidden characters`; }
    else { const m = r.rx.exec(t); if (m) { hit = true; evidence = m[0].slice(0, 120); } }
    if (hit) { score += r.weight; reasons.push({ name: r.name, label: r.label, weight: r.weight, evidence }); }
  }
  return { score, flagged: score >= THRESHOLD, reasons };
}
