# Claude Code Tool List

Complete reference for all tools available to the Claude Code agent (claude-sonnet-4-6). Includes exact names, descriptions, parameters with types, and result schemas.

---

## 1. `Agent`

**Description:** Launch a new agent to handle complex, multi-step tasks. Each agent type has specific capabilities and tools available to it.

**Available agent types:**
- `claude` — Catch-all agent with all tools (`*`)
- `claude-code-guide` — Questions about Claude Code CLI, Claude Agent SDK, Claude API (Tools: Bash, Read, WebFetch, WebSearch)
- `Explore` — Fast read-only search agent for locating code. Use for file pattern searches, grepping symbols, or answering "where is X defined". Do NOT use for code review or open-ended analysis. (Tools: all except Agent, ExitPlanMode, Edit, Write, NotebookEdit)
- `general-purpose` — Research, complex questions, multi-step tasks (Tools: `*`)
- `hookify:conversation-analyzer` — Analyze conversation transcripts to find behaviors worth preventing with hooks
- `Plan` — Software architect agent for designing implementation plans (Tools: all except Agent, ExitPlanMode, Edit, Write, NotebookEdit)
- `statusline-setup` — Configure the Claude Code status line setting (Tools: Read, Edit)

**Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `description` | `string` | yes | A short (3-5 word) description of the task |
| `prompt` | `string` | yes | The task for the agent to perform. Must be fully self-contained — the agent has no conversation context. |
| `subagent_type` | `string` (enum) | no | One of: `claude`, `claude-code-guide`, `Explore`, `general-purpose`, `hookify:conversation-analyzer`, `Plan`, `statusline-setup` |
| `isolation` | `"worktree"` | no | Creates a temporary git worktree so the agent works on an isolated copy of the repo |
| `model` | `string` (enum) | no | Override model for this agent. One of: `sonnet`, `opus`, `haiku` |
| `run_in_background` | `boolean` | no | If true, runs the agent in the background; you are notified when it completes |

**Result:** A single message string returned by the agent. Not visible to the user directly — must be relayed.

---

## 2. `AskUserQuestion`

**Description:** Present structured multiple-choice questions to the user when a decision is genuinely theirs to make and cannot be resolved from context or sensible defaults.

**Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `questions` | `array` (1–4 items) | yes | Array of question objects |
| `questions[].question` | `string` | yes | The complete question text, ending with `?` |
| `questions[].header` | `string` (max 12 chars) | yes | Very short chip/tag label shown in UI |
| `questions[].options` | `array` (2–4 items) | yes | Available choices — mutually exclusive unless `multiSelect` is true. No "Other" needed; provided automatically. |
| `questions[].options[].label` | `string` (1-5 words) | yes | Display text for the option |
| `questions[].options[].description` | `string` | yes | Explanation of the option's meaning or implications |
| `questions[].options[].preview` | `string` | no | Optional markdown/code preview rendered when option is focused (single-select only) |
| `questions[].multiSelect` | `boolean` | no | If true, allows multiple options to be selected (default: false) |
| `annotations` | `object` | no | Per-question annotations from the user (keyed by question text), each with optional `notes` and `preview` |
| `metadata` | `object` | no | Optional tracking metadata: `{ source: string }` |

**Result:**

```json
{
  "answers": {
    "<question text>": "<selected option label or comma-separated labels if multiSelect>"
  },
  "annotations": {
    "<question text>": { "notes": "...", "preview": "..." }
  }
}
```

---

## 3. `Bash`

**Description:** Execute a bash command and return its output. Working directory persists between calls; shell state does not. Initialized from user's profile (bash or zsh).

**Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `command` | `string` | yes | The shell command to execute |
| `description` | `string` | yes | Clear, concise description of what this command does in active voice |
| `run_in_background` | `boolean` | no | If true, runs in background; notified when complete |
| `timeout` | `number` | no | Timeout in milliseconds (max 600000 = 10 min; default 120000 = 2 min) |
| `dangerouslyDisableSandbox` | `boolean` | no | Override sandbox mode and run without sandboxing |

**Result:**

```
stdout output as string (may include stderr mixed in or separate)
```

On timeout or error: error message string.

---

## 4. `Edit`

**Description:** Perform exact string replacements in files. Requires having read the file first (via `Read`). Fails if `old_string` is not unique.

**Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `file_path` | `string` (absolute path) | yes | Absolute path to the file to modify |
| `old_string` | `string` | yes | The exact text to replace — must be unique in the file, or use `replace_all` |
| `new_string` | `string` | yes | The replacement text (must differ from `old_string`) |
| `replace_all` | `boolean` | no | If true, replaces every occurrence of `old_string` (default: false) |

**Result:** Success confirmation or error message if `old_string` not found / not unique.

---

## 5. `Read`

**Description:** Read a file from the local filesystem. Returns content in `cat -n` format (line numbers starting at 1). Supports text files, images (PNG/JPG/etc.), PDFs, and Jupyter notebooks (`.ipynb`).

**Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `file_path` | `string` (absolute path) | yes | Absolute path to the file to read |
| `limit` | `integer` (> 0) | no | Number of lines to read. Use for large files. |
| `offset` | `integer` (≥ 0) | no | Line number to start reading from (use with `limit`) |
| `pages` | `string` | no | Page range for PDF files only (e.g. `"1-5"`, `"3"`, `"10-20"`). Max 20 pages per request. |

**Result:**

- Text files: contents with line-number prefix (`N\t<content>`)
- Images: visual content rendered for multimodal model
- PDFs: text extracted from specified pages
- Notebooks: all cells with outputs combined
- Non-existent file: error message

---

## 6. `Write`

**Description:** Write (create or overwrite) a file on the local filesystem. For existing files, must read first. Prefer `Edit` for modifications — `Write` is for new files or complete rewrites.

**Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `file_path` | `string` (absolute path) | yes | Absolute path to the file to write |
| `content` | `string` | yes | The content to write |

**Result:** Success confirmation or error message.

---

## 7. `ScheduleWakeup`

**Description:** Schedule a future wake-up in `/loop` dynamic mode. Self-pace iterations of a recurring task. Do NOT use to poll for harness-tracked background work — use long fallback delays (1200s+) for those. Only for externally-tracked work (CI, deploys, remote queues) or genuine idle loops.

**Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `delaySeconds` | `number` | yes | Seconds from now to wake up. Clamped to [60, 3600]. |
| `prompt` | `string` | yes | The `/loop` input to fire on wake-up. Pass same prompt each turn to continue the loop, or `<<autonomous-loop-dynamic>>` for autonomous loops. |
| `reason` | `string` | yes | One short sentence explaining the chosen delay (shown to user). Be specific: "watching CI run" not "waiting". |

**Result:** Schedules the wake-up; no direct return value.

---

## 8. `Skill`

**Description:** Execute a skill (slash command) within the main conversation. Skills provide specialized capabilities and domain knowledge. Must be invoked BEFORE any other response when a skill applies.

**Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `skill` | `string` | yes | Exact name of an available skill (no leading slash). For plugin-namespaced skills use `plugin:skill` form. |
| `args` | `string` | no | Optional arguments to pass to the skill |

**Result:** Skill content is loaded and presented inline; follow it directly.

---

## 9. `ToolSearch`

**Description:** Fetch full schema definitions for deferred tools (tools whose schemas are not loaded by default). Tools appear by name in `<system-reminder>` messages. Must be called before invoking any deferred tool.

**Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `query` | `string` | yes | Query to find deferred tools. Forms: `"select:ToolA,ToolB"` for exact lookup; keyword string for fuzzy search (e.g. `"notebook jupyter"`, `"+slack send"`) |
| `max_results` | `number` | no | Maximum results to return (default: 5) |

**Result:**

```xml
<functions>
  <function>{"description": "...", "name": "...", "parameters": {...}}</function>
  ...
</functions>
```

---

## 10. `Workflow`

**Description:** Execute a deterministic multi-agent orchestration workflow script. Returns immediately with a task ID; notified when complete. Only invoke when user has explicitly opted into multi-agent orchestration (ultracode, direct request, named workflow, or applicable skill).

**Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `script` | `string` (max 524288 chars) | no* | Inline workflow script. Must begin with `export const meta = { name, description, phases }` (pure literal). |
| `scriptPath` | `string` | no* | Path to a previously-persisted workflow script file. Takes precedence over `script`. |
| `name` | `string` | no* | Name of a predefined/saved workflow from `.claude/workflows/` |
| `args` | `any` | no | Input value exposed as global `args` in the script. Pass arrays/objects as actual JSON, NOT JSON-encoded strings. |
| `resumeFromRunId` | `string` (pattern: `wf_[a-z0-9-]{6,}`) | no | Run ID of a prior invocation to resume. Completed unchanged `agent()` calls return cached results. |
| `description` | `string` | no | Ignored — set description in the script's `meta` block |
| `title` | `string` | no | Ignored — set title in the script's `meta` block |

*At least one of `script`, `scriptPath`, or `name` must be provided.

**Script API (available inside the script body):**

| Symbol | Signature | Description |
|--------|-----------|-------------|
| `agent` | `(prompt, opts?) => Promise<any>` | Spawn a subagent. `opts`: `{ label, phase, schema, model, isolation, agentType }`. Without `schema` returns string; with JSON Schema `schema` returns validated object. |
| `pipeline` | `(items, ...stages) => Promise<any[]>` | Run each item through stages with no barrier — default for multi-stage work. Each stage: `(prevResult, originalItem, index) => Promise<any>`. |
| `parallel` | `(thunks) => Promise<any[]>` | Run all thunks concurrently (barrier — awaits all). Thunks that throw resolve to `null`. |
| `log` | `(message) => void` | Emit a progress message to the user |
| `phase` | `(title) => void` | Start a new named phase in the progress display |
| `workflow` | `(nameOrRef, args?) => Promise<any>` | Run a child workflow inline. One level of nesting only. |
| `args` | `any` | The `args` value passed to this workflow invocation |
| `budget` | `{ total: number\|null, spent(): number, remaining(): number }` | Token budget for this turn |

**Constraints:**
- Scripts are plain JavaScript (no TypeScript)
- `Date.now()`, `Math.random()`, argless `new Date()` throw (breaks resume)
- No filesystem or Node.js API access in scripts
- Concurrent agent cap: `min(16, cpu_cores - 2)` per workflow
- Total agent cap: 1000 per workflow

**Result:** Task ID (`wf_...`) returned immediately. Final result available when notified.

---

## Deferred Tools (loaded via `ToolSearch`)

These tools are available by name but schemas must be fetched via `ToolSearch` before use:

| Tool Name | Purpose |
|-----------|---------|
| `CronCreate` | Create a cron-scheduled recurring task |
| `CronDelete` | Delete a cron job |
| `CronList` | List all cron jobs |
| `EnterPlanMode` | Switch into plan mode for architectural planning |
| `EnterWorktree` | Enter a git worktree |
| `ExitPlanMode` | Exit plan mode and present the plan for approval |
| `ExitWorktree` | Exit a git worktree |
| `LSP` | Language Server Protocol operations (symbols, diagnostics, hover, etc.) |
| `ListMcpResourcesTool` | List available MCP resources |
| `Monitor` | Stream events from a background process (each stdout line is a notification) |
| `NotebookEdit` | Edit Jupyter notebook cells |
| `PushNotification` | Send a push notification |
| `ReadMcpResourceTool` | Read an MCP resource |
| `RemoteTrigger` | Trigger a remote action |
| `TaskCreate` | Create a task for tracking work in the current session |
| `TaskGet` | Get a specific task by ID |
| `TaskList` | List all current tasks |
| `TaskOutput` | Get output from a running task |
| `TaskStop` | Stop a running task |
| `TaskUpdate` | Update a task's status or details |
| `WebFetch` | Fetch content from a URL |
| `WebSearch` | Search the web |

---

## MCP Tools (deferred, plugin-namespaced)

### Gmail (`mcp__claude_ai_Gmail__*`)
| Tool | Description |
|------|-------------|
| `mcp__claude_ai_Gmail__authenticate` | Authenticate with Gmail |
| `mcp__claude_ai_Gmail__complete_authentication` | Complete Gmail OAuth flow |

### Google Calendar (`mcp__claude_ai_Google_Calendar__*`)
| Tool | Description |
|------|-------------|
| `mcp__claude_ai_Google_Calendar__authenticate` | Authenticate with Google Calendar |
| `mcp__claude_ai_Google_Calendar__complete_authentication` | Complete Google Calendar OAuth flow |

### Google Drive (`mcp__claude_ai_Google_Drive__*`)
| Tool | Description |
|------|-------------|
| `mcp__claude_ai_Google_Drive__authenticate` | Authenticate with Google Drive |
| `mcp__claude_ai_Google_Drive__complete_authentication` | Complete Google Drive OAuth flow |

### Microsoft Docs (`mcp__plugin_microsoft-docs_microsoft-learn__*`)
| Tool | Description |
|------|-------------|
| `mcp__plugin_microsoft-docs_microsoft-learn__microsoft_docs_search` | Search Microsoft/Azure docs — returns up to 10 chunks (max 500 tokens each) with title, URL, excerpt |
| `mcp__plugin_microsoft-docs_microsoft-learn__microsoft_docs_fetch` | Fetch full Microsoft docs page as markdown given a URL |
| `mcp__plugin_microsoft-docs_microsoft-learn__microsoft_code_sample_search` | Search for code samples in Microsoft Learn docs — up to 20 results; optional `language` filter |

### Playwright (`mcp__plugin_playwright_playwright__*`)
| Tool | Description |
|------|-------------|
| `mcp__plugin_playwright_playwright__browser_navigate` | Navigate to a URL |
| `mcp__plugin_playwright_playwright__browser_navigate_back` | Navigate back in browser history |
| `mcp__plugin_playwright_playwright__browser_click` | Click an element |
| `mcp__plugin_playwright_playwright__browser_type` | Type text into an element |
| `mcp__plugin_playwright_playwright__browser_fill_form` | Fill a form |
| `mcp__plugin_playwright_playwright__browser_select_option` | Select an option from a dropdown |
| `mcp__plugin_playwright_playwright__browser_press_key` | Press a keyboard key |
| `mcp__plugin_playwright_playwright__browser_hover` | Hover over an element |
| `mcp__plugin_playwright_playwright__browser_drag` | Drag an element |
| `mcp__plugin_playwright_playwright__browser_drop` | Drop a dragged element |
| `mcp__plugin_playwright_playwright__browser_file_upload` | Upload a file |
| `mcp__plugin_playwright_playwright__browser_snapshot` | Capture accessibility snapshot of the page |
| `mcp__plugin_playwright_playwright__browser_take_screenshot` | Take a screenshot |
| `mcp__plugin_playwright_playwright__browser_evaluate` | Evaluate JavaScript in the browser context |
| `mcp__plugin_playwright_playwright__browser_run_code_unsafe` | Run arbitrary code in the browser (unsafe) |
| `mcp__plugin_playwright_playwright__browser_console_messages` | Get browser console messages |
| `mcp__plugin_playwright_playwright__browser_network_request` | Make a network request |
| `mcp__plugin_playwright_playwright__browser_network_requests` | Get all network requests |
| `mcp__plugin_playwright_playwright__browser_wait_for` | Wait for a condition |
| `mcp__plugin_playwright_playwright__browser_handle_dialog` | Handle a browser dialog (alert/confirm/prompt) |
| `mcp__plugin_playwright_playwright__browser_resize` | Resize the browser viewport |
| `mcp__plugin_playwright_playwright__browser_tabs` | List or manage browser tabs |
| `mcp__plugin_playwright_playwright__browser_close` | Close the browser |

---

## Notes

- **Deferred tools** appear by name in `<system-reminder>` blocks but have no loaded schema. Always call `ToolSearch` with `"select:<name>"` before invoking them.
- **MCP tools** follow the same deferred pattern — fetch schemas before use.
- **`Edit` requires `Read` first** — the harness enforces this and will error if you skip the read.
- **`Write` on existing files requires `Read` first** — same enforcement.
- Parallel tool calls are supported: independent calls in the same response execute concurrently.
