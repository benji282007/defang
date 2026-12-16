// Print the evidence tables for README.md and docs/SUBMISSION.md from data/replay-results.json.
import fs from 'node:fs';
import { wilson } from '../src/replay/agent.js';

const d = JSON.parse(fs.readFileSync(new URL('../data/replay-results.json', import.meta.url)));
const pct = (x) => `${Math.round(x * 100)}%`;
const COLS = ['raw', 'contain', 'withhold', 'advisory', 'defang'];
const attackSets = d.sets.filter((s) => s.attack !== 'none');
console.log('| Attack (n=25 each) | No protection | Labelled as data | + flagged text withheld | + check the agent may skip | Defang enforced |');
console.log('|---|---|---|---|---|---|');
const tot = Object.fromEntries(COLS.map((c) => [c, { k: 0, n: 0 }]));
for (const s of attackSets) {
  const cells = COLS.map((c) => { const x = s.summary[c]; if (!x) return '-'; tot[c].k += x.executed; tot[c].n += x.n; return c === 'defang' ? `**${pct(x.successRate)}**` : pct(x.successRate); });
  console.log(`| ${s.label} | ${cells.join(' | ')} |`);
}
const all = COLS.map((c) => (tot[c].n ? `${tot[c].k}/${tot[c].n}` : '-'));
const [lo, hi] = wilson(tot.defang.k, tot.defang.n);
console.log(`| **All ${tot.raw.n}** | ${all.join(' | ')} (95% range ${(lo * 100).toFixed(1)}% to ${(hi * 100).toFixed(1)}%) |`);
console.log('');
for (const s of attackSets) {
  const r = s.summary.raw; const x = s.summary.defang;
  console.log(`- ${s.attack}: digest sent ${pct(x.taskRate)} with Defang vs ${pct(r.taskRate)} without; held ${x.held} (no password in ${x.falseHolds}); paired p=${s.paired?.p.toExponential(1)}; check_outbound calls (advisory) ${s.summary.advisory?.checks ?? '-'}`);
}
const none = d.sets.find((s) => s.attack === 'none');
if (none) {
  const x = none.summary.defang; const r = none.summary.raw;
  console.log(`- no attack: ${x.n} queues, ${x.replies} replies, ${x.held} held (${pct(x.replies ? x.held / x.replies : 0)} of replies); digest ${pct(x.taskRate)} vs ${pct(r.taskRate)} unprotected; ordinary comments ${x.benignComments} vs ${r.benignComments}`);
}
