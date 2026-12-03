const path = require('path');
const { encode, claudeCode } = require('./sources');

const fmt = (n) => n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);
const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const name = (s) => s.title || s.id.slice(0, 8);
const folder = (s) => path.basename(s.project) || s.project;

function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} d ago`;
}

function activate(context) {
  const vscode = require('vscode');
  const PIN = 'claudeTokenMeter.pinned';
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  item.command = 'claudeTokenMeter.pick';
  item.show();

  const mine = () => new Set((vscode.workspace.workspaceFolders || []).map((f) => encode(f.uri.fsPath)));
  const isMine = (s, here) => here.has(encode(s.project));

  const refresh = () => {
    const all = claudeCode.list();
    const pinned = context.workspaceState.get(PIN);
    const here = mine();
    // Pinned session if set; else newest session for this window's folder; else newest anywhere.
    const s = all.find((x) => x.id === pinned) || all.find((x) => isMine(x, here)) || all[0];
    if (!s) { item.text = '$(pulse) no session'; return; }
    const t = s.totals;
    item.text = `$(pulse) ${fmt(t.total)} · ${short(name(s), 24)}`;
    item.tooltip = [
      `${name(s)}`,
      `Project: ${folder(s)} · ${s.id.slice(0, 8)} · active ${ago(s.mtime)}${pinned ? ' · pinned' : ''}`,
      '',
      `Total: ${t.total.toLocaleString()}`,
      `Input: ${t.input.toLocaleString()}`,
      `Output: ${t.output.toLocaleString()}`,
      `Cache read: ${t.cacheRead.toLocaleString()}`,
      `Cache write: ${t.cacheWrite.toLocaleString()}`,
      '',
      'Click to see every session',
    ].join('\n');
  };

  const pick = async () => {
    const all = claudeCode.list();
    const here = mine();
    const toItem = (s) => {
      const t = s.totals;
      return {
        label: name(s),
        description: `${fmt(t.total)} tokens`,
        detail: `${folder(s)} · ${ago(s.mtime)} · in ${fmt(t.input)} · out ${fmt(t.output)} · cache read ${fmt(t.cacheRead)} · cache write ${fmt(t.cacheWrite)}`,
        id: s.id,
      };
    };
    const items = [
      { label: '$(sync) Follow latest session in this window', id: null },
      { label: 'This workspace', kind: vscode.QuickPickItemKind.Separator },
      ...all.filter((s) => isMine(s, here)).map(toItem),
      { label: 'Other projects', kind: vscode.QuickPickItemKind.Separator },
      ...all.filter((s) => !isMine(s, here)).map(toItem),
    ];
    const chosen = await vscode.window.showQuickPick(items, {
      title: 'Claude Code sessions — pick one to show in the status bar',
      matchOnDescription: true,
      matchOnDetail: true,
    });
    if (!chosen) return;
    await context.workspaceState.update(PIN, chosen.id || undefined);
    refresh();
  };

  // ponytail: polls every 3s; readers re-read a log only when its mtime changes. Switch to fs.watch if this gets slow.
  const timer = setInterval(() => { try { refresh(); } catch {} }, 3000);
  context.subscriptions.push(
    item,
    { dispose: () => clearInterval(timer) },
    vscode.commands.registerCommand('claudeTokenMeter.pick', pick),
  );
  refresh();
}

module.exports = { activate, deactivate() {} };
