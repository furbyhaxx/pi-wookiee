# pi-wookiee — Tool Suite (Cycle 3) — Design

**Date:** 2026-06-02
**Status:** Approved (pending written-spec review)
**Cycle:** 3 of 3 (config loader → permission engine → **tool suite**)
**Depends on:** Cycle 1 (config: `WookieeConfig`, `ToolConfig`, parse helpers,
`registerToolOptionsSchema`) and Cycle 2 (permission engine gates these tools by
name; shared `formatter`).

## Context

The tool suite replaces pi's built-in tools with advanced versions combining
pi's battle-tested behavior, the user's ideas, and patterns from the
`emanuelcasco/pi-mono-extensions` multi-edit and `furbyhaxx/pi-unified-exec`
process model. All tools carry a required `reason`, are config-driven
(`tools.<name>`), and are gated by the Cycle-2 permission engine.

Relevant mechanics (from exploration):
- Built-in factories `createReadTool/createWriteTool/createEditTool/createGrepTool/createFindTool/createLsTool`
  accept pluggable `operations`; truncation via `truncateHead/truncateTail`;
  `withFileMutationQueue(absPath, fn)` serializes same-file writes.
- Override/replace: register a tool name and drop built-ins from the active set
  via `pi.setActiveTools(...)` on `session_start` (and `session_tree`).
- pi's `bash` tool is synchronous; **there is no native background/monitor/
  scheduler** — wookiee implements its own process runtime.
- Async injection to the agent uses `pi.sendMessage(... , { triggerTurn, deliverAs })`
  / `pi.sendUserMessage(...)`; custom message entries via `appendCustomMessageEntry`.

## Goals

- Six replacement tools (`file_read`, `file_write`, `file_edit`, `find`, `grep`,
  `shell`) plus shell management tools (`shells`, `shell_write`) and a `/tasks`
  TUI.
- Required `reason` on every tool, surfaced via the shared formatter.
- Config-driven enable/limits/display per `settings.yaml`.
- A `shell` tool unifying oneshot / background / monitor / wait, backed by a
  fresh process runtime with optional PTY and interactive stdin.

## Non-goals

- Config loading/merge/validation (Cycle 1).
- Permission evaluation/prompting/judge (Cycle 2). Tools expose config envelope
  fields the engine reads; they do not gate themselves.

## Decisions (resolved with user)

| Topic | Decision |
|---|---|
| Tool names | `file_read`, `file_write`, `file_edit`, `find`, `grep`, `shell` (replaces bash). |
| Built-in removal | Drop all 7 built-ins (`read/write/edit/bash/find/grep/ls`) from the active set on `session_start`/`session_tree`; register ours. |
| `reason` param | Required `string` on every tool. |
| Image scaling | `sharp` downscale to `max_image_size` (default 2000×2000, capped by provider/model max); inline content parts. |
| Multi-edit scope | `edits[]` only (`{path, oldText, newText}`); preflight + rollback + mutation queue. |
| shell `background` | Returns `{taskId, outputPath}`; injects a message to the agent on process exit; output readable via `outputPath`. |
| shell `wait` | `command`=taskId → await that task (≤ timeout) and return its result; empty → schedule a wakeup after `timeout`. |
| shell `monitor` | Stream each matched stdout line as a chat message (batched ~200ms, follow-up delivery); auto-stop if flooded. |
| Task management | Human `/tasks` interactive TUI **and** LLM `shells(action: list\|stop\|output, …)` tool. |
| Interactive stdin | `shell_write(session_id, chars \| chars_b64, yield?)`; mirrors unified-exec (C-escapes/base64, no auto-newline). |
| Process runtime | Fresh minimal implementation, **with** PTY: background/monitor sessions allocate a PTY via optional `node-pty` when available, else pipes + warning. |
| Concurrency caps | `background` max_concurrent 10; `monitor` max_concurrent 2 (from config). |
| oneshot timeout | default 2m, max 10m (from config; humantime). |

## Tool inventory

### `file_read` (config key `read`)
- Params: `path: string`, `offset?: number`, `limit?: number`, `reason: string`.
- Behavior: if `path` is a directory → directory listing (reuse `ls` operations);
  if an image (`jpg/png/gif/webp`) → `sharp`-downscale to `max_image_size`
  (capped by provider/model max) and return as inline image content; else text
  read with `truncateHead`, honoring `options.limit.default_lines` (2000),
  `max_lines` (5000), `max_size` (50KB).
- Reuses pi's read/ls operations + truncation utils; adds scaling + dir listing.
- `matcher_param: path`, `path_matcher_param: path`, `read_only: true`.

### `file_write` (config key `write`)
- Params: `path: string`, `content: string`, `reason: string`.
- Wraps `createWriteTool` operations; `withFileMutationQueue`.
- `matcher_param: path`, `path_matcher_param: path`.

### `file_edit` (config key `edit`)
- Params: `edits: Array<{ path: string; oldText: string; newText: string }>`, `reason: string`.
- Ports the multi-edit algorithm: preflight on a virtual workspace (sequential
  occurrence matching, uniqueness checks), then apply with rollback-on-error;
  per-file serialization via `withFileMutationQueue`. Returns combined diff +
  `firstChangedLine` in `details`.
- `matcher_param: edits[].path`, `path_matcher_param: edits[].path`.

### `find` (config key `find`)
- Params: `pattern: string`, `path?: string`, `limit?: number`, `reason: string`.
- Wraps `createFindTool`; enforces `options.limit` (`default_matches` 20,
  `max_matches` 100, `max_size` 50KB). `read_only: true`.

### `grep` (config key `grep`)
- Params: `pattern: string`, `path?: string`, `glob?: string`, `reason: string` (+ pi grep flags).
- Wraps `createGrepTool`; enforces `options.limit` (same shape as find).
  `read_only: true`.

### `shell` (config key `shell`)
- Params: `command: string`, `type: "oneshot" | "background" | "monitor" | "wait"` (StringEnum),
  `timeout?: humantime`, `reason: string`. For `wait`, `command` may be a
  `taskId` (or empty to schedule a wakeup).
- `matcher_param: command`, `path_matcher_param: command` (engine does shell
  splitting + best-effort path extraction — Cycle 2).
- Per-type behavior:
  - **oneshot** — synchronous exec via pipes; blocks until exit or `timeout`
    (default 2m, max 10m); `truncateTail` output; returns exit code + output.
  - **background** — spawn a PTY (or pipe fallback) session in the store
    (cap 10); after a short yield return `{ taskId, outputPath, running }`. On
    process exit, inject `pi.sendMessage({...}, { triggerTurn, deliverAs })` with
    exit code + output tail + `outputPath`, re-invoking the agent. Full output
    mirrored to `outputPath` (readable via `file_read`).
  - **monitor** — spawn a session (cap 2); stream each matched stdout line as a
    chat message (batched ~200ms, delivered as follow-up, not steering); runs
    until exit/stop/timeout; auto-stops if output floods. The command supplies
    its own filter (e.g. `| grep`).
  - **wait** — if `command` names a live `taskId` → await its exit (≤ `timeout`)
    and return its collected output; if empty → schedule a wakeup after
    `timeout` (a timer injects a follow-up message to re-invoke the agent).

### `shell_write` (management)
- Params: `session_id: <taskId>`, `chars?: string` (C-escapes: `\n`, `\x03`
  for Ctrl-C, `\u…`), `chars_b64?: string` (raw bytes; mutually exclusive with
  `chars`), `yield_ms?: number`, `reason: string`.
- Writes to the session's stdin/PTY (no auto-newline; caller includes `\n`),
  optionally yields to collect immediate output. Gated like `shell`.

### `shells` (management)
- Params: `action: "list" | "stop" | "output"` (StringEnum), `session_id?: <taskId>`,
  `signal?: string`, `reason: string`.
- `list` (read-only) → running/exited sessions + status; `stop` → SIGTERM→SIGKILL
  escalation; `output` → collected output (or tail) for a session.

### `/tasks` (human command)
- Interactive TUI (`ctx.ui.custom` / `select`) listing running + recently-exited
  sessions with id/status/command, allowing inspect (log/output) and kill.
  Optional `aboveEditor` widget showing live session count.

## Process runtime (fresh, with PTY)

```
src/tools/shell/runtime/
  spawn.ts     # SpawnedChild abstraction: PTY (optional node-pty) | pipes;
               # detached process group for group-kill; xterm-256color PTY
  session.ts   # ExecSession: id, pid, command, cwd, tty, startedAt, logPath,
               # exit state, output buffer, stdin write(), onData/onExit
  store.ts     # SessionStore: Map<taskId, ExecSession>, monotonic ids,
               # max-concurrent caps per type, LRU/exited reaping, terminateAll
  buffer.ts    # head+tail buffer (keep first+last N, drop middle)
  collect.ts   # bounded "yield" collection (drain + wait for output/exit/deadline)
  escalate.ts  # kill SIGTERM → wait 2s → SIGKILL; group kill via -pid
```

- PTY is used for `background`/`monitor` when `node-pty-prebuilt-multiarch` loads;
  otherwise pipes + a one-time warning. `oneshot` uses pipes.
- Every byte mirrored to `outputPath` (a temp log file); the agent sees a
  truncated tail, can `file_read` the full file.
- Cleanup: `terminateAll()` on `session_shutdown`; reaping on `list`.

## Cross-cutting

### `reason` + schema
- A shared helper injects the required `reason: string` into each tool's schema
  and strips it before delegating to any wrapped built-in `execute`.

### Display / formatter (reuse Cycle 2)
- `renderCall` renders the tool's `formater` template (Cycle-2 formatter) for the
  collapsed line; `renderResult` honors `display: collapsed|expanded`. Where a
  wrapped built-in's `details` shape is preserved, built-in renderers may be
  inherited by omitting custom renderers.

### Options validation
- Each tool registers its `options` schema via `registerToolOptionsSchema`
  (Cycle-1 hook) so the loader can warn on bad tool options. Humantime/size
  values parsed with Cycle-1 `parseDuration`/`parseSize`/`parseDimensions`.

### Replacement & enablement
- On `session_start`/`session_tree`: compute active tools = (built-ins minus the
  7 replaced) + enabled wookiee tools, via `setActiveTools`. Tools with
  `enabled: false` in config are not registered/activated.

### Permission integration
- Tools do not gate themselves. The Cycle-2 engine intercepts `tool_call` by
  name using each tool's config envelope (`matcher_param`, `path_matcher_param`,
  `read_only`). `shell_write` and `shells stop`/`output` are gated; `shells list`
  is read-only.

## Dependencies

- `sharp` (image scaling) — required for `file_read` image behavior.
- `node-pty-prebuilt-multiarch` — **optional**; enables PTY for background/monitor.
- `yaml`, `tsx`, `typebox`, pi cores (shared with Cycles 1–2).

## Module layout

```
src/tools/
  index.ts             # register all tools, replacement on session_start, /tasks, options schemas
  reason.ts            # shared reason param helper
  display.ts           # renderCall/renderResult via Cycle-2 formatter
  file-read.ts  file-write.ts  file-edit.ts  find.ts  grep.ts
  image.ts             # sharp scaling (capability-checked)
  shell/
    index.ts           # shell (type dispatch), shells, shell_write tools
    oneshot.ts  background.ts  monitor.ts  wait.ts
    tasks-tui.ts       # /tasks command + widget
    runtime/ (spawn, session, store, buffer, collect, escalate)
  options-schemas.ts
  *.test.ts
```

## Testing

`*.test.ts` via `npx tsx` (node:test + node:assert/strict):

- **Replacement:** session_start drops the 7 built-ins; only enabled wookiee
  tools active; `enabled:false` omits a tool.
- **reason:** schema requires it; stripped before delegating to built-ins.
- **file_read:** text truncation + limits; directory listing; image scaling
  (sharp mocked) honoring max_image_size/provider cap.
- **file_edit:** multi-edit preflight/rollback/queue; oldText uniqueness; partial
  batch failure semantics.
- **find/grep:** limit + size enforcement, truncation.
- **shell oneshot:** exit code, timeout kill, output truncation.
- **shell background:** returns taskId/outputPath; notify-on-exit injection;
  concurrency cap (11th rejected).
- **shell monitor:** matched-line streaming, flood auto-stop, cap (3rd rejected).
- **shell wait:** join returns task output; empty schedules a wakeup.
- **shell_write:** chars C-escape decode (incl. `\x03`), chars_b64, stdin write,
  no auto-newline, poll/yield.
- **shells:** list/stop(escalation)/output.
- **runtime:** spawn pipe + PTY (node-pty mocked/optional); head+tail buffer
  retention; SIGTERM→SIGKILL escalation; terminateAll on shutdown; group kill.
- **display:** formatter rendering for collapsed/expanded.

## Risks / open items

- **Native deps:** `sharp` (required) and `node-pty-prebuilt-multiarch`
  (optional) are native; the plan must handle install/build across platforms and
  degrade gracefully (PTY → pipes + warning; if `sharp` missing, `file_read`
  image path errors with a clear message — finalize behavior in the plan).
- **Async injection timing:** background notify-on-exit and `wait`'s scheduled
  wakeup inject messages; must handle the agent being mid-stream
  (`deliverAs: "followUp"`/`"nextTurn"`) vs idle. Validate against the explored
  `sendMessage`/`sendUserMessage` contracts during implementation.
- **monitor noise:** per-line streaming can spam; mitigated by ~200ms batching,
  follow-up (non-steering) delivery, and flood auto-stop — thresholds tuned in
  the plan.
- **PTY everywhere for background:** per user direction, background/monitor
  prefer a PTY; environments without `node-pty` fall back to pipes (interactive
  fidelity reduced) with a one-time warning.
```
