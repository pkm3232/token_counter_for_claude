# Token Meter for AI Coding Tools

A VS Code extension that shows how many tokens your AI coding sessions use, right in the status bar. Pick the tool you use — Claude Code, GitHub Copilot Chat, Continue, Gemini CLI or Codex — and switch at any time.

- **Status bar:** the tool, token total and name of the current session, e.g. `Copilot Chat · 44.8k · Fix leave popup`.
- **Hover:** project, when it was last active, the models used, and the breakdown: input, output and, where the tool reports them, cache read and cache write.
- **Click:** a searchable list of that tool's sessions (this workspace first) with totals and models. Pick one to pin it to this window, pick **Follow latest session** to go back to automatic, or pick **Switch source** to show another tool.

Each VS Code window tracks its own session, so several windows on different projects each show their own numbers.

> Unofficial. Not affiliated with or endorsed by Anthropic, GitHub, Google or OpenAI.

## Supported tools

| Tool | A "session" is | Notes |
|---|---|---|
| Claude Code (CLI, VS Code extension, desktop app) | one session | |
| GitHub Copilot Chat | one chat | Counts what Copilot records per request. Older chats from before Copilot recorded usage are not shown |
| Continue (any model, including Ollama and other local models) | one day | Continue's token log isn't tied to a chat, so usage is grouped by day |
| Gemini CLI | one chat | Beta: built from Gemini CLI's documented log format |
| Codex (ChatGPT) | one session | Beta: built from Codex's documented log format |
| Gemini Code Assist extension | — | Not supported: it keeps no local token log |
| Antigravity's built-in Gemini agent | — | Not supported: Antigravity stores its chats encrypted and keeps no readable token log. Switch source says so when you run in Antigravity. Gemini CLI in Antigravity's terminal is supported |

Only tools that have usage on your machine appear in **Switch source**.

## Install

You need [VS Code](https://code.visualstudio.com/) 1.80 or later and one of the tools above, used at least once.

### Option 1: from the VS Code Marketplace (easiest)

In VS Code, open the Extensions view (`Ctrl+Shift+X`), search for **Token Meter for AI Coding Tools** and click **Install**. Or from a terminal:

```
code --install-extension PappuKumarMahto.token-meter-for-claude-code
```

Marketplace page: https://marketplace.visualstudio.com/items?itemName=PappuKumarMahto.token-meter-for-claude-code

### Option 2: from a release

1. Download the latest `.vsix` file from the [Releases](https://github.com/pkm3232/token_counter_for_claude/releases) page.
2. Install it, either:
   - in VS Code: open the Extensions view (`Ctrl+Shift+X`), click the `…` menu at the top, choose **Install from VSIX…** and pick the file, or
   - from a terminal:
     ```
     code --install-extension token-meter-for-claude-code-1.0.1.vsix
     ```
3. Reload any open VS Code windows (`Ctrl+Shift+P` → **Developer: Reload Window**).

### Option 3: build from source

Needs [Node.js](https://nodejs.org/) 18 or later.

```
git clone https://github.com/pkm3232/token_counter_for_claude.git
cd token_counter_for_claude
npm test
npx @vscode/vsce package
code --install-extension token-meter-for-claude-code-1.0.1.vsix
```

Then reload your VS Code windows.

## Use

1. Use your AI tool as usual. The status bar (right side) shows its current session and updates every few seconds.
2. By default the source is **Auto**: whichever tool you used most recently. To fix it to one tool, click the status bar → **Switch source**, or set `tokenMeter.source` in Settings (`auto`, `claude-code`, `copilot`, `continue`, `gemini-cli`, `codex`).
3. Hover for the breakdown. Click to see and switch between sessions.

You can also open the session list from the Command Palette: **Token Meter: Show sessions**.

### What the numbers mean

| Field | Meaning |
|---|---|
| Input | New, uncached prompt tokens sent to the model |
| Output | Tokens the model wrote, including thinking/reasoning |
| Cache read | Earlier conversation re-read from the prompt cache. For Claude Code it is usually the biggest number, because every turn re-reads the whole conversation so far; it is billed at a small fraction of the input price |
| Cache write | Tokens written into the prompt cache (Claude Code only) |
| Total | Sum of the above |

## How it works

Each tool already saves its usage on your machine. The extension reads those files and adds up the token counts:

- Claude Code: `~/.claude/projects/<folder>/<session>.jsonl`
- Copilot Chat: VS Code's `workspaceStorage/<workspace>/chatSessions/`
- Continue: `~/.continue/dev_data/0.2.0/tokensGenerated.jsonl`
- Gemini CLI: `~/.gemini/tmp/<project>/chats/session-*.json`
- Codex: `~/.codex/sessions/` (or `$CODEX_HOME/sessions/`)

Everything stays on your machine; nothing is sent anywhere.

## Limitations

- **Copilot agent requests may be undercounted.** Copilot records usage once per request; when an agent makes several model calls for one request, that figure may cover only the last call.
- **Claude Code subagent tokens aren't counted.** Subagents keep separate logs.
- **No cost in dollars.** Prices differ per model and change over time.
- **Log formats are internal to each tool** and may change. Lines the extension can't read are skipped rather than crashing it; if counts stop appearing for a tool, please open an issue.

## Development

- `sources.js`: one reader per tool, turning its logs into sessions. Plain JavaScript, no dependencies, no build step.
- `extension.js`: the VS Code side (status bar, menus, setting).
- `npm test`: runs `test.js`, which checks every reader against sample logs.
- To try changes, open this folder in VS Code and press `F5` to launch an Extension Development Host.

## License

[MIT](LICENSE)
