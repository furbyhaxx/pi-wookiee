# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`pi-wookiee` is an extension package for the **pi coding agent** (`@earendil-works/pi-coding-agent`). It replaces pi's built-in tools with an advanced, permission-gated suite driven by a scoped `settings.yaml`. The single pi entry point is `extensions/wookiee/index.ts` (declared in `package.json` `pi.extensions`); everything else lives under `src/`.

> **pi source of truth** — a full local clone of the pi monorepo (real TypeScript `src/`,
> tests, docs, and examples for all four packages) lives at
> `/Projects/tmp/pi-mono-official/packages/`. Read it to confirm real API signatures,
> behavior, and event payloads before wiring against pi — prefer it over the installed
> `node_modules` (which ships compiled `dist/` + `.d.ts` only). Package → npm name:
>
> | dir | npm package | imported as |
> |---|---|---|
> | `coding-agent/` | `@earendil-works/pi-coding-agent` | `ExtensionAPI`, tool factories, events, `withFileMutationQueue` |
> | `ai/` | `@earendil-works/pi-ai` | `complete`, `StringEnum`, `Type`, models |
> | `tui/` | `@earendil-works/pi-tui` | `Component`, UI widgets |
> | `agent/` | `@earendil-works/pi-agent-core` | core agent/`AgentToolResult` types |
>
> Useful paths: `coding-agent/src/core/{tools,extensions}/`, `coding-agent/docs/`,
> `coding-agent/examples/extensions/`, `ai/src/`. The *runtime* still uses the published
> `@earendil-works/*` versions pinned in `package.json` — check those match the clone.

## Commands

```bash
npm test            # typecheck (tsc --noEmit) + all unit tests — the standard gate
npm run typecheck   # tsc --noEmit only
npm run test:unit   # node --import tsx --test "src/**/*.test.ts"

# run a single test file:
node --import tsx --test src/permissions/engine.test.ts

# load the extension into a real pi session (manual / end-to-end check):
pi -e extensions/wookiee/index.ts -p "your prompt"
```

Tests use Node's built-in runner with the `tsx` loader (no jest/vitest). There is no build step — pi loads `.ts` directly via jiti, and tests run `.ts` via tsx.

## Architecture

Three internal subsystems, built and layered in dependency order. `extensions/wookiee/index.ts` wires them together: it creates one `ConfigStore`, then calls `installPermissionEngine(pi, store)` and `installToolSuite(pi, store)`.

1. **`src/config/`** — loads/merges `settings.yaml` and is the typed contract everything else consumes. Global (`$PI_CODING_AGENT_DIR/settings.yaml`, fallback `~/.pi/agent`) + project (`./.pi/settings.yaml`), deep-merged with **project winning**. Pipeline: `load.ts` (read) → `normalize.ts` (YAML rule mappings → ordered `[pattern,decision]` arrays) → `merge.ts` (deep merge; **permission-rule categories concatenate** global-then-project) → `validate.ts` (warn + recover). Exposes `loadWookieeConfig`, `createConfigStore`, `appendPermissionRule` (comment-preserving write-back via the `yaml` Document API), `registerToolOptionsSchema`, and parse helpers.

2. **`src/permissions/`** — gates every `tool_call`. `engine.ts` is the heart: `decide(req, config, deps)` runs **rules → LLM judge (only on `ask`) → interactive prompt**, with `deps` (grants/judge/prompt/onAllowAlways) injected so it is fully unit-testable. `matchers.ts` does minimatch path globs, Claude-Code-style command prefix matching, command splitting, and the danger set. Decisions across categories combine **most-restrictive (deny > ask > allow)**. `bus.ts` is the inter-extension event-bus protocol (`wookiee:permissions:*`). `index.ts` builds the real judge (via `@earendil-works/pi-ai` `complete`) and prompt (`ctx.ui`), and is the only place that touches live pi APIs.

3. **`src/tools/`** — the replacement tools. File tools (`file-read`, `file-write`, `file-edit`, `search`=find+grep) **wrap pi's built-in tool *definitions*** (`createReadToolDefinition`, etc.): add a required `reason`, strip it, delegate `execute()`. The `shell` suite (`src/tools/shell/`) is a **fresh process runtime** (no pi primitive exists): `runtime/spawn.ts` (PTY via required `node-pty-prebuilt-multiarch`, pipes for non-tty), `runtime/session.ts`, `runtime/store.ts` (concurrency caps). `shell` dispatches oneshot/background/monitor/wait; plus `shell_write`, `shells`, and a `/tasks` command. `index.ts`'s `installToolSuite` registers everything and drops the 7 built-ins via `setActiveTools` on `session_start`.

Design specs and step-by-step implementation plans live in `docs/superpowers/specs/` and `docs/superpowers/plans/` — read the relevant one before changing a subsystem.

## Critical invariants (easy to break, hard to notice)

- **Fail-open guard (security):** an invalid/dropped permission rule must NEVER become `allow` — it degrades to the default `ask`. `validate.ts` and `engine.ts` enforce this; keep it.
- **Config-key → tool-name aliasing:** the engine gates by the tool name in `config.tools`, but tools register as `file_read`/`file_write`/`file_edit` while `settings.yaml` uses `read`/`write`/`edit`. `aliasToolKeys()` (called in `extensions/wookiee/index.ts` after each load) mirrors the keys. **Without it, `file_read` is ungated.**
- **Path rule patterns are anchored:** the engine matches against *absolute* paths, so relative (`./**`) and `~` patterns are resolved to cwd/home before matching (`normalizePattern` in `engine.ts`). Bare globs (`**/.env`) are left alone.
- **A shell command is not a path:** the generic path-rule block is skipped for `shell`; the shell branch extracts real path tokens from the command itself.
- **Danger set is a non-overridable hard floor:** `DANGER_RULES` in `matchers.ts` is a tiny set of catastrophic commands (`rm -rf /`, fork bomb, `mkfs*`, …) that always deny. Keep it narrow — patterns must end in a *literal* target (never `*`), or they over-block legitimate `rm -rf <path>`.
- **No-UI behavior:** with `hasUI=false` (print/JSON/CI), an `ask` becomes `deny` (after the judge, if enabled). Never auto-allow unattended.

## Conventions

- **Imports use explicit `.ts` extensions** (`import { x } from "./foo.ts"`), per `tsconfig.json` (`NodeNext`, `allowImportingTsExtensions`, `noEmit`, strict).
- Tool string enums use `StringEnum` from `@earendil-works/pi-ai`, **not** `Type.Union(Type.Literal(...))`.
- Pure logic is separated from pi-API glue so it can be unit-tested: `engine.decide` and the shell runtime take injected dependencies; only each subsystem's `index.ts` touches live pi/`ctx`/`pi.events`.
- File-mutating tools serialize through `withFileMutationQueue` (from the pi package).
- New work follows the spec→plan in `docs/superpowers/`, TDD, and small focused commits (conventional-commit messages).
