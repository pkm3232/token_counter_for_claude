# Multi-source Token Meter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users pick which AI tool's token usage the status bar shows (Claude Code, Copilot Chat, Continue, Gemini CLI, Codex), with that tool's sessions in the click menu.

**Architecture:** A new `sources.js` holds one reader per tool. Each reader turns that tool's local logs into a common session shape. `extension.js` keeps only the VS Code side: status bar, menus, the `tokenMeter.source` setting, pinning and polling. All parsing is pure functions over strings or objects, so `test.js` can check every reader with inline fixtures.

**Tech Stack:** Plain JavaScript (CommonJS), Node stdlib only, VS Code API ^1.80. No dependencies, no build step. Tests: `node test.js` with `assert`.

**Spec:** `docs/superpowers/specs/2026-12-03-multi-source-design.md`

## Global Constraints

- No new dependencies; no build step. Files stay plain `.js`.
- Read-only access to local files; nothing is sent over the network.
- A line or file a reader can't parse is skipped, never thrown: one bad log must not blank the status bar.
- `package.json` `name` stays `token-meter-for-claude-code`, so existing installs update. `displayName` becomes `Token Meter for AI Coding Tools`, and `description` lists the five tools and keeps "Unofficial; not affiliated with Anthropic, GitHub, Google or OpenAI."
- Version becomes `0.1.0`.
- Gemini CLI and Codex are labelled `(beta)` in the switcher and README.

## Common session shape (all readers return this)

```js
{
  id: string,          // stable within the source
  title: string,       // '' if none; the UI falls back to id.slice(0, 8)
  project: string,     // folder path or display name; '' if unknown
  mtime: number,       // ms since epoch of last activity
  models: string[],    // distinct, in first-seen order
  totals: { input, output, cacheRead, cacheWrite, total } // numbers; total = sum of the four
}
```

A source object is `{ id, label, available(): boolean, list(): Session[] }`. `list()` returns sessions sorted newest first and caches parsed files by path + mtime, as `extension.js` does today.

## Review Focus

1. **A Copilot `chatSessions` file in the old single-JSON format** (2025, no `kind` lines). It should be read as `{ requests: [...] }` directly, not dropped. Covered by a test in Task 2.
2. **A Copilot request with no `result` yet** (chat still running, or cancelled). It should count as zero, not crash. Covered in Task 2.
3. **A source whose folder exists but is empty** (e.g. `~/.codex` with no sessions). It should not show in the switcher: `available()` is true only when `list()` would return ≥1 session. Covered in Task 5.
4. **The pinned session disappearing after a switch.** Switching source clears the pin; a pin whose id isn't in the current source falls back to the latest. Covered in Task 5's manual check.
5. **Continue entries from earlier days in another timezone.** Days are grouped by **local** date (`toLocaleDateString('sv')` → `YYYY-MM-DD`), so a session isn't split at UTC midnight. Covered in Task 3.

---

### Task 1: Extract `sources.js` with the Claude Code reader

**Files:**
- Create: `sources.js`
- Modify: `extension.js` (remove `parseSession`, `listSessions`, `load`, the cache and `encode`; import them from `sources.js`)
- Test: `test.js`

**Interfaces:**
- Produces: `sources.js` exports `{ encode, sumInto, claudeCode, all }`.
  - `encode(dir: string): string`, unchanged.
  - `parseClaude(text: string): { totals, title, cwd, models }`, the current `parseSession` plus `models` (distinct `message.model`, skipping `<synthetic>`).
  - `claudeCode`: a source object (`id: 'claude-code'`, `label: 'Claude Code'`). `project` = `cwd` if found, else the encoded folder name.
  - `all`: an array of every source object, in switcher order. Later tasks append to it.

- [ ] **Step 1: Update `test.js`** so the existing assertions import `parseClaude` from `./sources`, and add `assert.deepStrictEqual(parseClaude(lines).models, ['claude-x'])` with `model: 'claude-x'` on message `a` and `model: '<synthetic>'` on message `b`.
- [ ] **Step 2: Run** `node test.js`. Expected: FAIL, `Cannot find module './sources'`.
- [ ] **Step 3: Create `sources.js`** by moving the Claude code out of `extension.js` and adding `models`. Make `extension.js` use `claudeCode.list()`, so the extension behaves exactly as before.
- [ ] **Step 4: Run** `node test.js`. Expected: `ok`.
- [ ] **Step 5: Commit** `refactor: move Claude Code reader into sources.js`.

### Task 2: Copilot Chat reader

**Files:**
- Modify: `sources.js`
- Test: `test.js`

**Interfaces:**
- Produces: `replayCopilot(text: string): object`, which rebuilds the session object from a `chatSessions` file. `parseCopilot(obj): { title, models, totals }`. `copilot(storageRoot: string)` returns a source (`id: 'copilot'`, `label: 'Copilot Chat'`), where `storageRoot` is the `workspaceStorage` folder.

Replay rules for `replayCopilot` (the algorithm the tests don't fully pin):
- If the text doesn't start with `{"kind":`, `JSON.parse` the whole text and return it (old format).
- `kind 0`: the object = `v`.
- `kind 1`: set the value at path `k` (an array of keys and indexes) to `v`, creating objects along the way.
- `kind 2`: append `v`'s items (or `v` if it isn't an array) to the array at `k`, creating it if missing. If the line has a numeric `i`, truncate the array to `i` first.

`parseCopilot`: for each `requests[i].result.usage`, input += `promptTokens`, output += `completionTokens`; cacheRead = cacheWrite = 0. Model = `result.details` split on ` • `, first part, or else `requests[i].modelId`. Title = `customTitle`, else the first request's `message.text` cut to 60 characters.

`copilot(storageRoot).list()`: for each `<storageRoot>/<hash>/chatSessions/*.json(l)`, the project comes from `<storageRoot>/<hash>/workspace.json`'s `folder` or `workspace`, decoded with `fileURLToPath`, or `''` if that fails. Skip sessions whose total is 0.

- [ ] **Step 1: Write the tests.** Build a fixture from a `kind 0` line with `requests: []`, a `kind 1` with `k: ['customTitle']`, `v: 'Fix popup'`, a `kind 2` with `k: ['requests']` and `v: [{ modelId: 'copilot/auto', message: { text: 'hi' } }]`, then a `kind 1` with `k: ['requests', 0, 'result']` and `v: { details: 'Claude Haiku 4.5 • 1x', usage: { promptTokens: 44020, completionTokens: 752 } }`, then a second request pushed with no result.
  - Assert `parseCopilot(replayCopilot(text))` deep-equals `{ title: 'Fix popup', models: ['Claude Haiku 4.5'], totals: { input: 44020, output: 752, cacheRead: 0, cacheWrite: 0, total: 44772 } }`.
  - Assert the old format `JSON.stringify({ requests: [{ result: { usage: { promptTokens: 5, completionTokens: 1 } } }] })` gives `totals.total === 6`.
- [ ] **Step 2: Run** `node test.js`. Expected: FAIL, `replayCopilot is not a function`.
- [ ] **Step 3: Implement** `replayCopilot`, `parseCopilot` and `copilot(storageRoot)` in `sources.js`, then export them.
- [ ] **Step 4: Run** `node test.js`. Expected: `ok`. Also run it against real data: `node -e "const s=require('./sources');console.log(s.copilot(process.env.APPDATA+'/Code/User/workspaceStorage').list().slice(0,3))"`. Expected: sessions with titles, models including `Claude Haiku 4.5`, and nonzero totals.
- [ ] **Step 5: Commit** `feat: add Copilot Chat source`.

### Task 3: Continue reader

**Files:**
- Modify: `sources.js`
- Test: `test.js`

**Interfaces:**
- Produces: `parseContinue(text: string): Session[]`, one session per local day. `continueDev` is a source (`id: 'continue'`, `label: 'Continue'`) that reads `~/.continue/dev_data/0.2.0/tokensGenerated.jsonl`.
  - `id` = `title` = the day as `YYYY-MM-DD`.
  - `project` = `''`.
  - `models` = `provider/model`, e.g. `ollama/qwen2.5-coder:1.5b`.
  - input += `promptTokens`, output += `generatedTokens`.
  - `mtime` = the latest timestamp that day.

- [ ] **Step 1: Write the test.** Give three lines: two on the same local day with different models, and one on the next day. Assert two sessions, newest first; the first day's `models` lists both `provider/model` values; its totals equal the sums. Build the timestamps from `new Date(2025, 8, 9, 23, 30)` and `new Date(2025, 8, 9, 1, 0)` (local), so the same-day check doesn't depend on the timezone.
- [ ] **Step 2: Run** `node test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `parseContinue` and `continueDev`.
- [ ] **Step 4: Run** `node test.js`. Expected: `ok`.
- [ ] **Step 5: Commit** `feat: add Continue source`.

### Task 4: Gemini CLI and Codex readers (beta)

**Files:**
- Modify: `sources.js`
- Test: `test.js`

**Interfaces:**
- Produces:
  - `parseGemini(obj): { title, models, totals, project }` and the source `geminiCli` (`id: 'gemini-cli'`, `label: 'Gemini CLI (beta)'`), which reads `~/.gemini/tmp/*/chats/session-*.json`.
    - For each item in `obj.messages` that has `tokens`: input += `input`, output += `output + (thoughts||0)`, cacheRead += `cached`.
    - Models come from `model`. Title = the first `type === 'user'` message's `content`, cut to 60 characters. `project` = `obj.projectHash`.
  - `parseCodex(text): { title, models, totals, project }` and the source `codex` (`id: 'codex'`, `label: 'Codex (beta)'`), which reads `~/.codex/sessions/**/rollout-*.jsonl` (walk folders recursively with `fs.readdirSync(dir, { recursive: true })`).
    - Totals come from the **last** line with `type === 'event_msg' && payload.type === 'token_count' && payload.info`. Use `info.total_token_usage`: input = `input_tokens - cached_input_tokens`, cacheRead = `cached_input_tokens`, output = `output_tokens`. Codex's `output_tokens` already includes reasoning, so `reasoning_output_tokens` is not added.
    - Models come from `turn_context` lines' `payload.model`. `project` = `session_meta`'s `payload.cwd`. Title = the first `event_msg` whose `payload.type === 'user_message'`, its `message` cut to 60 characters.

- [ ] **Step 1: Write the tests.**
  - Gemini: `{ messages: [{ type: 'user', content: 'hello' }, { type: 'gemini', model: 'gemini-2.5-pro', tokens: { input: 100, output: 20, cached: 50, thoughts: 5, total: 175 } }] }` gives `totals { input: 100, output: 25, cacheRead: 50, cacheWrite: 0, total: 175 }`, title `'hello'`, models `['gemini-2.5-pro']`.
  - Codex: two `token_count` lines, where the second has `total_token_usage { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 300 }`, gives `totals { input: 600, output: 300, cacheRead: 400, cacheWrite: 0, total: 1300 }`.
- [ ] **Step 2: Run** `node test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** both parsers and sources, then append them to `all`.
- [ ] **Step 4: Run** `node test.js`. Expected: `ok`.
- [ ] **Step 5: Commit** `feat: add Gemini CLI and Codex sources (beta)`.

### Task 5: Source switcher, setting, docs and release

**Files:**
- Modify: `extension.js`, `package.json`, `README.md`
- Test: `test.js` (for `pickAuto`), plus a manual check in VS Code

**Interfaces:**
- Consumes: `all` from `sources.js`, and `copilot(storageRoot)`, built in `activate` as `path.dirname(path.dirname(context.storageUri.fsPath))` when `storageUri` exists. Without it (no folder open), fall back to `%APPDATA%/Code/User/workspaceStorage` on Windows, `~/Library/Application Support/Code/User/workspaceStorage` on macOS, or `~/.config/Code/User/workspaceStorage` on Linux.
- Produces: `pickAuto(sources: Array<{ id, sessions: Session[] }>): string | null`, which returns the id whose newest session has the highest `mtime`. Exported from `sources.js` so it can be tested.

Behaviour (from the spec):
- **`package.json`:**
  - Add the setting `contributes.configuration.properties["tokenMeter.source"]`: `"enum": ["auto", "claude-code", "copilot", "continue", "gemini-cli", "codex"]`, `"default": "auto"`, with a description.
  - Rename the command title to `Token Meter: Show sessions`.
  - Add keywords `copilot`, `gemini`, `codex`, `continue`, `ollama`.
  - Apply the name, version and description changes from Global Constraints.
- **Status bar:** `$(pulse) <label without " (beta)"> · <fmt(total)> · <title cut to 24 characters>`. The tooltip adds `Models: a, b` and leaves out the Cache write line when it is 0.
- **Click menu:**
  1. `$(arrow-swap) Switch source (now: <label>)`. Choosing it opens a second menu of `Auto` plus every source whose `available()` is true, each showing its newest session's age. The choice is written to the setting at the user (Global) level, and the pin is cleared.
  2. `Follow latest session`.
  3. This workspace's sessions, then the rest.
  - "This workspace" for Claude Code and Codex = sessions whose `project` matches an open folder via `encode`. For Copilot = sessions from this window's storage hash. Continue and Gemini have no workspace section.
  - The detail line adds the models.
- **Pin key** becomes `tokenMeter.pinned.<sourceId>`. Changing the setting fires `onDidChangeConfiguration`, which refreshes the status bar.
- **`available()`** is true only when that source's `list()` returns at least one session (Review Focus 3).
- **README:** a "Supported tools" table matching the spec's Sources table, adding "Gemini Code Assist extension: not supported (no local token log)". Add the Copilot undercount caveat to Limitations, and replace "Claude Code" with "your AI tool" in the intro and in Use.

- [ ] **Step 1: Write the test.** `pickAuto([{ id: 'a', sessions: [{ mtime: 1 }] }, { id: 'b', sessions: [{ mtime: 5 }] }, { id: 'c', sessions: [] }]) === 'b'`, and `pickAuto([]) === null`.
- [ ] **Step 2: Run** `node test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `pickAuto`, the `extension.js` changes, `package.json` and `README.md`.
- [ ] **Step 4: Run** `node test.js`. Expected: `ok`. Then package and install:
  - `npx @vscode/vsce package` gives `token-meter-for-claude-code-0.1.0.vsix`.
  - `code --install-extension token-meter-for-claude-code-0.1.0.vsix --force`.
  - Manual check after reloading a VS Code window:
    - Switch source lists Claude Code, Copilot Chat and Continue (not Gemini CLI or Codex on this machine).
    - Picking Copilot shows a Copilot chat title and total.
    - Picking Continue shows a `YYYY-MM-DD` day.
    - Auto shows the most recent tool.
- [ ] **Step 5: Commit** `feat: source switcher for multiple AI tools (0.1.0)`, together with the spec and the plan.
