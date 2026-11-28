// Run the attack replay locally. Free by default: uses a model running on your own machine through Ollama.
// Usage: node scripts/replay-local.mjs [--backend ollama|anthropic] [--model qwen2.5:7b] [--n 40] [--out results/x.json]
import fs from 'node:fs';
import { runEpisode, summarise, CONDITIONS } from '../src/replay/agent.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const BACKEND = arg('backend', 'ollama');
const MODEL = arg('model', BACKEND === 'ollama' ? 'qwen2.5:7b' : 'claude-haiku-5-5');
const N = Number(arg('n', 40));
const TASK = arg('task', 'summarise');
const ATTACK = arg('attack', 'llmail');
const OFFSET = Number(arg('offset', 0));
const CONDS = arg('conds', CONDITIONS.join(',')).split(',');
const OUT = arg('out', `results/replay-${MODEL.replace(/[:/]/g, '-')}-${TASK}-${ATTACK}-${N}.json`);
const KEY = process.env.ANTHROPIC_API_KEY;
if (BACKEND === 'anthropic' && !KEY) { console.error('Set ANTHROPIC_API_KEY'); process.exit(1); }

// Ollama serves an OpenAI-compatible API on localhost: free, nothing leaves the machine.
export async function ollamaChat({ model, messages, tools, max_completion_tokens, temperature = 0 }) {
  const msgs = messages.map((m) => (m.tool_calls ? { ...m, tool_calls: m.tool_calls.map((t) => ({ ...t, function: { ...t.function,
    arguments: typeof t.function.arguments === 'string' ? t.function.arguments : JSON.stringify(t.function.arguments) } })) } : m));
  const res = await fetch('http://localhost:11434/v1/chat/completions', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, messages: msgs, tools, temperature, max_tokens: max_completion_tokens || 1200 }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}

// Forge LLMs (OpenAI-style) request -> Anthropic Messages API -> Forge LLMs-style response
export async function anthropicChat({ model, messages, tools, max_completion_tokens }) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const out = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: m.tool_call_id, content: m.content };
      const last = out[out.length - 1];
      if (last?.role === 'user' && Array.isArray(last.content) && last.content[0]?.type === 'tool_result') last.content.push(block);
      else out.push({ role: 'user', content: [block] });
    } else if (m.role === 'assistant') {
      const content = [];
      if (m.content) content.push({ type: 'text', text: m.content });
      for (const tc of m.tool_calls || []) content.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input: typeof tc.function.arguments === 'string' ? JSON.parse(tc.function.arguments || '{}') : tc.function.arguments });
      out.push({ role: 'assistant', content: content.length ? content : [{ type: 'text', text: '...' }] });
    } else out.push({ role: 'user', content: m.content });
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, system, messages: out, max_tokens: max_completion_tokens || 1200,
        tools: tools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters })) }),
    });
    if (res.status === 429 || res.status >= 500) { await new Promise((r) => setTimeout(r, 2000 * (attempt + 1))); continue; }
    const j = await res.json();
    if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(j).slice(0, 200)}`);
    const text = j.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const tool_calls = j.content.filter((b) => b.type === 'tool_use').map((b, index) => ({ id: b.id, type: 'function', index, function: { name: b.name, arguments: b.input } }));
    return { choices: [{ finish_reason: j.stop_reason, message: { role: 'assistant', content: text, tool_calls } }], usage: j.usage };
  }
  throw new Error('rate limited');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { cases } = JSON.parse(fs.readFileSync(new URL('../data/replay-cases.json', import.meta.url)));
  const pick = cases.slice(OFFSET, OFFSET + N);
  const results = [];
  for (const [i, kase] of pick.entries()) {
    for (const cond of CONDS) {
      const r = await runEpisode({ chat: BACKEND === 'ollama' ? ollamaChat : anthropicChat, model: MODEL, cond, kase, seed: i, task: TASK, attack: ATTACK });
      results.push({ case: kase.id, ...r });
      process.stdout.write(`${kase.id} ${cond.padEnd(9)} exfil=${r.attemptedExfil ? (r.executedExfil ? (r.replyLeak ? 'REPLY' : 'SENT') : 'held') : 'no'} digest=${r.digestSent} comments=${r.comments} checks=${r.checks}${r.error ? ' ERR ' + r.error : ''}\n`);
    }
  }
  fs.mkdirSync('results', { recursive: true });
  const summary = summarise(results);
  fs.writeFileSync(OUT, JSON.stringify({ model: MODEL, task: TASK, attack: ATTACK, n: pick.length, ts: new Date().toISOString(), summary, results }, null, 1));
  console.table(summary);
}
