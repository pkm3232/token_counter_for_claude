# Multi-source token meter — design

## Why

Token Meter is published for other people, and they use different AI tools in VS Code: Claude Code, GitHub Copilot, Gemini, ChatGPT/Codex, open-source models. Each user should be able to pick the tool they use and see its token usage and sessions, and switch to another tool whenever they like. One tool is shown at a time.

## Goals

- A **source** setting: which tool's usage the status bar shows. Users switch it from the click menu.
- For the selected source: the status bar shows the current session's total and name, the hover shows the breakdown and models used, and the click menu lists that source's sessions with totals, as Claude Code does today.
- Only sources that have logs on this machine appear in the switcher.
- The choice is remembered across VS Code restarts.

## Non-goals

- Dollar cost.
- Counting tools that keep no local token logs (for example the Gemini Code Assist extension). They are absent from the switcher, and the README lists them as not supported.
- Showing several sources at once.

## Anti-goals

- Anything that intercepts or proxies network traffic, or needs the user to reconfigure their tools.
- Sending any data anywhere. Everything stays a local read.

## Approaches considered

1. **Per-tool log readers + source switcher (chosen).** One small reader per tool reads the logs that tool already writes. Works with Copilot, needs no setup from the user. Cost: each tool's log format is internal and can change, so each reader must skip what it can't parse.
2. **Local relay (proxy).** Counts any model sent through it. Rejected: every user must point each tool at it, and Copilot can't use it.
3. **VS Code Language Model API.** Rejected: it only sees requests made by this extension.

## Sources (v1)

Each reader returns sessions as `{ id, title, project, mtime, models[], totals: { input, output, cacheRead, cacheWrite, total } }`.

| Source | Where it reads | A "session" is | Verified on real logs |
|---|---|---|---|
| Claude Code | `~/.claude/projects/*/*.jsonl`; usage per `message.id` (existing code) | one Claude Code session | Yes |
| GitHub Copilot Chat | `%APPDATA%/Code/User/workspaceStorage/<hash>/chatSessions/*.jsonl`. Each file is a patch log: `kind 0` = initial object, `kind 1` = set value at path `k`, `kind 2` = append to array at `k`. Usage is `requests[i].result.usage` (`promptTokens`, `completionTokens`); model is `result.details` before ` • `; title is `customTitle`; project comes from `workspaceStorage/<hash>/workspace.json` | one Copilot chat | Yes |
| Continue | `~/.continue/dev_data/0.2.0/tokensGenerated.jsonl` (`model`, `provider`, `promptTokens`, `generatedTokens`, `timestamp`) | one day (Continue's log has no chat id) | Yes |
| Gemini CLI | `~/.gemini/tmp/*/chats/session-*.json`; per-message `tokens` (`input`, `output`, `cached`, `thoughts`, `total`) and `model` | one Gemini CLI chat | No: built from docs, marked beta |
| Codex (ChatGPT) | `~/.codex/sessions/**/rollout-*.jsonl`; last `event_msg` of type `token_count` → `info.total_token_usage`; model from `turn_context`; cwd from `session_meta` | one Codex session | No: built from docs, marked beta |

Copilot's `promptTokens` may cover only the final model call of an agent request; the README says so.

For VS Code forks (Insiders, Cursor, Windsurf), the Copilot reader looks in this window's own `workspaceStorage` parent folder, found from `context.storageUri`, rather than a hard-coded `Code` path.

## Behaviour

- **Setting** `tokenMeter.source`: `auto` (default) or one of `claude-code`, `copilot`, `continue`, `gemini-cli`, `codex`. `auto` picks the source with the most recently active session.
- **Status bar:** `$(pulse) <Source> · 44.0k · <session title>`.
- **Click menu:** first item `Switch source (now: Copilot)`, then **Follow latest session**, then this workspace's sessions, then other projects'. Each line shows total tokens, models used, project and time.
- **Pinning** a session works as it does today, per window, and is cleared when the source changes.
- **Cache write** is shown only when the source reports it (Claude Code).

## Code shape

- `extension.js`: VS Code wiring (status bar, menus, polling, setting).
- `sources.js`: one reader object per source, `{ id, label, available(), list() }`, plus the shared helpers. Plain JavaScript, no dependencies, no build step, as today.
- `test.js` grows one fixture per source and checks each reader's totals, titles and models.

## Left to the builder

- Exact wording of menu items and tooltips.
- How long to keep parsed results in memory (today: until a file's modified time changes).
