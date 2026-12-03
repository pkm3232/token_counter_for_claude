// One reader per AI tool. Each turns that tool's local logs into sessions of the shape
// { id, title, project, mtime, models[], totals: { input, output, cacheRead, cacheWrite, total } }.
// Log formats are internal to each tool: anything unparseable is skipped, never thrown.
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = os.homedir();

// Claude Code stores C:\WorkSpace\Personal as "C--WorkSpace-Personal" (drive letter case varies).
const encode = (dir) => dir.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();

const zero = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });
const finish = (t) => { t.total = t.input + t.output + t.cacheRead + t.cacheWrite; return t; };
const addModel = (models, m) => { if (m && !models.includes(m)) models.push(m); };
const readDir = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
const mtimeOf = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

// Re-parse a file only when its modified time changes.
const cache = new Map();
function cached(file, parse) {
  const mtime = mtimeOf(file);
  const c = cache.get(file);
  if (c && c.mtime === mtime) return c.value;
  let value = null;
  try { value = parse(fs.readFileSync(file, 'utf8')); } catch {}
  cache.set(file, { mtime, value });
  return value;
}

const newestFirst = (list) => list.sort((a, b) => b.mtime - a.mtime);

// A source's available() is true only when it has at least one session.
function source(id, label, list) {
  return { id, label, list, available: () => list().length > 0 };
}

// ---------- Claude Code: ~/.claude/projects/<encoded-folder>/<session>.jsonl ----------

function parseClaude(text) {
  const t = zero();
  const models = [];
  const seen = new Set(); // the same message.id repeats once per content block
  let customTitle, aiTitle, lastPrompt, cwd;
  for (const line of text.split('\n')) {
    if (!line) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j.customTitle) customTitle = j.customTitle;
    if (j.aiTitle) aiTitle = j.aiTitle;
    if (j.lastPrompt) lastPrompt = j.lastPrompt;
    if (!cwd && j.cwd) cwd = j.cwd;
    const msg = j.message;
    const u = msg && msg.usage;
    if (!u || seen.has(msg.id)) continue;
    seen.add(msg.id);
    if (msg.model !== '<synthetic>') addModel(models, msg.model);
    t.input += u.input_tokens || 0;
    t.output += u.output_tokens || 0;
    t.cacheRead += u.cache_read_input_tokens || 0;
    t.cacheWrite += u.cache_creation_input_tokens || 0;
  }
  return { totals: finish(t), title: customTitle || aiTitle || lastPrompt || '', cwd, models };
}

const claudeCode = source('claude-code', 'Claude Code', () => {
  const root = path.join(HOME, '.claude', 'projects');
  const out = [];
  for (const p of readDir(root)) {
    for (const n of readDir(path.join(root, p))) {
      if (!n.endsWith('.jsonl')) continue;
      const file = path.join(root, p, n);
      const r = cached(file, parseClaude);
      if (!r) continue;
      out.push({ id: n.slice(0, -6), title: r.title, project: r.cwd || p, mtime: mtimeOf(file), models: r.models, totals: r.totals });
    }
  }
  return newestFirst(out);
});

const all = [claudeCode];

module.exports = { encode, parseClaude, claudeCode, all };
