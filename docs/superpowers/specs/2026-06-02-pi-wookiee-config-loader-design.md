# pi-wookiee — Config Loader (Cycle 1) — Design

**Date:** 2026-06-02
**Status:** Approved (pending written-spec review)
**Cycle:** 1 of 3 (config loader → permission engine → tool suite)

## Context

`pi-wookiee` is a primary extension set for the `pi` coding agent
(`@earendil-works/pi-coding-agent`, v0.78+). It delivers three coupled
subsystems, built in dependency order as independent spec→plan→build→review
cycles:

1. **Config loader** (this spec) — typed, scoped, validated `settings.yaml`.
2. **Permission engine** — event-bus permission protocol + interactive/LLM-judged gating.
3. **Tool suite** — advanced replacements for the built-in pi tools.

The authoritative example of the intended `settings.yaml` lives at
`examples/settings.yaml`. This cycle turns that example into a precise,
machine-validated contract that Cycles 2 and 3 consume.

This design was produced via the brainstorming process; all open decisions
below were resolved with the user.

## Goals

- Load `pi-wookiee` configuration from two scopes (global + project) and
  deep-merge them with project-wins semantics.
- Resolve the global directory via `PI_CODING_AGENT_DIR` with a `~/.pi/agent`
  fallback, mirroring pi's own scoping conventions.
- Provide a typed, defaulted `WookieeConfig` to downstream cycles.
- Validate forgivingly (warn + recover per entry), and **never fail open** on a
  permission rule.
- Support comment-preserving write-back for "allow always" grants into the
  project `settings.yaml`.

## Non-goals (owned by later cycles)

- Evaluating permissions / pattern matching / the LLM judge (Cycle 2).
- Running tools, validating tool-specific `options` semantics, formatter
  rendering, humantime/size *enforcement* (Cycle 3 — the loader only *parses*
  these via shared helpers).
- Modifying or reading pi's native `settings.json` (kept fully separate).

## Decisions (resolved with user)

| Topic | Decision |
|---|---|
| File location | Separate `settings.yaml`, two scopes, independent of pi's `settings.json`. |
| Global path | `(process.env.PI_CODING_AGENT_DIR ?? ~/.pi/agent)/settings.yaml`. |
| Project path | `<cwd>/.pi/settings.yaml`. |
| Merge precedence | `DEFAULT_CONFIG` → global → project; project wins. |
| Permission-rule merge | **Concatenate** global-then-project per category (last-match-wins ⇒ project authoritative). |
| Write-back | Comment-preserving via the `yaml` Document API; project scope only. |
| Validation | Warn + recover per entry; whole-file fallback only on unparseable YAML. |
| Fail-open guard | A dropped/invalid permission rule degrades to the global default `ask`, never `allow`. |
| YAML lib | `yaml` (same dependency used in the user's other pi-extensions repo). |
| Test runner | `*.test.ts` run via `npx tsx`, using `node:test` + `node:assert/strict`. |

## Architecture & boundaries

The loader is a standalone module with no dependency on the permission engine
or tool suite. It is the **typed contract** for the entire `settings.yaml`.

It **fully validates**:
- the common per-tool *envelope* (`enabled`, `read_only`, `matcher_param`,
  `path_matcher_param`, `formater`, `display`), and
- the entire `permissions` block.

It treats each tool's `options` block as a parsed-but-loose record. The owning
tool module (Cycle 3) validates its own options and registers an options schema
via `registerToolOptionsSchema(toolName, schema)` so the loader can surface
warnings without knowing tool internals. This keeps "load config" and "know
what each tool's options mean" as separate concerns.

## Config schema (the contract)

YAML stays snake_case (the user's authored style); internal types normalize to
a stable shape. Ordered permission maps are modeled as **arrays of
`[pattern, decision]`** so order is explicit and merge is a concat.

```ts
type Decision = "allow" | "deny" | "ask";

interface WookieeConfig {
  permissions: {
    llm_judge: { enabled: boolean; model: string };   // model = "provider/model-id"
    rules: {
      paths: Array<[pattern: string, decision: Decision]>;
      shell: Array<[pattern: string, decision: Decision]>;
      [category: string]: Array<[string, Decision]>;   // extensible per-tool categories
    };
  };
  tools: Record<string, ToolConfig>;
}

interface ToolConfig {
  enabled: boolean;                    // default true
  read_only: boolean;                  // default false
  matcher_param?: string;              // e.g. "path", "command", "edits[].path"
  path_matcher_param: string | null;   // default null = no path matching
  formater?: string;                   // mustache-ish template (rendered in Cycle 2/3)
  display: "collapsed" | "expanded";   // default "collapsed"
  options: Record<string, unknown>;    // validated by owning tool (Cycle 3)
}

interface Diagnostic {
  level: "warning" | "error";
  scope?: "global" | "project";
  path: string;        // dotted key path, e.g. "tools.read.display"
  message: string;
}
```

### Defaults (`DEFAULT_CONFIG`)

- `permissions.llm_judge`: `{ enabled: false, model: "" }` (off until configured).
- `permissions.rules`: empty arrays per category; **effective default decision
  when nothing matches is `ask`** (enforced by Cycle 2, documented here).
- `tools`: the loader ships envelope defaults; the concrete per-tool default set
  (read/write/edit/find/grep/shell) is finalized in Cycle 3 and merged in via
  the registered tool list. The loader applies envelope defaults to any tool
  present in config or in the registered tool list.

### Shared parse helpers (exported, cross-cutting)

- `parseModelRef("deepseek/deepseek-v4-flash") → { provider, modelId }`.
- `parseDuration("2m") → milliseconds`.
- `parseSize("50KB") → bytes`; `parseDimensions("2000x2000") → { w, h }`.

These only parse/normalize; enforcement lives with consumers.

## Merge algorithm

```
load(scope): parse YAML; → {} if file missing; → {} + loud warning if unparseable
config = mergeConfig(DEFAULT_CONFIG, global, project)
```

Per-key rules:
- Scalars and `tools.<tool>` envelope fields → deep-merge, project wins.
- `tools.<tool>.options` → deep-merge per tool, project wins.
- `permissions.rules.<category>` → **concatenate** `[...global, ...project]`
  (no dedupe; last-match-wins makes project authoritative).
- `permissions.llm_judge` → deep-merge, project wins.
- A tool in `DEFAULT_CONFIG`/registered list but absent from files still gets
  defaults. A tool only present in files but unknown to the suite loads, but
  emits a "no such tool" warning diagnostic.

## Validation (warn + recover, never fail-open)

- Each value is validated against the schema. On mismatch: drop it, fall back to
  default, push a `Diagnostic`.
- Unparseable YAML in one scope → that scope becomes `{}` + a loud warning; the
  other scope still applies.
- **Permission safety invariant:** a dropped or invalid permission rule is never
  promoted to `allow`; the affected path/command falls through to the global
  default `ask`. Covered by an explicit test.
- Diagnostics are returned from the loader. The extension entry point (wired in
  Cycle 2/3) surfaces them via `ctx.ui.notify` once `hasUI` is known, and logs
  them otherwise.

## Comment-preserving write-back

```ts
appendPermissionRule(opts: {
  cwd: string;
  category: string;       // "paths" | "shell" | ...
  pattern: string;
  decision: Decision;     // "allow always" → "allow"
}): Promise<void>;
```

- Targets **project** `./.pi/settings.yaml` only. Creates `.pi/` and the file
  (with a small header comment) if missing.
- Uses the `yaml` **Document API**: parse to a `Document`, navigate to
  `permissions.rules.<category>` (creating intermediate nodes as needed), append
  the `[pattern, decision]` entry, then `doc.toString()`. Comments, key order,
  and hand-authored notes are preserved.
- Serialized through `withFileMutationQueue(absPath, fn)` (from
  `@earendil-works/pi-coding-agent`) so concurrent grants cannot clobber each
  other.
- Idempotent: an identical `pattern→decision` already present in project scope
  is a no-op.

## Public API

```ts
loadWookieeConfig(cwd: string, env?: NodeJS.ProcessEnv): Promise<{
  config: WookieeConfig;
  sources: { global?: string; project?: string };  // resolved paths that existed
  diagnostics: Diagnostic[];
}>;

resolveConfigPaths(cwd: string, env?): { globalPath: string; projectPath: string };

appendPermissionRule(opts): Promise<void>;

registerToolOptionsSchema(toolName: string, schema: unknown): void;  // Cycle 3 hook

DEFAULT_CONFIG: WookieeConfig;

parseModelRef; parseDuration; parseSize; parseDimensions;

// plus exported types: WookieeConfig, ToolConfig, Decision, Diagnostic
```

**Reload:** config is loaded once in the extension factory and re-read on
`session_start` and `/reload`, so edits take effect without a full restart.

## Module layout (proposed)

```
src/config/
  index.ts          # public API surface (re-exports)
  schema.ts         # types + DEFAULT_CONFIG + envelope/permission validators
  load.ts           # path resolution, YAML read, scope orchestration
  merge.ts          # mergeConfig + permission-rule concat
  validate.ts       # warn+recover validation, Diagnostic production
  write-back.ts     # appendPermissionRule via yaml Document API
  helpers.ts        # parseModelRef / parseDuration / parseSize / parseDimensions
  *.test.ts         # colocated unit tests (tsx + node:test + node:assert/strict)
```

## Testing

Colocated `*.test.ts`, run via `npx tsx`, against temp dirs:

- **Scope resolution:** honors `PI_CODING_AGENT_DIR`; falls back to `~/.pi/agent`;
  project path is `<cwd>/.pi/settings.yaml`.
- **Merge:** project wins for envelope + options; permission categories
  concatenate global-then-project in order.
- **Validation:** bad enum/type/unknown-key → diagnostic + default applied; the
  **fail-open invariant** (dropped `deny` ⇒ effective `ask`, never `allow`).
- **Write-back round-trip:** append a rule, re-read, assert comments and key
  ordering preserved, rule present, and a second identical append is a no-op.
- **Helpers:** `parseModelRef`/`parseDuration`/`parseSize`/`parseDimensions`
  edge cases (bad input → typed error or null, documented per helper).

## Risks / open items

- **Tooling bootstrap:** the repo has no `package.json` yet. Cycle 1's plan must
  scaffold `package.json` (type: module), `tsconfig.json`, the `yaml` dep, and
  `tsx`/test wiring, following the user's TypeScript conventions and the
  sibling `pi-extensions` repo layout.
- **`options` validation boundary:** intentionally deferred to Cycle 3 via
  `registerToolOptionsSchema`; until Cycle 3 lands, unknown options pass through
  with no per-option warnings (only envelope + permissions are validated).
```
