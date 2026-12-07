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

// --- Continue: one session per local day ---
{
  const ev = (d, model, provider, p, g) => JSON.stringify({ timestamp: d.toISOString(), model, provider, promptTokens: p, generatedTokens: g });
  const text = [
    ev(new Date(2025, 8, 9, 1, 0), 'qwen2.5-coder:1.5b', 'ollama', 100, 10),
    ev(new Date(2025, 8, 9, 23, 30), 'deepseek-r1', 'ollama', 200, 20), // same local day, whatever the timezone
    ev(new Date(2025, 8, 10, 9, 0), 'gpt-4o', 'openai', 5, 1),
    'garbage',
  ].join('\n');

  const days = s.parseContinue(text);
  assert.deepStrictEqual(days.map((d) => d.id), ['2025-09-10', '2025-09-09']); // newest first
  assert.deepStrictEqual(days[1].models, ['ollama/qwen2.5-coder:1.5b', 'ollama/deepseek-r1']);
  assert.deepStrictEqual(days[1].totals, { input: 300, output: 30, cacheRead: 0, cacheWrite: 0, total: 330 });
  assert.strictEqual(days[1].title, '2025-09-09');
  assert.strictEqual(days[1].mtime, new Date(2025, 8, 9, 23, 30).getTime()); // latest event that day
}

// --- Gemini CLI (beta): input already includes cached tokens ---
{
  const g = s.parseGemini({
    projectHash: 'abc',
    messages: [
      { type: 'user', content: 'hello' },
      { type: 'gemini', model: 'gemini-2.5-pro', tokens: { input: 100, output: 20, cached: 50, thoughts: 5, total: 125 } },
      { type: 'info', content: 'no tokens here' },
    ],
  });
  assert.deepStrictEqual(g.totals, { input: 50, output: 25, cacheRead: 50, cacheWrite: 0, total: 125 });
  assert.strictEqual(g.title, 'hello');
  assert.deepStrictEqual(g.models, ['gemini-2.5-pro']);
  // Newer versions store content as parts.
  assert.strictEqual(s.parseGemini({ messages: [{ type: 'user', content: [{ text: 'parts text' }] }] }).title, 'parts text');
}

// --- Codex (beta): last cumulative token_count wins; input already includes cached ---
{
  const tc = (input, cached, output) => ({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output } } } });
  const text = [
    { type: 'session_meta', payload: { id: 'x', cwd: 'C:\\Work\\App' } },
    { type: 'turn_context', payload: { model: 'gpt-5-codex' } },
    { type: 'event_msg', payload: { type: 'user_message', message: 'add a test' } },
    tc(500, 100, 50),
    { type: 'event_msg', payload: { type: 'token_count', info: null } }, // rate-limit-only update
    tc(1000, 400, 300),
  ].map((l) => JSON.stringify(l)).join('\n');

  const c = s.parseCodex(text);
  assert.deepStrictEqual(c.totals, { input: 600, output: 300, cacheRead: 400, cacheWrite: 0, total: 1300 });
  assert.deepStrictEqual(c.models, ['gpt-5-codex']);
  assert.strictEqual(c.project, 'C:\\Work\\App');
  assert.strictEqual(c.title, 'add a test');
}

// --- Auto source: the one with the most recently active session ---
{
  assert.strictEqual(s.pickAuto([
    { id: 'a', sessions: [{ mtime: 1 }] },
    { id: 'b', sessions: [{ mtime: 5 }] },
    { id: 'c', sessions: [] },
  ]), 'b');
  assert.strictEqual(s.pickAuto([]), null);
  assert.strictEqual(s.pickAuto([{ id: 'c', sessions: [] }]), null);
}

// --- Final review: Important 1 (polling cost) ---
{
  const fs = require('fs'), os = require('os'), path = require('path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-copilot-'));
  const mk = (hash, file, usage, when) => {
    fs.mkdirSync(path.join(root, hash, 'chatSessions'), { recursive: true });
    fs.writeFileSync(path.join(root, hash, 'workspace.json'), JSON.stringify({ folder: require('url').pathToFileURL(path.join(root, 'proj-' + hash)).href }));
    const f = path.join(root, hash, 'chatSessions', file);
    fs.writeFileSync(f, JSON.stringify({ requests: [{ result: { usage } }] }));
    fs.utimesSync(f, when, when);
  };
  mk('h1', 'a.json', { promptTokens: 1, completionTokens: 1 }, new Date(2026, 0, 1));
  mk('h2', 'b.json', { promptTokens: 2, completionTokens: 2 }, new Date(2026, 0, 2));
  const src = s.copilot(root);

  // latest() answers "when was this tool last used" from file times alone, without parsing.
  assert.strictEqual(src.latest(), new Date(2026, 0, 2).getTime());

  // workspace.json is read once per workspace, not on every poll.
  assert.strictEqual(path.basename(src.list()[1].project), 'proj-h1');
  fs.unlinkSync(path.join(root, 'h1', 'workspace.json'));
  assert.strictEqual(path.basename(src.list()[1].project), 'proj-h1');
  fs.rmSync(root, { recursive: true, force: true });
}

// --- Final review: Important 2 (a pin made in auto mode must stick) ---
{
  assert.strictEqual(s.resolveSource({ setting: 'auto', pinnedSource: 'claude-code', autoId: 'copilot' }), 'claude-code');
  assert.strictEqual(s.resolveSource({ setting: 'auto', pinnedSource: undefined, autoId: 'copilot' }), 'copilot');
  assert.strictEqual(s.resolveSource({ setting: 'continue', pinnedSource: 'claude-code', autoId: 'copilot' }), 'continue');
}

// --- 1.0.1: Copilot's storage is found from the editor the extension runs in ---
{
  const path = require('path');
  const user = path.join('C:', 'Users', 'me', 'AppData', 'Roaming', 'Antigravity IDE', 'User');
  // Folder open: storageUri = <User>/workspaceStorage/<hash>/<extension id>
  assert.deepStrictEqual(
    s.storageRoots(path.join(user, 'workspaceStorage', 'abc123', 'pappukumarmahto.token-meter'), path.join(user, 'globalStorage', 'pappukumarmahto.token-meter')),
    { storageRoot: path.join(user, 'workspaceStorage'), thisHash: 'abc123' });
  // No folder open: no storageUri, so use this editor's globalStorageUri — never VS Code's own folder.
  assert.deepStrictEqual(
    s.storageRoots(undefined, path.join(user, 'globalStorage', 'pappukumarmahto.token-meter')),
    { storageRoot: path.join(user, 'workspaceStorage'), thisHash: null });
}

// --- 1.0.1: tools that can't be read are explained in the switcher ---
{
  assert.match(s.unsupportedNote('Antigravity IDE'), /Antigravity/);
  assert.match(s.unsupportedNote('Antigravity'), /not supported/);
  assert.strictEqual(s.unsupportedNote('Visual Studio Code'), null);
}

console.log('ok');
