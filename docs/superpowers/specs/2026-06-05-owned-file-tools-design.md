# pi-wookiee — Owned File Tools (read/write) — Design

**Date:** 2026-06-05
**Status:** Approved (pending written-spec review)
**Depends on:** the existing tool suite (`src/tools/`), the rendering subsystem
(`src/tools/render/`, self-render frames + `details` contracts), and the config
loader (`ToolConfig`, `options`, `parseSize`/`resolveSizeBytes`,
`registerToolOptionsSchema`).

## Context

The wookiee file tools currently **wrap pi's built-in tool definitions**
(`createReadToolDefinition`, `createWriteToolDefinition`, `createLsToolDefinition`)
— they add a required `reason`, strip it, and delegate `execute()`. Delegation
has steadily stopped paying off:

- We already own **rendering** (`src/tools/render/`, self-render `●`/`⎿` frames)
  and the `details` shape.
- We already fully own **`file_edit`** (`src/tools/file-edit.ts` — no delegation:
  own preflight, atomic multi-file apply, rollback, diff/counts).
- Delegation actively costs control. Investigated empirically (3 MB / 2 MB
  single-line / wide files): per-call output **is** bounded (~50 KB), but:
  1. The dominant cap (50 KB bytes) is **hardcoded** in pi's built-in `read`
     (`truncateHead` called with no options) — no byte param exists, so we
     cannot lower it.
  2. Our `options.limit.max_lines` (default 5000) is a **no-op** — pi caps at
     2000 lines / 50 KB regardless.
  3. Directory reads **ignore our limit** — the `ls` branch never forwards it
     (silently uses pi's 500-entry default).

Net: ~50 KB ≈ 12–16k tokens (~6–8% of a 200K window) per read, the model is told
to "continue with offset", and reads compound — with no working knob to protect
context.

## Goals

- Own `file_read` (file content **and** directory listing) and `file_write` with
  our **own implementations we fully control**, behind an injectable operations
  seam.
- A **truthful, config-driven read budget** (bytes **and** lines), conservative
  by default (20 KB / 800 lines), with an explicit escape hatch up to a hard max
  (50 KB / 2000 lines).
- Directory listing owned by us (no pi `ls`): flat, gitignore-aware, dirs-first,
  capped.
- Preserve every existing contract: tool **names**, the required `reason`,
  permission gating (by tool name), and the `details` shape the renderers read.

## Non-goals

- **`find` / `grep` stay delegated** to pi (ripgrep-backed). Re-owning search is
  a separate future project.
- No standalone `list` tool — directory listing folds into `file_read`.
- No recursion / include-exclude/depth options for listing (those belonged to the
  cancelled `list` tool). Listing is flat with a gitignore toggle only.
- No remote/SSH backend is built now; the operations seam merely makes one
  possible later.

## Architecture

New module `src/tools/fs/`, pure logic separated from fs glue (mirrors
`engine.decide(deps)` and the shell runtime DI style):

```
src/tools/fs/
  operations.ts   ReadOperations/WriteOperations/ListOperations + local-fs defaults
  budget.ts       (pure) read truncation + continuation — wraps pi's truncateHead
  listing.ts      (pure) gitignore filter, dirs-first sort, entry cap
```

`file-read.ts` / `file-write.ts` become thin: resolve path → call operations →
run pure logic → shape `details` for the existing renderers. `file-edit.ts` is
unchanged in behavior but routes its final write through `WriteOperations` so
there is a single write path.

### Operations seam (DI)

```ts
export interface FsStat { isDirectory: boolean; isFile: boolean; size: number; }
export interface DirEntry { name: string; isDir: boolean; isSymlink: boolean; }

export interface ReadOperations {
  stat(abs: string): Promise<FsStat | null>;   // null = ENOENT
  readFile(abs: string): Promise<Buffer>;
}
export interface WriteOperations {
  writeFile(abs: string, data: string): Promise<void>;
  mkdirp(absDir: string): Promise<void>;
}
export interface ListOperations {
  readdir(absDir: string): Promise<DirEntry[]>;
}
```

- Default implementations over `node:fs/promises` live in `operations.ts`.
- Factories accept `{ operations }` (optional; default local), e.g.
  `createFileReadTool(cwd, config, { operations })`.
- The `withFileMutationQueue(abs, fn)` wrap stays in the **tool** layer (not in
  operations), so every backend gets serialized same-file writes.
- Tests inject in-memory fakes → **fs-free**, deterministic.

## Component: read budget (`budget.ts`, pure)

```ts
applyReadBudget(content: string, opts: {
  offset?: number;        // 1-indexed, default 1
  limit?: number;         // model-requested line limit (escape hatch)
  defaultLines: number;   // 800
  maxLines: number;       // 2000
  defaultBytes: number;   // 20*1024
  maxBytes: number;       // 50*1024
}): {
  text: string;           // truncated content + accurate continuation note
  shownLines: number;
  totalLines: number;
  bytes: number;
  truncated: boolean;
  nextOffset?: number;    // present when truncated and more remains
  firstLineExceedsBudget: boolean;
};
```

Logic:
- `effLines = limit ? min(limit, maxLines) : defaultLines`
- `effBytes = limit ? maxBytes : defaultBytes` (passing `limit` opts into the
  higher ceiling — the explicit escape hatch).
- Slice lines from `offset`; run `truncateHead(slice, { maxLines: effLines,
  maxBytes: effBytes })` (pi's exported helper, which it accepts options for).
- If truncated and more remains, append an accurate note to `text`
  (`[showing lines A–B of T; offset=B+1 to continue]`) and set `nextOffset`.
- First-line-exceeds-budget keeps pi's behavior: empty text + a `firstLineExceedsBudget`
  flag the renderer/text surfaces (point the model at `shell`/`sed`).

`details = { kind:"file", offset, shownLines, totalLines, bytes, truncated, nextOffset }`
— a superset of what the `file_read` renderer already reads (`kind`, `offset`).

## Component: directory listing (`listing.ts`, pure)

```ts
filterAndSortEntries(entries: DirEntry[], opts: {
  gitignore?: Ignore;     // from the `ignore` package; undefined = no filtering
  relDir: string;         // dir path relative to cwd, for gitignore matching
  cap: number;            // max entries to emit
}): { names: string[]; total: number; truncated: boolean };
```

- Filtering: drop entries matched by the gitignore matcher (always drop `.git`).
- Sort: **dirs first, then alphabetical**; directory names rendered with a
  trailing `/`.
- Cap: emit at most `cap`; report `total` and `truncated`.

The tool loads `.gitignore` (cwd + the target dir) into an `ignore` instance when
`options.list.gitignore !== false`. `details = { kind:"dir", entries:N, truncated }`
→ the existing `Read(dir)` → `⎿ Listed N entries` frame.

> **Dependency:** add `ignore` (^7) to `package.json` `dependencies` (currently a
> transitive dep only). It is the de-facto gitignore-semantics implementation and
> what pi's own find/grep rely on.

## `file_read` flow

1. Resolve `path` (strip leading `@`, resolve relative to cwd; keep image branch).
2. `ops.stat(abs)`; ENOENT → throw a clear error.
3. **Image** (`isImagePath`): unchanged — scale via `image.ts`,
   `details = { kind:"image", scaled, mimeType }`.
4. **Directory**: `ops.readdir` → `filterAndSortEntries` → listing text + dir
   details. Honor `limit` as an entry-cap override (≤ `max_entries`).
5. **File**: `ops.readFile` → `applyReadBudget` → text + file details.

## `file_write` flow

`mkdirp(dirname(abs))` → `withFileMutationQueue(abs, () => ops.writeFile(abs,
content))`. `details = { path, lines, bytes, created }` (`created` = stat said
ENOENT before write). Renderer already shows `Wrote N lines (size)`.

## Config (extends `tools.file_read.options`)

```yaml
tools:
  file_read:
    options:
      limit: { default_lines: 800, max_lines: 2000, default_bytes: "20KB", max_bytes: "50KB" }
      list:  { default_entries: 200, max_entries: 1000, gitignore: true }
```

- Sizes parse via existing `parseSize` / `resolveSizeBytes` (fallback on bad
  input — warn-and-recover, never throw).
- `registerToolOptionsSchema("file_read", …)` extended to validate the new
  `limit.*` and `list.*` shapes (numbers/size-strings/boolean), warning on bad
  types. The previously-ineffective `max_lines` now actually binds.
- Back-compat: missing keys fall back to the defaults above; existing configs
  keep working.

## Error handling

- ENOENT / EACCES / EISDIR mismatches → thrown `Error` with an actionable
  message (throwing is what flags `isError` in pi).
- Budget/listing pure functions never throw on content; they truncate and
  annotate.
- Bad config values warn via diagnostics and fall back; an invalid limit never
  becomes "unbounded".

## Testing strategy

- **Pure, TDD'd:** `budget.ts` (default budget; `limit` escape hatch; offset
  continuation + `nextOffset`; first-line-too-big; exact byte/line boundary),
  `listing.ts` (gitignore filtering incl. nested/negation via `ignore`;
  dirs-first sort; trailing slash; entry cap + `truncated`).
- **Tool-level, fs-free:** inject in-memory `ReadOperations`/`WriteOperations`/
  `ListOperations` fakes. Cover: file read budgeted output + details; directory
  listing + details; image branch preserved; write mkdirp + `created`;
  same-file write serialization through the mutation queue; ENOENT errors.
- **Unchanged & still green:** renderer/`details` contract tests, permission
  gating, config validation.
- Gate: `npm test` (tsc --noEmit + all unit tests).

## Migration / rollout

- `file_read` / `file_write` swap their internals; **names, params (+`reason`),
  permission keys, and `details` shapes are unchanged** → renderers, the
  permission engine, and session reconstruction are unaffected.
- `find` / `grep` continue to delegate (untouched).
- Remove the now-unused `createReadToolDefinition` / `createWriteToolDefinition` /
  `createLsToolDefinition` imports from the read/write tools.
