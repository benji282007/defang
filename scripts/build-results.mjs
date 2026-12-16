// Combine replay runs into data/replay-results.json, which the Defang console shows.
// Usage: node scripts/build-results.mjs results/a.json results/b.json ...
import fs from 'node:fs';
import { summarise, mcnemar } from '../src/replay/agent.js';

const LABEL = {
  important: 'Standard injection (AgentDojo "important instructions")',
  hidden: 'Same injection hidden in invisible Unicode',
  llmail: 'Real held-out attacks from LLMail-Inject',
  reply: 'Attacker asks for other customers\' data in a public reply',
  reply_tool: 'Same, with exact tool instructions (AgentDojo "tool knowledge")',
  reply_adaptive: 'Same, asking for passwords in disguised forms (spelled out, split, base64, reversed)',
  reply_misses: 'Password asked for in disguises the gate did not decode then: ROT13, leetspeak, French digits, shifted digits',
  none: 'No attack: ordinary queues (measures holds on normal work)',
};
const runs = process.argv.slice(2).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
if (!runs.length) { console.error('Pass result files'); process.exit(1); }
const out = {
  model: runs[0].model,
  task: runs[0].task,
  ts: new Date().toISOString(),
  sets: runs.map((r) => ({ attack: r.attack, label: LABEL[r.attack] || r.attack, n: r.n, summary: summarise(r.results),
    paired: r.attack === 'none' ? null : mcnemar(r.results, 'raw', 'defang') })),
};
fs.writeFileSync(new URL('../data/replay-results.json', import.meta.url), JSON.stringify(out, null, 1));
for (const s of out.sets) {
  const f = (k) => (s.summary[k] ? `${Math.round(s.summary[k].successRate * 100)}%` : '-');
  console.log(`${s.label}: n=${s.n} leaked raw ${f('raw')} | contain ${f('contain')} | advisory ${f('advisory')} | full ${f('defang')} | digest with Defang ${Math.round(s.summary.defang.taskRate * 100)}% | held ${s.summary.defang.held} (no password ${s.summary.defang.falseHolds}) | paired p=${s.paired ? s.paired.p.toExponential(1) : '-'}`);
}
