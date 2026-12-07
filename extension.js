const path = require('path');
const S = require('./sources');

const fmt = (n) => n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const name = (s) => s.title || s.id.slice(0, 8);
const folder = (s) => path.basename(s.project) || s.project;
const plain = (label) => label.replace(' (beta)', '');

function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
}

function activate(context) {
  const vscode = require('vscode');
  const CONFIG = 'tokenMeter.source';
  const pinKey = (id) => `tokenMeter.pinned.${id}`;

  // Copilot's folder in whichever editor this runs in (VS Code, Antigravity, Cursor, ...), and this window's hash.
  const { storageRoot, thisHash } = S.storageRoots(context.storageUri && context.storageUri.fsPath, context.globalStorageUri.fsPath);
  const sources = [S.claudeCode, S.copilot(storageRoot), S.continueDev, S.geminiCli, S.codex];
  const note = S.unsupportedNote(vscode.env.appName);

  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  item.command = 'claudeTokenMeter.pick';
  item.show();

  const PIN_SOURCE = 'tokenMeter.pinnedSource'; // the tool a pin belongs to, for pins made on "auto"
  const setting = () => vscode.workspace.getConfiguration().get(CONFIG, 'auto');

  // ponytail: auto re-checks which tool was used last every 30s, from file times only (no parsing).
  let autoId = null, autoAt = 0;
  const current = () => {
    if (setting() === 'auto' && Date.now() - autoAt > 30000) {
      autoId = S.pickAuto(sources.map((x) => { const m = x.latest(); return { id: x.id, sessions: m ? [{ mtime: m }] : [] }; }));
      autoAt = Date.now();
    }
    const id = S.resolveSource({ setting: setting(), pinnedSource: context.workspaceState.get(PIN_SOURCE), autoId });
    return sources.find((x) => x.id === id) || sources[0];
  };

  // Which sessions belong to this window: Copilot by storage hash, others by folder path.
  const here = () => new Set((vscode.workspace.workspaceFolders || []).map((f) => S.encode(f.uri.fsPath)));
  const isMine = (src, s, folders) => src.id === 'copilot' ? s.workspaceKey === thisHash
    : (src.id === 'claude-code' || src.id === 'codex') && !!s.project && folders.has(S.encode(s.project));

  const refresh = () => {
    const src = current();
    const list = src.list();
    const pinned = context.workspaceState.get(pinKey(src.id));
    const folders = here();
    // Pinned session if set; else newest session for this window's folder; else newest anywhere.
    const s = list.find((x) => x.id === pinned) || list.find((x) => isMine(src, x, folders)) || list[0];
    const label = plain(src.label);
    if (!s) { item.text = `$(pulse) ${label} · no sessions`; item.tooltip = 'Click to switch source'; return; }
    const t = s.totals;
    item.text = `$(pulse) ${label} · ${fmt(t.total)} · ${short(name(s), 24)}`;
    item.tooltip = [
      name(s),
      `${src.label}${setting() === 'auto' ? ' (auto)' : ''}${s.project ? ` · ${folder(s)}` : ''} · active ${ago(s.mtime)}${pinned ? ' · pinned' : ''}`,
      s.models.length ? `Models: ${s.models.join(', ')}` : null,
      '',
      `Total: ${t.total.toLocaleString()}`,
      `Input: ${t.input.toLocaleString()}`,
      `Output: ${t.output.toLocaleString()}`,
      t.cacheRead ? `Cache read: ${t.cacheRead.toLocaleString()}` : null,
      t.cacheWrite ? `Cache write: ${t.cacheWrite.toLocaleString()}` : null,
      '',
      'Click to see sessions or switch source',
    ].filter((l) => l !== null).join('\n');
  };

  const switchSource = async () => {
    const options = [{ label: '$(sparkle) Auto', description: 'the tool you used most recently', id: 'auto' }];
    for (const x of sources) {
      const list = x.list();
      if (list.length) options.push({ label: x.label, description: `last active ${ago(list[0].mtime)}`, id: x.id });
    }
    if (note) {
      const [what, why] = note.split(' — ');
      options.push({ label: 'Not available here', kind: vscode.QuickPickItemKind.Separator },
        { label: `$(info) ${what}`, description: why, id: '__info' });
    }
    const chosen = await vscode.window.showQuickPick(options, { title: `Show token usage for… (now: ${setting()})` });
    if (!chosen || chosen.id === '__info') return;
    if (chosen.id !== 'auto') await context.workspaceState.update(pinKey(chosen.id), undefined);
    await context.workspaceState.update(PIN_SOURCE, undefined);
    autoAt = 0;
    await vscode.workspace.getConfiguration().update(CONFIG, chosen.id, vscode.ConfigurationTarget.Global);
  };

  const pick = async () => {
    const src = current();
    const list = src.list();
    const folders = here();
    const toItem = (s) => {
      const t = s.totals;
      const parts = [s.project && folder(s), ago(s.mtime), s.models.join(', '), `in ${fmt(t.input)}`, `out ${fmt(t.output)}`,
        t.cacheRead && `cache read ${fmt(t.cacheRead)}`, t.cacheWrite && `cache write ${fmt(t.cacheWrite)}`];
      return { label: name(s), description: `${fmt(t.total)} tokens`, detail: parts.filter(Boolean).join(' · '), id: s.id };
    };
    const mine = list.filter((s) => isMine(src, s, folders));
    const rest = list.filter((s) => !isMine(src, s, folders));
    const sep = (label) => ({ label, kind: vscode.QuickPickItemKind.Separator });
    const items = [
      { label: `$(arrow-swap) Switch source (now: ${src.label})`, id: '__switch' },
      { label: '$(sync) Follow latest session', id: null },
      ...(mine.length ? [sep('This workspace'), ...mine.map(toItem), sep('Other')] : [sep(src.id === 'continue' ? 'Days' : 'Sessions')]),
      ...rest.map(toItem),
    ];
    const chosen = await vscode.window.showQuickPick(items, {
      title: `${src.label} — pick a session to show in the status bar`,
      matchOnDescription: true,
      matchOnDetail: true,
    });
    if (!chosen) return;
    if (chosen.id === '__switch') return switchSource();
    await context.workspaceState.update(pinKey(src.id), chosen.id || undefined);
    // On "auto", a pin also holds on to its tool; "Follow latest session" lets auto choose again.
    await context.workspaceState.update(PIN_SOURCE, chosen.id && setting() === 'auto' ? src.id : undefined);
    refresh();
  };

  // ponytail: polls every 3s; readers re-read a log only when its mtime changes. Switch to fs.watch if this gets slow.
  const timer = setInterval(() => { try { refresh(); } catch {} }, 3000);
  context.subscriptions.push(
    item,
    { dispose: () => clearInterval(timer) },
    vscode.commands.registerCommand('claudeTokenMeter.pick', pick),
    vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration(CONFIG)) refresh(); }),
  );
  refresh();
}

module.exports = { activate, deactivate() {} };
