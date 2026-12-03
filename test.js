const assert = require('assert');
const s = require('./sources');

// --- Claude Code ---
{
  const u = { input_tokens: 2, output_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 };
  const lines = [
    JSON.stringify({ type: 'user', cwd: 'C:\\Work\\App', message: { content: 'hi' } }),
    JSON.stringify({ message: { id: 'a', model: 'claude-x', usage: u } }),
    JSON.stringify({ message: { id: 'a', model: 'claude-x', usage: u } }), // same message, second content block
    JSON.stringify({ message: { id: 'b', model: '<synthetic>', usage: { output_tokens: 5 } } }),
    JSON.stringify({ type: 'ai-title', aiTitle: 'Auto title' }),
    JSON.stringify({ type: 'custom-title', customTitle: 'My rename' }),
    'not json "usage"',
  ].join('\n');

  const c = s.parseClaude(lines);
  assert.deepStrictEqual(c.totals, { input: 2, output: 15, cacheRead: 100, cacheWrite: 50, total: 167 });
  assert.strictEqual(c.title, 'My rename'); // a rename beats the AI title
  assert.strictEqual(c.cwd, 'C:\\Work\\App');
  assert.deepStrictEqual(c.models, ['claude-x']); // <synthetic> is not a real model
  assert.strictEqual(s.parseClaude(JSON.stringify({ aiTitle: 'Auto' })).title, 'Auto');
  assert.strictEqual(s.encode('C:\\WorkSpace\\Personal'), 'c--workspace-personal');
}

// --- Copilot Chat ---
{
  const lines = [
    { kind: 0, v: { version: 3, requests: [] } },
    { kind: 1, k: ['customTitle'], v: 'Fix popup' },
    { kind: 2, k: ['requests'], v: [{ modelId: 'copilot/auto', message: { text: 'hi' } }] },
    { kind: 1, k: ['requests', 0, 'result'], v: { details: 'Claude Haiku 4.5 • 1x', usage: { promptTokens: 44020, completionTokens: 752 } } },
    { kind: 2, k: ['requests'], v: [{ modelId: 'copilot/auto', message: { text: 'still running' } }] }, // no result yet
  ].map((l) => JSON.stringify(l)).join('\n');

  assert.deepStrictEqual(s.parseCopilot(s.replayCopilot(lines)), {
    title: 'Fix popup',
    models: ['Claude Haiku 4.5'],
    totals: { input: 44020, output: 752, cacheRead: 0, cacheWrite: 0, total: 44772 },
  });

  // Old (2025) format: one plain JSON object, no kind lines.
  const old = JSON.stringify({ requests: [{ message: { text: 'Old chat question' }, result: { usage: { promptTokens: 5, completionTokens: 1 } } }] });
  const o = s.parseCopilot(s.replayCopilot(old));
  assert.strictEqual(o.totals.total, 6);
  assert.strictEqual(o.title, 'Old chat question'); // no customTitle → first message
}

console.log('ok');
