# pi-wookiee — Permission Engine (Cycle 2) — Design

**Date:** 2026-06-02
**Status:** Approved (pending written-spec review)
**Cycle:** 2 of 3 (config loader → **permission engine** → tool suite)
**Depends on:** Cycle 1 (config loader) — consumes `WookieeConfig`, `Decision`,
`appendPermissionRule`, `parseModelRef`.

## Context

The permission engine gates tool execution for `pi-wookiee`. It evaluates the
`permissions` block of `settings.yaml`, optionally consults an LLM judge, and —
when needed — prompts the user. It also exposes an event-bus protocol so other
extensions can (a) opt out of being gated for specific tools and (b) submit
their own permission requests.

Mechanics confirmed during exploration:
- `pi.on("tool_call", async (event, ctx) => …)` runs before execution, may
  `await` UI, and returns `{ block?: boolean; reason?: string }`; `event.input`
  is mutable in place.
- `pi.events.emit/on(channel, data)` is untyped, fire-and-forget.
- There is **no** built-in permission/capability registry — we define the
  protocol.
- Interactive UI via `ctx.ui.custom/select/input/confirm`; gate everything on
  `ctx.hasUI`.

## Goals

- Deterministic, auditable decision pipeline driven by `settings.yaml`.
- Claude-Code-style command handling (split + most-restrictive + danger set).
- Optional cheap LLM judge that can auto-resolve or advise.
- Interactive allow-once / allow-always / deny prompt; allow-always persists via
  Cycle-1 write-back.
- Event-bus protocol for inter-extension opt-out and permission requests.
- Safe headless behavior (no UI ⇒ judge-or-deny, never auto-allow on `ask`).

## Non-goals

- Loading/merging/validating config (Cycle 1).
- Defining or executing tools, or enforcing tool `options` (Cycle 3). The engine
  is tool-agnostic: it reads `tools.<name>` envelope fields
  (`matcher_param`, `path_matcher_param`, `read_only`, `formater`, `display`)
  from `WookieeConfig` to decide *how* to gate, but does not run tools.

## Decisions (resolved with user)

| Topic | Decision |
|---|---|
| Pipeline order | Rules → judge (only when result is `ask`) → interactive prompt. |
| Explicit allow/deny | Final; judge/prompt skipped. |
| Pattern syntax | Paths = minimatch/gitignore globs; commands = Claude-Code-style prefix match with `*`. |
| Command handling | Split on `&& \|\| \| ; newlines`; per-segment match; **most-restrictive** combines (deny > ask > allow); built-in danger set (config-overridable). |
| Rule combination | Evaluate `paths` rules AND tool-category rules; **most-restrictive wins**. Shell additionally best-effort extracts file paths from segments and checks them against `paths`. |
| No-UI behavior | Run judge if enabled (honor allow/deny); otherwise DENY with reason. |
| Allow-once persistence | Session custom entries via `appendEntry`; reconstructed on `session_start`/`session_tree` (survives resume/fork). |
| Allow-always persistence | Project `settings.yaml` via Cycle-1 `appendPermissionRule`. |
| Event-bus protocol | Channels below; unclaimed tool ⇒ engine takes over. |
| Judge contract | Strict JSON `{action, suggestion?, reason}`; parse/timeout failure ⇒ `suggest`. |

## Decision pipeline

```
on tool_call (async):
  if tool claimed by another extension (bus) → return undefined (do not gate)
  if tool disabled in config                 → block { reason: "tool disabled" }

  decision = combineMostRestrictive(
      matchPathRules(paths, resolve(path_matcher_param value)),
      matchToolRules(tools.<name> category, matcher_param value),
      shellExtras(if tool is shell: split → per-segment prefix match,
                  extracted-path checks vs paths, builtin danger set)
  )                                     # deny > ask > allow ; default = ask

  if decision == allow → ALLOW
  if decision == deny  → BLOCK(reason → LLM)
  # decision == ask (explicit or default):
  if judge.enabled:
     j = judge(tool, params, reason, matchedRules, cwd)
     if j.action == allow → ALLOW
     if j.action == deny  → BLOCK(j.reason → LLM)
     # j.action == suggest → carry suggestion into prompt
  if !ctx.hasUI → BLOCK(reason → LLM)
  choice = prompt(formatted display, judge suggestion?)
     allow once   → ALLOW + record session grant (appendEntry)
     allow always → derive+edit pattern → appendPermissionRule(project) → ALLOW
     deny         → BLOCK(user reason → LLM)
```

`combineMostRestrictive` short-circuits on `deny`. A session allow-once grant
matching the current `(tool, matched value)` is consulted before prompting (and
counts as `allow`).

### Rule matching detail

- **`paths` category**: applies to the value resolved from the tool's
  `path_matcher_param`. The value is resolved to an absolute path (expand `~`,
  resolve relative to `cwd`); patterns are minimatch globs (`./**`, `~/.env`,
  `/tmp/**`). For array matchers (`edits[].path`) every element is checked; the
  combined result is most-restrictive across elements.
- **tool category** (e.g. `shell`): the category named to match a tool's
  `matcher_param` group. Commands use prefix matching: a rule `git push` matches
  `git push origin main`; `*` is a wildcard segment (`npm run test*`).
- **shell path extraction** is best-effort and documented as heuristic: tokenize
  each split segment, treat non-flag tokens that look like paths (contain `/` or
  `~` or exist on disk) as candidate paths, and check them against `paths`. It
  never *grants* — it can only tighten to `deny`/`ask`.
- **Fail-open guard (inherited from Cycle 1):** an unmatched or malformed rule
  never yields `allow`; the floor is `ask`.

### Built-in danger set

A small, documented array of always-`deny` command patterns (e.g. `rm -rf /`
and root/`~` variants, `:(){ :|:& };:`, `mkfs*`, `dd of=/dev/*`). Merged with
user rules; user config can override an entry to `ask`/`allow` explicitly
(most-restrictive still applies unless the user’s rule is more permissive *and*
later — last-match-wins within the merged ordered list, then most-restrictive
across categories). Surfaced in docs so it is never a surprise.

## Event-bus protocol

Typed conventions over `pi.events`:

- **Claim (opt-out)** — `emit("wookiee:permissions:claim", { extensionId: string, tools: string[] })`.
  Emitted by other extensions in their factory or `session_start`. The engine
  maintains a claim registry; a claimed tool is not gated by us. On our
  `session_start` we `emit("wookiee:permissions:ready")` so late-loading
  extensions can (re)claim. **Default: unclaimed ⇒ engine gates.**
- **Request** — `emit("wookiee:permissions:request", { requestId, tool, params, reason?, replyChannel? })`.
- **Result** — engine replies `emit(replyChannel ?? "wookiee:permissions:result", { requestId, decision: "allow"|"deny", reason? })`.
- **Convenience** — exported `requestPermission(pi, opts): Promise<{decision, reason?}>`
  wraps emit + one-shot listener on the result channel + timeout. The raw
  channels remain the source of truth for non-importing consumers.

Channel names are namespaced `wookiee:permissions:*` and documented as the
public contract.

## LLM judge

- Model resolved via `parseModelRef(config.permissions.llm_judge.model)` →
  `ctx.modelRegistry.find(provider, modelId)` →
  `getApiKeyAndHeaders(model)` → `complete(model, context, { apiKey, headers })`
  from `@earendil-works/pi-ai`.
- Fixed system prompt instructs strict JSON output:
  `{ "action": "allow"|"deny"|"suggest", "suggestion"?: "allow"|"deny", "reason": string }`.
- User content = concise summary: tool name, params (redacted/truncated),
  `reason` param, the matched rule(s), and `cwd`.
- Robustness: JSON parse failure, model-not-found, missing API key, timeout, or
  error → treated as `suggest` (falls to prompt; deny in no-UI) + a warning
  diagnostic. A per-session cache keyed by `(tool, normalized-params)` avoids
  repeat calls.

## Prompt UX & formatter

- Interactive overlay via `ctx.ui.custom({ overlay: true })` (fallback
  `ctx.ui.select`) rendering the **formatted tool display** plus the judge’s
  suggestion + reason when present. Choices: **Allow once · Allow always ·
  Deny**.
- **Deny** optionally collects a reason (`ctx.ui.input`); the reason is returned
  as the block `reason` so the model sees why.
- **Allow always** derives a candidate pattern (commands → prefix form such as
  `git push *`; paths → the matched absolute/`~`-relative path), shows it
  pre-filled in an editable input, then writes it to project `settings.yaml`
  via `appendPermissionRule`. Future matching uses last-match-wins so the new
  project rule takes precedence.

### Formatter templating

- Placeholder syntax `{{ path }}` over a context object:
  - `tool.name`
  - `tool.param.<name>.name` (literal key) and `tool.param.<name>.value`
  - `match.param.name` / `match.param.value` (the `matcher_param` and its
    resolved value)
  - array-flatten form `tool.param.edits[].path` / `match.param.value` for array
    matchers — element values joined by `, `.
- Tiny hand-rolled resolver (dotted paths + `[]` flatten). Missing keys render
  empty + a single warning diagnostic. Default template:
  `"{{tool.name}}({{match.param.name}}={{match.param.value}})\n ⎿ {{tool.param.reason.value}}"`.
- The renderer is **shared with Cycle 3** (collapsed tool display in the TUI).

## Persistence & reconstruction

- **Allow-once grants** stored via `pi.appendEntry("wookiee:grant", { tool, matchedValue, category, ts })`.
  Reconstructed by walking `ctx.sessionManager.getBranch()` on `session_start`
  and `session_tree`. Never written to `settings.yaml`.
- **Allow-always** → `appendPermissionRule` (project scope) from Cycle 1.
- The claim registry is rebuilt each session via the `ready` re-broadcast.

## Module layout

```
src/permissions/
  index.ts      # wiring: tool_call handler, bus listeners, session_start reconstruct
  engine.ts     # pipeline + combineMostRestrictive
  matchers.ts   # path glob matcher, command prefix matcher, splitter, danger set
  judge.ts      # LLM judge call + JSON protocol + cache
  prompt.ts     # interactive overlay, pattern derivation/edit
  formatter.ts  # {{…}} resolver (shared with Cycle 3)
  bus.ts        # claim registry, request/response, requestPermission helper
  grants.ts     # allow-once session grants (append + reconstruct)
  *.test.ts
```

## Testing

`*.test.ts` via `npx tsx` (node:test + node:assert/strict):

- **Matchers:** path globs (`./**`, `~/.env`, `/tmp/**`), command prefix
  (`git push`, `npm run test*`), splitting on all operators, danger-set hits.
- **Combine:** most-restrictive across paths + tool categories; shell
  path-extraction tightening; deny short-circuit.
- **Pipeline:** state machine with a mocked judge and mocked UI — explicit
  allow/deny skip judge; `ask` → judge allow/deny/suggest → prompt; no-UI
  judge-or-deny; allow-once grant consulted before prompting.
- **Judge:** JSON parse success/failure, timeout/error → `suggest`; cache hit.
- **Formatter:** dotted + `[]` flatten rendering; missing key → empty + warning.
- **Bus:** claim suppresses gating; request/response correlation via requestId;
  `requestPermission` timeout.
- **Grants:** reconstruction across a branch; survives a simulated fork.
- **Fail-open invariant:** malformed/absent rule never yields `allow`.

## Risks / open items

- **Shell path extraction is heuristic** — documented as best-effort; it can
  only tighten, never grant. Edge cases (quoting, subshells, env expansion) may
  miss a path; the `shell` category + danger set + judge remain backstops.
- **Judge latency/cost** — mitigated by running only on `ask` and per-session
  caching; the judge model should be a cheap/fast one per `settings.yaml`.
- **Claim timing** — relies on other extensions claiming before the first gated
  `tool_call` (which only happens after user input); the `ready` re-broadcast
  covers late loaders.
```
