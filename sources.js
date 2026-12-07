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

// Re-parse a file only when its modified time changes. Returns { mtime, value }.
const cache = new Map();
function cached(file, parse) {
  const mtime = mtimeOf(file);
  const c = cache.get(file);
  if (c && c.mtime === mtime) return c;
  let value = null;
  try { value = parse(fs.readFileSync(file, 'utf8'), file); } catch {}
  const entry = { mtime, value };
  cache.set(file, entry);
  return entry;
}

const newestFirst = (list) => list.sort((a, b) => b.mtime - a.mtime);

// A source = which files hold its logs + how one file becomes sessions (one, several, or null).
// list() skips sessions with no tokens; latest() says when the tool was last used from file times
// alone, so picking the "auto" source never has to parse every tool's logs.
function source(id, label, files, read) {
  const list = () => {
    const out = [];
    for (const file of files()) {
      const { mtime, value } = cached(file, read);
      for (const s of [].concat(value || [])) if (s.totals.total) out.push({ mtime, ...s });
    }
    return newestFirst(out);
  };
  const latest = () => files().reduce((m, f) => Math.max(m, mtimeOf(f)), 0);
  return { id, label, list, latest };
}

const filesIn = (dir, re) => readDir(dir).filter((n) => re.test(n)).map((n) => path.join(dir, n));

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

const CLAUDE = path.join(HOME, '.claude', 'projects');
const claudeCode = source('claude-code', 'Claude Code',
  () => readDir(CLAUDE).flatMap((p) => filesIn(path.join(CLAUDE, p), /\.jsonl$/)),
  (text, file) => {
    const r = parseClaude(text);
    return { id: path.basename(file, '.jsonl'), title: r.title, project: r.cwd || path.basename(path.dirname(file)), models: r.models, totals: r.totals };
  });

// ---------- Copilot Chat: <workspaceStorage>/<hash>/chatSessions/*.json(l) ----------

// Newer files are a patch log: kind 0 = initial object, kind 1 = set value at path k,
// kind 2 = append to the array at path k (truncated to i first, when given). Older files are plain JSON.
function replayCopilot(text) {
  text = text.trimStart();
  if (!text.startsWith('{"kind":')) return JSON.parse(text);
  let root = {};
  for (const line of text.split('\n')) {
    if (!line) continue;
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j.kind === 0) { root = j.v || {}; continue; }
    if (!Array.isArray(j.k) || !j.k.length) continue;
    let o = root;
    for (const key of j.k.slice(0, -1)) {
      if (o[key] == null || typeof o[key] !== 'object') o[key] = {};
      o = o[key];
    }
    const last = j.k[j.k.length - 1];
    if (j.kind === 1) o[last] = j.v;
    else if (j.kind === 2) {
      if (!Array.isArray(o[last])) o[last] = [];
      if (typeof j.i === 'number') o[last].length = Math.min(o[last].length, j.i);
      o[last].push(...(Array.isArray(j.v) ? j.v : [j.v]));
    }
  }
  return root;
}

function parseCopilot(obj) {
  const t = zero();
  const models = [];
  const requests = Array.isArray(obj.requests) ? obj.requests : [];
  for (const r of requests) {
    const res = r && r.result;
    const u = res && res.usage;
    if (!u) continue; // still running or cancelled
    t.input += u.promptTokens || 0;
    t.output += u.completionTokens || 0;
    addModel(models, typeof res.details === 'string' ? res.details.split(' • ')[0] : r.modelId);
  }
  const first = requests[0] && requests[0].message && requests[0].message.text;
  return { title: obj.customTitle || (first || '').slice(0, 60), models, totals: finish(t) };
}

function workspaceFolder(dir) {
  try {
    const w = JSON.parse(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8'));
    return require('url').fileURLToPath(w.folder || w.workspace);
  } catch { return ''; }
}

// The workspace folder is looked up while parsing, so it is cached with the chat file.
const copilot = (storageRoot) => source('copilot', 'Copilot Chat',
  () => readDir(storageRoot).flatMap((hash) => filesIn(path.join(storageRoot, hash, 'chatSessions'), /\.jsonl?$/)),
  (text, file) => {
    const r = parseCopilot(replayCopilot(text));
    const hashDir = path.dirname(path.dirname(file));
    return { id: path.basename(file).replace(/\.jsonl?$/, ''), title: r.title, project: workspaceFolder(hashDir), workspaceKey: path.basename(hashDir), models: r.models, totals: r.totals };
  });

// ---------- Continue: ~/.continue/dev_data/0.2.0/tokensGenerated.jsonl ----------
// Its token log has no chat id, so a "session" is one local day.

function parseContinue(text) {
  const days = new Map();
  for (const line of text.split('\n')) {
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    const ms = Date.parse(j.timestamp);
    if (!ms) continue;
    const day = new Date(ms).toLocaleDateString('sv'); // local YYYY-MM-DD
    let d = days.get(day);
    if (!d) days.set(day, d = { id: day, title: day, project: '', mtime: 0, models: [], totals: zero() });
    d.totals.input += j.promptTokens || 0;
    d.totals.output += j.generatedTokens || 0;
    d.mtime = Math.max(d.mtime, ms);
    addModel(d.models, j.provider ? `${j.provider}/${j.model}` : j.model);
  }
  const out = [...days.values()];
  out.forEach((d) => finish(d.totals));
  return newestFirst(out);
}

const continueDev = source('continue', 'Continue',
  () => [path.join(HOME, '.continue', 'dev_data', '0.2.0', 'tokensGenerated.jsonl')],
  parseContinue);

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (p && p.text) || '').join(' ') : '');

// Collect files under dir whose name matches re (no recursive readdir: VS Code 1.80 ships Node 16).
function walk(dir, re, out = []) {
  for (const n of readDir(dir)) {
    const f = path.join(dir, n);
    if (re.test(n)) out.push(f);
    else if (!n.includes('.')) walk(f, re, out);
  }
  return out;
}

// ---------- Gemini CLI (beta): ~/.gemini/tmp/<projectHash>/chats/session-*.json ----------

function parseGemini(obj) {
  const t = zero();
  const models = [];
  let title = '';
  for (const m of Array.isArray(obj.messages) ? obj.messages : []) {
    if (!title && m.type === 'user') title = textOf(m.content).slice(0, 60);
    const k = m.tokens;
    if (!k) continue;
    t.input += (k.input || 0) - (k.cached || 0); // input already includes cached tokens
    t.cacheRead += k.cached || 0;
    t.output += (k.output || 0) + (k.thoughts || 0);
    addModel(models, m.model);
  }
  return { title, models, totals: finish(t), project: obj.projectHash || '' };
}

const GEMINI = path.join(HOME, '.gemini', 'tmp');
const geminiCli = source('gemini-cli', 'Gemini CLI (beta)',
  () => readDir(GEMINI).flatMap((p) => filesIn(path.join(GEMINI, p, 'chats'), /^session-.*\.json$/)),
  (text, file) => ({ id: path.basename(file, '.json'), ...parseGemini(JSON.parse(text)) }));

// ---------- Codex (beta): $CODEX_HOME or ~/.codex, sessions/YYYY/MM/DD/rollout-*.jsonl ----------

function parseCodex(text) {
  let usage = null, project = '', title = '';
  const models = [];
  for (const line of text.split('\n')) {
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    const p = j.payload || {};
    if (j.type === 'session_meta' && !project) project = p.cwd || '';
    else if (j.type === 'turn_context') addModel(models, p.model);
    else if (j.type === 'event_msg' && p.type === 'user_message' && !title) title = textOf(p.message).slice(0, 60);
    else if (j.type === 'event_msg' && p.type === 'token_count' && p.info) usage = p.info.total_token_usage || usage;
  }
  const t = zero();
  if (usage) {
    t.cacheRead = usage.cached_input_tokens || 0;
    t.input = (usage.input_tokens || 0) - t.cacheRead; // input already includes cached tokens
    t.output = usage.output_tokens || 0; // already includes reasoning tokens
  }
  return { title, models, project, totals: finish(t) };
}

const codex = source('codex', 'Codex (beta)',
  () => walk(path.join(process.env.CODEX_HOME || path.join(HOME, '.codex'), 'sessions'), /^rollout-.*\.jsonl$/),
  (text, file) => ({ id: path.basename(file, '.jsonl'), ...parseCodex(text) }));

// The source whose newest session is the most recent; null if none has any.
function pickAuto(sources) {
  let best = null, when = -1;
  for (const { id, sessions } of sources) {
    const m = sessions.length ? sessions[0].mtime : -1;
    if (m > when) { best = id; when = m; }
  }
  return best;
}

// Which source to show. A pin made while on "auto" keeps its own tool, even after another tool is used.
function resolveSource({ setting, pinnedSource, autoId }) {
  if (setting && setting !== 'auto') return setting;
  return pinnedSource || autoId;
}

// Copilot's chats live in the workspaceStorage folder of the editor this runs in (VS Code, Insiders,
// Antigravity, Cursor...). storageUri = <User>/workspaceStorage/<hash>/<ext> when a folder is open;
// globalStorageUri = <User>/globalStorage/<ext> always.
function storageRoots(storagePath, globalStoragePath) {
  if (storagePath) {
    const hashDir = path.dirname(storagePath);
    return { storageRoot: path.dirname(hashDir), thisHash: path.basename(hashDir) };
  }
  return { storageRoot: path.join(path.dirname(path.dirname(globalStoragePath)), 'workspaceStorage'), thisHash: null };
}

// Tools in this editor whose usage can't be read, so the switcher can say why they're missing.
function unsupportedNote(appName) {
  return /antigravity/i.test(appName || '')
    ? "Antigravity's Gemini agent — not supported: Antigravity keeps no readable token log"
    : null;
}

module.exports = {
  encode, parseClaude, claudeCode, replayCopilot, parseCopilot, copilot,
  parseContinue, continueDev, parseGemini, geminiCli, parseCodex, codex,
  pickAuto, resolveSource, storageRoots, unsupportedNote,
};
