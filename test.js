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

console.log('ok');
