# pi-wookiee Tool Suite (Cycle 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace pi's built-in tools with pi-wookiee's advanced suite: `file_read` (text + dir listing + sharp-scaled images), `file_write`, `file_edit` (multi-file edits), `find`, `grep` — each with a required `reason` and config-driven limits — plus a `shell` tool (oneshot/background/monitor/wait) on a fresh PTY-capable process runtime, with `shell_write`, `shells`, and a `/tasks` TUI. All gated by the Cycle-2 permission engine.

**Architecture:** `src/tools/`. File tools WRAP pi's built-in tool *definitions* (`create*ToolDefinition`) — add `reason` + limits, strip `reason`, delegate `execute()` — inheriting pi's truncation/encoding. The `shell` suite is a fresh runtime (`src/tools/shell/runtime/`: PTY/pipe `SpawnedChild`, ring buffer, session store, kill escalation) modeled on `pi-unified-exec`. `index.ts` registers everything, drops the 7 built-ins via `setActiveTools` on `session_start`, and registers per-tool options schemas (Cycle-1 `registerToolOptionsSchema`).

**Tech Stack:** TypeScript (NodeNext, `.ts` imports), `sharp` (image scaling), optional `node-pty-prebuilt-multiarch` (PTY), pi built-in tool factories + `truncateHead/truncateTail` + `withFileMutationQueue`, `node --import tsx --test`. Consumes Cycle 1 (`../config/index.ts`) and Cycle 2 (`../permissions/formatter.ts`).

**Spec:** `docs/superpowers/specs/2026-06-02-pi-wookiee-tool-suite-design.md`
**Depends on:** Cycles 1 & 2 (built). Permission gating already works by tool name; these tools just register under the names in config (`file_read`, `file_write`, `file_edit`, `find`, `grep`, `shell`, `shell_write`, `shells`).

---

## Conventions (fixed across tasks)

- **Config-key → tool-name:** config `read→file_read`, `write→file_write`, `edit→file_edit`, `find→find`, `grep→grep`, `shell→shell`. The Cycle-2 engine gates by the tool name as it appears in `config.tools`, so config must use these keys. The `examples/settings.yaml` uses `read/write/edit/find/grep/shell` — Task 10 maps config key → registered tool name via a fixed table so both the engine and the tools agree. **Decision locked in Task 10:** tools register under `file_read` etc., and Task 10 also re-keys the loaded config so `config.tools.file_read` exists (aliasing `read`→`file_read`). This keeps the user's `settings.yaml` ergonomic while the LLM sees `file_read`.
- **`reason`:** every tool's schema includes `reason: Type.String({description:"Why you are performing this action (one concise sentence)."})`. A shared helper builds the schema and strips `reason` before delegating.
- **Limits:** read/find/grep clamp the `limit` arg to config `max_*` and post-truncate output to config `max_size`/`max_lines` using `truncateHead`/`truncateTail`. Humantime/size parsed with Cycle-1 `parseDuration`/`parseSize`/`parseDimensions`.
- **StringEnum:** for the `shell.type` and `shells.action` enums use `StringEnum` from `@earendil-works/pi-ai` (NOT `Type.Union(Type.Literal())`).

## File structure

```
src/tools/
  reason.ts              # withReason(schema), stripReason(params)
  limits.ts              # clampLimit, applySizeTruncation helpers (config-driven)
  registry.ts            # WOOKIEE_TOOL_NAMES, BUILTIN_TOOL_NAMES, config-key↔tool-name map
  file-read.ts           # file_read (text + dir + image)
  image.ts               # scaleImage (sharp, capability-checked)
  file-write.ts          # file_write
  file-edit.ts           # file_edit (multi-file edits[])
  search.ts              # find + grep (both wrap built-ins + clamp)
  options-schemas.ts     # per-tool options validators (registerToolOptionsSchema)
  shell/
    runtime/
      spawn.ts           # SpawnedChild: PTY (optional node-pty) | pipes
      buffer.ts          # head+tail ring buffer
      session.ts         # ExecSession (state, output, stdin, exit)
      store.ts           # SessionStore (ids, caps, reap, terminateAll)
      escalate.ts        # SIGTERM→SIGKILL
    oneshot.ts  background.ts  monitor.ts  wait.ts
    shell-tools.ts       # shell, shell_write, shells tool defs
    tasks-command.ts     # /tasks
  index.ts               # installToolSuite(pi, store): register all + drop builtins + options schemas
  *.test.ts
```

---

## Task 0: Dependencies

**Files:** Modify `package.json`.

- [ ] **Step 1:** `cd /home/arnold/.pi/agent/custom-extensions/pi-wookiee && npm install sharp`
Expected: `sharp` in `dependencies`, exit 0 (it builds/downloads a native binary).
- [ ] **Step 2:** `npm install -D node-pty-prebuilt-multiarch@^0.10.1-pre.5 || npm install -D node-pty-prebuilt-multiarch` (optional; if it fails to build, that's OK — the runtime falls back to pipes. Record whether it installed.)
- [ ] **Step 3:** Verify sharp loads: `node -e "console.log('sharp', require('sharp').versions ? 'ok' : require('sharp/package.json').version)"`.
- [ ] **Step 4: Commit**
```bash
git add package.json package-lock.json
git commit -m "chore(deps): add sharp (image scaling) + optional node-pty (shell PTY)"
```

---

## Task 1: `reason` helper + limit helpers + registry constants

**Files:** Create `src/tools/reason.ts`, `src/tools/limits.ts`, `src/tools/registry.ts`; Tests: `src/tools/reason.test.ts`, `src/tools/limits.test.ts`.

- [ ] **Step 1: Write `src/tools/reason.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { Type } from "typebox";
import { withReason, stripReason } from "./reason.ts";

test("withReason adds a required reason property to an object schema", () => {
  const s = withReason(Type.Object({ path: Type.String() }));
  assert.ok(s.properties.reason);
  assert.ok(s.required?.includes("reason"));
  assert.ok(s.required?.includes("path"));
});

test("stripReason removes reason, keeping the rest", () => {
  assert.deepEqual(stripReason({ path: "/a", reason: "why" }), { path: "/a" });
  assert.deepEqual(stripReason({ path: "/a" }), { path: "/a" });
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement `src/tools/reason.ts`**
```ts
import { Type, type TObject, type TProperties } from "typebox";

const REASON = Type.String({ description: "Why you are performing this action (one concise sentence)." });

/** Return a new object schema with a required `reason: string` added. */
export function withReason<T extends TProperties>(schema: TObject<T>): TObject<T & { reason: typeof REASON }> {
  return Type.Object({ ...schema.properties, reason: REASON } as T & { reason: typeof REASON });
}

/** Remove `reason` before delegating to a wrapped built-in tool. */
export function stripReason<T extends Record<string, unknown>>(params: T): Omit<T, "reason"> {
  const { reason: _reason, ...rest } = params;
  return rest;
}
```

- [ ] **Step 4: Write `src/tools/limits.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { clampLimit, resolveSizeBytes } from "./limits.ts";

test("clampLimit applies default when absent and caps at max", () => {
  assert.equal(clampLimit(undefined, { default: 20, max: 100 }), 20);
  assert.equal(clampLimit(50, { default: 20, max: 100 }), 50);
  assert.equal(clampLimit(500, { default: 20, max: 100 }), 100);
  assert.equal(clampLimit(-5, { default: 20, max: 100 }), 20); // invalid → default
});

test("resolveSizeBytes parses a size string, falling back on bad input", () => {
  assert.equal(resolveSizeBytes("50KB", 1024), 51200);
  assert.equal(resolveSizeBytes(undefined, 1234), 1234);
  assert.equal(resolveSizeBytes("garbage", 1234), 1234);
});
```

- [ ] **Step 5: Run → FAIL.**

- [ ] **Step 6: Implement `src/tools/limits.ts`**
```ts
import { parseSize } from "../config/index.ts";

export function clampLimit(value: number | undefined, opts: { default: number; max: number }): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return opts.default;
  return Math.min(Math.floor(value), opts.max);
}

/** Parse a config size string (e.g. "50KB") to bytes; fall back on missing/bad input. */
export function resolveSizeBytes(value: unknown, fallbackBytes: number): number {
  if (typeof value !== "string") return fallbackBytes;
  try {
    return parseSize(value);
  } catch {
    return fallbackBytes;
  }
}
```

- [ ] **Step 7: Implement `src/tools/registry.ts`** (no test — pure constants)
```ts
/** Built-in pi tools we replace/remove from the active set. */
export const BUILTIN_TOOL_NAMES = ["read", "write", "edit", "bash", "find", "grep", "ls"] as const;

/** config key (settings.yaml) → registered LLM tool name. */
export const CONFIG_KEY_TO_TOOL: Record<string, string> = {
  read: "file_read",
  write: "file_write",
  edit: "file_edit",
  find: "find",
  grep: "grep",
  shell: "shell",
};

/** Tool names this suite registers (incl. the shell management tools). */
export const WOOKIEE_TOOL_NAMES = ["file_read", "file_write", "file_edit", "find", "grep", "shell", "shell_write", "shells"] as const;
```

- [ ] **Step 8: Run both tests → PASS; `npm run typecheck` → 0.**

- [ ] **Step 9: Commit**
```bash
git add src/tools/reason.ts src/tools/reason.test.ts src/tools/limits.ts src/tools/limits.test.ts src/tools/registry.ts
git commit -m "feat(tools): reason helper, limit helpers, registry constants"
```

---

## Task 2: `file_read` (text + directory + image)

**Files:** Create `src/tools/image.ts`, `src/tools/file-read.ts`; Test: `src/tools/file-read.test.ts`.

`file_read` delegates text reads to pi's `createReadToolDefinition` and directory reads to `createLsToolDefinition`; images are scaled with sharp. The wookiee-added logic (dispatch by path type, image scaling, reason strip) is what we test; pi's text logic is trusted.

- [ ] **Step 1: Implement `src/tools/image.ts`** (capability-checked sharp)
```ts
import { parseDimensions } from "../config/index.ts";

const IMAGE_EXT = /\.(jpe?g|png|gif|webp)$/i;
export function isImagePath(p: string): boolean {
  return IMAGE_EXT.test(p);
}

export interface ScaledImage {
  data: string; // base64
  mimeType: string;
  scaled: boolean;
}

/** Downscale an image to fit maxDims (e.g. "2000x2000"); returns base64. Requires sharp. */
export async function scaleImage(buf: Buffer, ext: string, maxDimsStr: string): Promise<ScaledImage> {
  const mimeType = ext.toLowerCase() === ".png" ? "image/png"
    : ext.toLowerCase() === ".gif" ? "image/gif"
    : ext.toLowerCase() === ".webp" ? "image/webp" : "image/jpeg";
  let max = { w: 2000, h: 2000 };
  try { max = parseDimensions(maxDimsStr); } catch { /* default */ }
  const sharp = (await import("sharp")).default;
  const img = sharp(buf);
  const meta = await img.metadata();
  const tooBig = (meta.width ?? 0) > max.w || (meta.height ?? 0) > max.h;
  if (!tooBig) return { data: buf.toString("base64"), mimeType, scaled: false };
  const out = await img.resize({ width: max.w, height: max.h, fit: "inside", withoutEnlargement: true }).toBuffer();
  return { data: out.toString("base64"), mimeType, scaled: true };
}
```

- [ ] **Step 2: Write `src/tools/file-read.test.ts`** (tests dispatch + image scaling against real temp files; text delegation is trusted)
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isImagePath, scaleImage } from "./image.ts";
import { createFileReadTool } from "./file-read.ts";
import { defaultConfig } from "../config/index.ts";

test("isImagePath detects image extensions", () => {
  assert.ok(isImagePath("/a/b.png"));
  assert.ok(isImagePath("photo.JPEG"));
  assert.ok(!isImagePath("/a/b.txt"));
});

test("file_read returns a directory listing when path is a dir", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-read-"));
  mkdirSync(join(cwd, "sub"));
  writeFileSync(join(cwd, "a.txt"), "hi");
  const tool = createFileReadTool(cwd, defaultConfig());
  const res = await tool.execute("id1", { path: ".", reason: "list" } as any, undefined, undefined, {} as any);
  const text = res.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /a\.txt/);
  assert.match(text, /sub/);
  rmSync(cwd, { recursive: true, force: true });
});

test("file_read returns text content for a text file", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-read-"));
  writeFileSync(join(cwd, "f.txt"), "line1\nline2\n");
  const tool = createFileReadTool(cwd, defaultConfig());
  const res = await tool.execute("id2", { path: "f.txt", reason: "read" } as any, undefined, undefined, {} as any);
  const text = res.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /line1/);
  rmSync(cwd, { recursive: true, force: true });
});

test("scaleImage returns base64 + mimeType (no upscale for small images)", async () => {
  // 1x1 png
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const out = await scaleImage(png, ".png", "2000x2000");
  assert.equal(out.mimeType, "image/png");
  assert.equal(out.scaled, false);
  assert.ok(out.data.length > 0);
});
```

- [ ] **Step 3: Run → FAIL.**

- [ ] **Step 4: Implement `src/tools/file-read.ts`** — reconcile factory names/signatures against `node_modules/@earendil-works/pi-coding-agent/dist/core/tools/{read,ls}.d.ts`:
```ts
import { readFile, stat } from "node:fs/promises";
import { extname, isAbsolute, resolve } from "node:path";
import { Type } from "typebox";
import {
  createReadToolDefinition,
  createLsToolDefinition,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { WookieeConfig } from "../config/index.ts";
import { withReason, stripReason } from "./reason.ts";
import { clampLimit, resolveSizeBytes } from "./limits.ts";
import { isImagePath, scaleImage } from "./image.ts";

const schema = withReason(
  Type.Object({
    path: Type.String({ description: "File or directory path (relative or absolute)." }),
    offset: Type.Optional(Type.Number({ description: "1-indexed start line (text files)." })),
    limit: Type.Optional(Type.Number({ description: "Max lines to read (text files)." })),
  }),
);

export function createFileReadTool(cwd: string, config: WookieeConfig): ToolDefinition<typeof schema> {
  const opts = (config.tools.file_read?.options ?? {}) as any;
  const limitOpts = {
    default: typeof opts.limit?.default_lines === "number" ? opts.limit.default_lines : 2000,
    max: typeof opts.limit?.max_lines === "number" ? opts.limit.max_lines : 5000,
  };
  const maxImage = typeof opts.limit?.max_image_size === "string" ? opts.limit.max_image_size : "2000x2000";

  const readDef = createReadToolDefinition(cwd);
  const lsDef = createLsToolDefinition(cwd);

  return {
    name: "file_read",
    label: "file_read",
    description: "Read a text file, list a directory, or read an image (auto-scaled). Use offset/limit for large files.",
    promptSnippet: "Read files/dirs/images (file_read).",
    parameters: schema,
    async execute(id, params, signal, onUpdate, ctx) {
      const p = stripReason(params) as { path: string; offset?: number; limit?: number };
      const abs = isAbsolute(p.path) ? p.path : resolve(cwd, p.path.replace(/^@/, ""));
      const st = await stat(abs).catch(() => null);
      if (st?.isDirectory()) {
        return lsDef.execute(id, { path: p.path } as any, signal, onUpdate as any, ctx);
      }
      if (isImagePath(abs)) {
        const buf = await readFile(abs);
        const img = await scaleImage(buf, extname(abs), maxImage);
        return {
          content: [{ type: "image", data: img.data, mimeType: img.mimeType }],
          details: { scaled: img.scaled },
        } as any;
      }
      const limit = clampLimit(p.limit, limitOpts);
      return readDef.execute(id, { path: p.path, offset: p.offset, limit } as any, signal, onUpdate as any, ctx);
    },
  };
}
```

> Reconcile: confirm `createReadToolDefinition(cwd, options?)` and `createLsToolDefinition` exist and the `.execute(id, params, signal, onUpdate, ctx)` arity. If `ctx` is required, pass it through (tests pass `{}` as ctx — if the inner tool dereferences ctx, the test must provide a minimal stub; adjust the test stub minimally, not the production logic). If `ToolDefinition` generic needs a details type, use `ToolDefinition<typeof schema, any>`.

- [ ] **Step 5: Run → PASS; `npm run typecheck` → 0.** If the inner read/ls `execute` needs more of `ctx` than `{}`, give the test a minimal stub (e.g. `{ cwd }`), and report it.

- [ ] **Step 6: Commit**
```bash
git add src/tools/image.ts src/tools/file-read.ts src/tools/file-read.test.ts
git commit -m "feat(tools): file_read — text + directory + sharp-scaled images"
```

---

## Task 3: `file_write`

**Files:** Create `src/tools/file-write.ts`; Test: `src/tools/file-write.test.ts`.

- [ ] **Step 1: Write `src/tools/file-write.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileWriteTool } from "./file-write.ts";
import { defaultConfig } from "../config/index.ts";

test("file_write writes content (reason stripped), creating the file", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-write-"));
  const tool = createFileWriteTool(cwd, defaultConfig());
  await tool.execute("id", { path: "out/x.txt", content: "hello", reason: "create" } as any, undefined, undefined, {} as any);
  const f = join(cwd, "out/x.txt");
  assert.ok(existsSync(f));
  assert.equal(readFileSync(f, "utf8"), "hello");
  rmSync(cwd, { recursive: true, force: true });
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement `src/tools/file-write.ts`** (wrap `createWriteToolDefinition`; reconcile against `dist/core/tools/write.d.ts`)
```ts
import { Type } from "typebox";
import { createWriteToolDefinition, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { WookieeConfig } from "../config/index.ts";
import { withReason, stripReason } from "./reason.ts";

const schema = withReason(
  Type.Object({
    path: Type.String({ description: "File path to write (relative or absolute)." }),
    content: Type.String({ description: "Full file content." }),
  }),
);

export function createFileWriteTool(cwd: string, _config: WookieeConfig): ToolDefinition<typeof schema, any> {
  const inner = createWriteToolDefinition(cwd);
  return {
    name: "file_write",
    label: "file_write",
    description: "Write content to a file, creating it (and parent dirs) if needed.",
    promptSnippet: "Write files (file_write).",
    parameters: schema,
    async execute(id, params, signal, onUpdate, ctx) {
      return inner.execute(id, stripReason(params) as any, signal, onUpdate as any, ctx);
    },
  };
}
```

- [ ] **Step 4: Run → PASS; typecheck → 0.**

- [ ] **Step 5: Commit**
```bash
git add src/tools/file-write.ts src/tools/file-write.test.ts
git commit -m "feat(tools): file_write (wraps built-in write + reason)"
```

---

## Task 4: `file_edit` (multi-file edits)

**Files:** Create `src/tools/file-edit.ts`; Test: `src/tools/file-edit.test.ts`.

Multi-file `edits[{path, oldText, newText}]`: preflight all edits against a virtual copy (each `oldText` must occur exactly once in the current file content), then apply for real per file via `withFileMutationQueue`; roll back all files on any failure.

- [ ] **Step 1: Write `src/tools/file-edit.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileEditTool } from "./file-edit.ts";
import { defaultConfig } from "../config/index.ts";

function setup() {
  const cwd = mkdtempSync(join(tmpdir(), "wk-edit-"));
  writeFileSync(join(cwd, "a.txt"), "alpha\nbeta\n");
  writeFileSync(join(cwd, "b.txt"), "one\ntwo\n");
  return cwd;
}

test("applies multiple edits across files", async () => {
  const cwd = setup();
  const tool = createFileEditTool(cwd, defaultConfig());
  await tool.execute("id", { reason: "rename", edits: [
    { path: "a.txt", oldText: "alpha", newText: "ALPHA" },
    { path: "b.txt", oldText: "two", newText: "TWO" },
  ] } as any, undefined, undefined, {} as any);
  assert.equal(readFileSync(join(cwd, "a.txt"), "utf8"), "ALPHA\nbeta\n");
  assert.equal(readFileSync(join(cwd, "b.txt"), "utf8"), "one\nTWO\n");
  rmSync(cwd, { recursive: true, force: true });
});

test("rolls back all files if any edit fails preflight (oldText not unique/found)", async () => {
  const cwd = setup();
  const tool = createFileEditTool(cwd, defaultConfig());
  await assert.rejects(
    tool.execute("id", { reason: "x", edits: [
      { path: "a.txt", oldText: "alpha", newText: "ALPHA" },
      { path: "b.txt", oldText: "MISSING", newText: "Y" },
    ] } as any, undefined, undefined, {} as any),
  );
  // a.txt unchanged because the batch was rejected at preflight
  assert.equal(readFileSync(join(cwd, "a.txt"), "utf8"), "alpha\nbeta\n");
  rmSync(cwd, { recursive: true, force: true });
});

test("throws when oldText occurs more than once", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-edit-"));
  writeFileSync(join(cwd, "d.txt"), "x\nx\n");
  const tool = createFileEditTool(cwd, defaultConfig());
  await assert.rejects(
    tool.execute("id", { reason: "x", edits: [{ path: "d.txt", oldText: "x", newText: "y" }] } as any, undefined, undefined, {} as any),
  );
  rmSync(cwd, { recursive: true, force: true });
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement `src/tools/file-edit.ts`**
```ts
import { readFile, writeFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { Type } from "typebox";
import { withFileMutationQueue, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { WookieeConfig } from "../config/index.ts";
import { withReason, stripReason } from "./reason.ts";

const editItem = Type.Object({
  path: Type.String({ description: "File to edit." }),
  oldText: Type.String({ description: "Exact text to replace; must occur exactly once in the file." }),
  newText: Type.String({ description: "Replacement text." }),
});
const schema = withReason(Type.Object({
  edits: Type.Array(editItem, { description: "One or more {path, oldText, newText} edits applied atomically." }),
}));

interface Edit { path: string; oldText: string; newText: string; }

function applyOne(content: string, oldText: string, newText: string): string {
  const first = content.indexOf(oldText);
  if (first === -1) throw new Error(`oldText not found: ${JSON.stringify(oldText.slice(0, 40))}`);
  if (content.indexOf(oldText, first + 1) !== -1) throw new Error(`oldText is not unique: ${JSON.stringify(oldText.slice(0, 40))}`);
  return content.slice(0, first) + newText + content.slice(first + oldText.length);
}

export function createFileEditTool(cwd: string, _config: WookieeConfig): ToolDefinition<typeof schema, any> {
  const abs = (p: string) => (isAbsolute(p) ? p : resolve(cwd, p));
  return {
    name: "file_edit",
    label: "file_edit",
    description: "Apply one or more exact-text edits across files atomically (preflight + rollback on failure).",
    promptSnippet: "Edit files precisely (file_edit).",
    parameters: schema,
    async execute(_id, params) {
      const { edits } = stripReason(params) as { edits: Edit[] };
      if (!edits.length) throw new Error("file_edit requires at least one edit");

      // group edits by absolute path, preserving order
      const byFile = new Map<string, Edit[]>();
      for (const e of edits) {
        const key = abs(e.path);
        (byFile.get(key) ?? byFile.set(key, []).get(key)!).push(e);
      }

      // preflight on in-memory copies; capture originals for rollback
      const originals = new Map<string, string>();
      const nextContent = new Map<string, string>();
      for (const [file, fileEdits] of byFile) {
        const original = await readFile(file, "utf8");
        originals.set(file, original);
        let content = original;
        for (const e of fileEdits) content = applyOne(content, e.oldText, e.newText);
        nextContent.set(file, content);
      }

      // apply for real; roll back everything on any error
      const written: string[] = [];
      try {
        for (const [file, content] of nextContent) {
          await withFileMutationQueue(file, async () => { await writeFile(file, content, "utf8"); });
          written.push(file);
        }
      } catch (err) {
        for (const file of written) {
          await withFileMutationQueue(file, async () => { await writeFile(file, originals.get(file)!, "utf8"); });
        }
        throw err;
      }

      const summary = `Edited ${byFile.size} file(s), ${edits.length} edit(s).`;
      return { content: [{ type: "text", text: summary }], details: { files: [...byFile.keys()], edits: edits.length } };
    },
  };
}
```

- [ ] **Step 4: Run → PASS; typecheck → 0.**

- [ ] **Step 5: Commit**
```bash
git add src/tools/file-edit.ts src/tools/file-edit.test.ts
git commit -m "feat(tools): file_edit — atomic multi-file edits (preflight + rollback)"
```

---

## Task 5: `find` + `grep`

**Files:** Create `src/tools/search.ts`; Test: `src/tools/search.test.ts`.

Both wrap the built-in definitions, add `reason`, and clamp `limit` to config max.

- [ ] **Step 1: Write `src/tools/search.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFindTool, createGrepTool } from "./search.ts";
import { defaultConfig } from "../config/index.ts";

test("find returns matching files", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-find-"));
  writeFileSync(join(cwd, "a.ts"), "x");
  writeFileSync(join(cwd, "b.js"), "y");
  const tool = createFindTool(cwd, defaultConfig());
  const res = await tool.execute("id", { pattern: "**/*.ts", reason: "find ts" } as any, undefined, undefined, { cwd } as any);
  const text = res.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /a\.ts/);
  rmSync(cwd, { recursive: true, force: true });
});

test("grep finds content matches", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-grep-"));
  writeFileSync(join(cwd, "f.txt"), "needle here\nother\n");
  const tool = createGrepTool(cwd, defaultConfig());
  const res = await tool.execute("id", { pattern: "needle", reason: "search" } as any, undefined, undefined, { cwd } as any);
  const text = res.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /needle/);
  rmSync(cwd, { recursive: true, force: true });
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement `src/tools/search.ts`** (reconcile against `dist/core/tools/{find,grep}.d.ts`)
```ts
import { Type } from "typebox";
import { createFindToolDefinition, createGrepToolDefinition, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { WookieeConfig } from "../config/index.ts";
import { withReason, stripReason } from "./reason.ts";
import { clampLimit } from "./limits.ts";

function limitOpts(config: WookieeConfig, tool: string) {
  const o = (config.tools[tool]?.options ?? {}) as any;
  return {
    default: typeof o.limit?.default_matches === "number" ? o.limit.default_matches : 20,
    max: typeof o.limit?.max_matches === "number" ? o.limit.max_matches : 100,
  };
}

const findSchema = withReason(Type.Object({
  pattern: Type.String({ description: "Glob pattern (e.g. **/*.ts)." }),
  path: Type.Optional(Type.String()),
  limit: Type.Optional(Type.Number()),
}));

export function createFindTool(cwd: string, config: WookieeConfig): ToolDefinition<typeof findSchema, any> {
  const inner = createFindToolDefinition(cwd);
  const lo = limitOpts(config, "find");
  return {
    name: "find", label: "find", description: "Find files by glob pattern.",
    promptSnippet: "Find files (find).", parameters: findSchema,
    async execute(id, params, signal, onUpdate, ctx) {
      const p = stripReason(params) as any;
      return inner.execute(id, { ...p, limit: clampLimit(p.limit, lo) } as any, signal, onUpdate as any, ctx);
    },
  };
}

const grepSchema = withReason(Type.Object({
  pattern: Type.String({ description: "Search pattern." }),
  path: Type.Optional(Type.String()),
  glob: Type.Optional(Type.String()),
  ignoreCase: Type.Optional(Type.Boolean()),
  literal: Type.Optional(Type.Boolean()),
  context: Type.Optional(Type.Number()),
  limit: Type.Optional(Type.Number()),
}));

export function createGrepTool(cwd: string, config: WookieeConfig): ToolDefinition<typeof grepSchema, any> {
  const inner = createGrepToolDefinition(cwd);
  const lo = limitOpts(config, "grep");
  return {
    name: "grep", label: "grep", description: "Search file contents for a pattern.",
    promptSnippet: "Search contents (grep).", parameters: grepSchema,
    async execute(id, params, signal, onUpdate, ctx) {
      const p = stripReason(params) as any;
      return inner.execute(id, { ...p, limit: clampLimit(p.limit, lo) } as any, signal, onUpdate as any, ctx);
    },
  };
}
```

- [ ] **Step 4: Run → PASS; typecheck → 0.** (If the inner find/grep need `ctx.cwd` or signal, the tests pass `{ cwd }`; adjust the stub minimally if needed.)

- [ ] **Step 5: Commit**
```bash
git add src/tools/search.ts src/tools/search.test.ts
git commit -m "feat(tools): find + grep (wrap built-ins, clamp limits, reason)"
```

---

## Task 6: Shell runtime — buffer + spawn (PTY/pipe abstraction)

**Files:** Create `src/tools/shell/runtime/buffer.ts`, `src/tools/shell/runtime/spawn.ts`; Test: `src/tools/shell/runtime/buffer.test.ts`.

- [ ] **Step 1: Write `buffer.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { RingBuffer } from "./buffer.ts";

test("RingBuffer keeps head+tail under cap, marks truncation", () => {
  const b = new RingBuffer(10);
  b.push(Buffer.from("abcdefghij")); // exactly 10
  assert.equal(b.text(), "abcdefghij");
  assert.ok(!b.truncated);
  b.push(Buffer.from("KLMNOP"));
  assert.ok(b.truncated);
  const t = b.text();
  assert.ok(t.startsWith("abcde")); // head retained
  assert.ok(t.endsWith("KLMNOP"));  // tail retained
  assert.ok(t.length <= 10 + 64);   // cap (plus elision marker allowance)
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement `src/tools/shell/runtime/buffer.ts`**
```ts
/** Keeps the first and last bytes under a byte cap, eliding the middle. */
export class RingBuffer {
  private chunks: Buffer[] = [];
  private total = 0;
  truncated = false;
  constructor(private readonly cap: number) {}

  push(chunk: Buffer): void {
    this.chunks.push(chunk);
    this.total += chunk.length;
    if (this.total > this.cap) this.compact();
  }

  private compact(): void {
    const all = Buffer.concat(this.chunks);
    if (all.length <= this.cap) { this.chunks = [all]; this.total = all.length; return; }
    this.truncated = true;
    const half = Math.floor(this.cap / 2);
    const head = all.subarray(0, half);
    const tail = all.subarray(all.length - half);
    this.chunks = [head, tail];
    this.total = head.length + tail.length;
  }

  text(): string {
    if (!this.truncated) return Buffer.concat(this.chunks).toString("utf8");
    const [head, tail] = this.chunks;
    return `${head.toString("utf8")}\n…[output truncated]…\n${tail.toString("utf8")}`;
  }
}
```

- [ ] **Step 4: Implement `src/tools/shell/runtime/spawn.ts`** — PTY via optional `node-pty-prebuilt-multiarch`, else `child_process` pipes. (No unit test — exercised via session tests + manual smoke.)
```ts
import { spawn as cpSpawn } from "node:child_process";

export interface SpawnOptions {
  command: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  tty: boolean;
}
export type ExitHandler = (code: number | null, signal: string | null) => void;

export interface SpawnedChild {
  readonly pid: number | undefined;
  readonly tty: boolean;
  write(data: string): boolean;
  onData(handler: (chunk: Buffer) => void): void;
  onExit(handler: ExitHandler): void;
  kill(signal?: NodeJS.Signals): void;
}

let ptyMod: any | null | undefined;
function loadPty(): any | null {
  if (ptyMod !== undefined) return ptyMod;
  try { ptyMod = require("node-pty-prebuilt-multiarch"); } catch { ptyMod = null; }
  return ptyMod;
}
export function isPtyAvailable(): boolean { return loadPty() !== null; }

export function spawnChild(opts: SpawnOptions): SpawnedChild {
  const pty = opts.tty ? loadPty() : null;
  if (pty) {
    const child = pty.spawn("bash", ["-lc", opts.command], { name: "xterm-256color", cols: 120, rows: 30, cwd: opts.cwd, env: opts.env });
    let exited = false;
    return {
      pid: child.pid, tty: true,
      write: (d) => { if (exited) return false; try { child.write(d); return true; } catch { return false; } },
      onData: (h) => child.onData((s: string) => h(Buffer.from(s, "utf8"))),
      onExit: (h) => child.onExit((e: { exitCode: number; signal?: number }) => { exited = true; h(e.exitCode, e.signal != null ? String(e.signal) : null); }),
      kill: (sig) => { try { child.kill(sig); } catch { /* gone */ } },
    };
  }
  const child = cpSpawn("bash", ["-lc", opts.command], { cwd: opts.cwd, env: opts.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
  return {
    pid: child.pid, tty: false,
    write: (d) => { if (!child.stdin || child.stdin.destroyed) return false; return child.stdin.write(d); },
    onData: (h) => { child.stdout?.on("data", h); child.stderr?.on("data", h); },
    onExit: (h) => child.on("exit", (code, signal) => h(code, signal)),
    kill: (sig = "SIGTERM") => { if (child.pid) { try { process.kill(-child.pid, sig); } catch { try { process.kill(child.pid, sig); } catch { /* gone */ } } } },
  };
}
```

> `require` in an ESM (`type: module`) file: use `import { createRequire } from "node:module"; const require = createRequire(import.meta.url);` at the top of `spawn.ts`. Reconcile during implementation; the test/typecheck will catch it.

- [ ] **Step 5: Run buffer test → PASS; typecheck → 0.**

- [ ] **Step 6: Commit**
```bash
git add src/tools/shell/runtime/buffer.ts src/tools/shell/runtime/buffer.test.ts src/tools/shell/runtime/spawn.ts
git commit -m "feat(tools): shell runtime — ring buffer + PTY/pipe spawn abstraction"
```

---

## Task 7: Shell runtime — session + store + escalate

**Files:** Create `src/tools/shell/runtime/session.ts`, `store.ts`, `escalate.ts`; Test: `session.test.ts`, `store.test.ts`.

- [ ] **Step 1: Write `session.test.ts`** (uses real `bash` — runs a quick command)
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { ExecSession } from "./session.ts";

test("ExecSession captures output and exit code of a quick command", async () => {
  const s = new ExecSession(1, { command: "echo hello", cwd: process.cwd(), env: process.env, tty: false });
  s.start();
  const code = await s.waitForExit(5000);
  assert.equal(code, 0);
  assert.match(s.outputText(), /hello/);
});

test("ExecSession reports running then not running", async () => {
  const s = new ExecSession(2, { command: "sleep 0.3", cwd: process.cwd(), env: process.env, tty: false });
  s.start();
  assert.equal(s.hasExited, false);
  await s.waitForExit(5000);
  assert.equal(s.hasExited, true);
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement `src/tools/shell/runtime/session.ts`**
```ts
import { spawnChild, type SpawnedChild, type SpawnOptions } from "./spawn.ts";
import { RingBuffer } from "./buffer.ts";

const CAP = 1024 * 1024;

export class ExecSession {
  private child?: SpawnedChild;
  private buf = new RingBuffer(CAP);
  private exited = false;
  private exitCode: number | null = null;
  private exitWaiters: Array<(code: number | null) => void> = [];
  readonly startedAt = Date.now();
  constructor(public readonly id: number, private readonly opts: SpawnOptions) {}

  get pid() { return this.child?.pid; }
  get hasExited() { return this.exited; }
  get code() { return this.exitCode; }
  get command() { return this.opts.command; }
  get tty() { return this.child?.tty ?? this.opts.tty; }

  start(): void {
    this.child = spawnChild(this.opts);
    this.child.onData((chunk) => this.buf.push(chunk));
    this.child.onExit((code) => {
      this.exited = true;
      this.exitCode = code;
      for (const w of this.exitWaiters) w(code);
      this.exitWaiters = [];
    });
  }

  write(data: string): boolean { return this.child?.write(data) ?? false; }
  outputText(): string { return this.buf.text(); }
  outputTruncated(): boolean { return this.buf.truncated; }
  kill(signal?: NodeJS.Signals): void { this.child?.kill(signal); }

  /** Resolve with exit code, or null on timeout (process still running). */
  waitForExit(timeoutMs: number): Promise<number | null> {
    if (this.exited) return Promise.resolve(this.exitCode);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.exitWaiters = this.exitWaiters.filter((w) => w !== onExit);
        resolve(null);
      }, timeoutMs);
      const onExit = (code: number | null) => { clearTimeout(timer); resolve(code); };
      this.exitWaiters.push(onExit);
    });
  }
}
```

- [ ] **Step 4: Implement `src/tools/shell/runtime/escalate.ts`**
```ts
import type { ExecSession } from "./session.ts";

/** SIGTERM, wait, then SIGKILL. Returns true if it exited. */
export async function escalateKill(session: ExecSession, graceMs = 2000): Promise<boolean> {
  if (session.hasExited) return true;
  session.kill("SIGTERM");
  const code = await session.waitForExit(graceMs);
  if (code !== null || session.hasExited) return true;
  session.kill("SIGKILL");
  await session.waitForExit(500);
  return session.hasExited;
}
```

- [ ] **Step 5: Write `store.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { SessionStore } from "./store.ts";

test("SessionStore assigns ids and enforces the concurrency cap", () => {
  const store = new SessionStore();
  const a = store.create({ command: "sleep 1", cwd: process.cwd(), env: process.env, tty: false, kind: "background", maxConcurrent: 2 });
  const b = store.create({ command: "sleep 1", cwd: process.cwd(), env: process.env, tty: false, kind: "background", maxConcurrent: 2 });
  assert.notEqual(a.id, b.id);
  assert.throws(() => store.create({ command: "sleep 1", cwd: process.cwd(), env: process.env, tty: false, kind: "background", maxConcurrent: 2 }), /concurrent/i);
  store.get(a.id)!.kill("SIGKILL");
  store.get(b.id)!.kill("SIGKILL");
});
```

- [ ] **Step 6: Implement `src/tools/shell/runtime/store.ts`**
```ts
import { ExecSession } from "./session.ts";
import type { SpawnOptions } from "./spawn.ts";

export type SessionKind = "background" | "monitor";
export interface CreateOptions extends SpawnOptions { kind: SessionKind; maxConcurrent: number; }

export class SessionStore {
  private sessions = new Map<number, ExecSession>();
  private kinds = new Map<number, SessionKind>();
  private nextId = 1;

  create(opts: CreateOptions): ExecSession {
    const live = [...this.sessions.values()].filter((s) => !s.hasExited && this.kinds.get(s.id) === opts.kind);
    if (live.length >= opts.maxConcurrent) {
      throw new Error(`max concurrent ${opts.kind} sessions reached (${opts.maxConcurrent})`);
    }
    const id = this.nextId++;
    const session = new ExecSession(id, opts);
    this.sessions.set(id, session);
    this.kinds.set(id, opts.kind);
    session.start();
    return session;
  }

  get(id: number): ExecSession | undefined { return this.sessions.get(id); }
  list(): Array<{ id: number; kind: SessionKind; command: string; running: boolean; pid?: number }> {
    return [...this.sessions.values()].map((s) => ({ id: s.id, kind: this.kinds.get(s.id)!, command: s.command, running: !s.hasExited, pid: s.pid }));
  }
  remove(id: number): void { this.sessions.delete(id); this.kinds.delete(id); }
  terminateAll(): void { for (const s of this.sessions.values()) if (!s.hasExited) s.kill("SIGKILL"); this.sessions.clear(); this.kinds.clear(); }
}
```

- [ ] **Step 7: Run session + store tests → PASS; typecheck → 0.**

- [ ] **Step 8: Commit**
```bash
git add src/tools/shell/runtime/session.ts src/tools/shell/runtime/store.ts src/tools/shell/runtime/escalate.ts src/tools/shell/runtime/session.test.ts src/tools/shell/runtime/store.test.ts
git commit -m "feat(tools): shell runtime — session, store (caps), kill escalation"
```

---

## Task 8: `shell` tool (oneshot/background/monitor/wait) + `shell_write` + `shells`

**Files:** Create `src/tools/shell/shell-tools.ts`; Test: `src/tools/shell/shell-tools.test.ts`.

Per-type behavior. `background`/`wait` notify the agent via injected callbacks so the tool defs stay testable. Output for background/monitor is mirrored to a temp log file via `outputText()` snapshots written on demand.

- [ ] **Step 1: Write `shell-tools.test.ts`** (oneshot end-to-end with real bash; background returns a taskId; wait joins)
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { SessionStore } from "./runtime/store.ts";
import { createShellTools } from "./shell-tools.ts";
import { defaultConfig } from "../../config/index.ts";

function tools() {
  const store = new SessionStore();
  const notes: any[] = [];
  const defs = createShellTools(process.cwd(), defaultConfig(), { store, notify: (m) => notes.push(m) });
  const byName = Object.fromEntries(defs.map((d) => [d.name, d]));
  return { byName, store, notes };
}

test("shell oneshot runs and returns output + exit code", async () => {
  const { byName } = tools();
  const res = await byName.shell.execute("id", { type: "oneshot", command: "echo hi", reason: "r" } as any, undefined, undefined, { cwd: process.cwd() } as any);
  const text = res.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /hi/);
});

test("shell background returns a taskId and shells list shows it", async () => {
  const { byName, store } = tools();
  const res = await byName.shell.execute("id", { type: "background", command: "sleep 0.2", reason: "r" } as any, undefined, undefined, { cwd: process.cwd() } as any);
  const det = (res as any).details;
  assert.ok(typeof det.taskId === "number");
  const listed = store.list().some((s) => s.id === det.taskId);
  assert.ok(listed);
  store.get(det.taskId)!.kill("SIGKILL");
});

test("shell wait joins a background task and returns its output", async () => {
  const { byName } = tools();
  const bg = await byName.shell.execute("id", { type: "background", command: "echo done", reason: "r" } as any, undefined, undefined, { cwd: process.cwd() } as any);
  const taskId = (bg as any).details.taskId;
  const res = await byName.shell.execute("id2", { type: "wait", command: String(taskId), reason: "r" } as any, undefined, undefined, { cwd: process.cwd() } as any);
  const text = res.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /done/);
});

test("shell_write sends stdin to a background session", async () => {
  const { byName } = tools();
  const bg = await byName.shell.execute("id", { type: "background", command: "cat", reason: "r", tty: false } as any, undefined, undefined, { cwd: process.cwd() } as any);
  const taskId = (bg as any).details.taskId;
  await byName.shell_write.execute("id2", { session_id: taskId, chars: "ping\\n", reason: "r" } as any, undefined, undefined, {} as any);
  // give cat a moment to echo
  await new Promise((r) => setTimeout(r, 150));
  const out = await byName.shells.execute("id3", { action: "output", session_id: taskId, reason: "r" } as any, undefined, undefined, {} as any);
  const text = out.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /ping/);
});
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement `src/tools/shell/shell-tools.ts`** — use `StringEnum` from `@earendil-works/pi-ai`. Decode `chars` C-escapes (at minimum `\n \t \r \x03` and `\xHH`); `chars_b64` via Buffer. `oneshot` uses a transient `ExecSession` (kind doesn't matter; don't register in store). `background`/`monitor` register in `store` with the configured caps; `background` schedules a `notify` on exit; `monitor` streams matched lines via `notify` (here `notify` is the injected callback; the index wiring maps it to `pi.sendMessage`). `wait` joins a taskId (≤ timeout) or, with no taskId, resolves after the timeout (the index wiring maps that to a re-invoke). Timeout parsed via `parseDuration` with config defaults (2m default, 10m max).
```ts
import { Type } from "typebox";
import { StringEnum } from "@earendil-works/pi-ai";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { WookieeConfig } from "../../config/index.ts";
import { parseDuration } from "../../config/index.ts";
import { withReason, stripReason } from "../reason.ts";
import { ExecSession } from "./runtime/session.ts";
import { escalateKill } from "./runtime/escalate.ts";
import { SessionStore } from "./runtime/store.ts";

export interface ShellNotice { kind: "background-exit" | "monitor-line" | "wait-wake"; taskId?: number; text: string; }
export interface ShellDeps { store: SessionStore; notify: (n: ShellNotice) => void; }

function decodeChars(s: string): string {
  return s.replace(/\\x([0-9a-fA-F]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t").replace(/\\0/g, "\0");
}

const shellSchema = withReason(Type.Object({
  command: Type.String({ description: "Command (for type=wait, the taskId to join, or empty to just wait)." }),
  type: StringEnum(["oneshot", "background", "monitor", "wait"] as const),
  timeout: Type.Optional(Type.String({ description: 'Humantime e.g. "2m" (oneshot/wait).' })),
  tty: Type.Optional(Type.Boolean({ description: "Allocate a PTY (background/monitor)." })),
}));

const writeSchema = withReason(Type.Object({
  session_id: Type.Number(),
  chars: Type.Optional(Type.String({ description: "Text with C-escapes (\\n, \\x03, …)." })),
  chars_b64: Type.Optional(Type.String({ description: "Raw bytes, base64. Mutually exclusive with chars." })),
}));

const shellsSchema = withReason(Type.Object({
  action: StringEnum(["list", "stop", "output"] as const),
  session_id: Type.Optional(Type.Number()),
  signal: Type.Optional(Type.String()),
}));

export function createShellTools(cwd: string, config: WookieeConfig, deps: ShellDeps): ToolDefinition<any, any>[] {
  const o = (config.tools.shell?.options ?? {}) as any;
  const defTimeout = typeof o.timeout?.default === "string" ? o.timeout.default : "2m";
  const maxTimeout = typeof o.timeout?.max === "string" ? o.timeout.max : "10m";
  const bgCap = o.background?.max_concurrent ?? 10;
  const monCap = o.monitor?.max_concurrent ?? 2;

  function timeoutMs(t: string | undefined): number {
    let ms = parseDuration(defTimeout); try { if (t) ms = parseDuration(t); } catch { /* default */ }
    let max = parseDuration(maxTimeout); try { max = parseDuration(maxTimeout); } catch { /* */ }
    return Math.min(ms, max);
  }

  const shell: ToolDefinition<typeof shellSchema, any> = {
    name: "shell", label: "shell", description: "Run a shell command (oneshot|background|monitor|wait).",
    promptSnippet: "Run shell commands (shell).", parameters: shellSchema,
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const p = stripReason(params) as { command: string; type: string; timeout?: string; tty?: boolean };
      const wd = (ctx as any)?.cwd ?? cwd;
      if (p.type === "oneshot") {
        const s = new ExecSession(-1, { command: p.command, cwd: wd, env: process.env, tty: false });
        s.start();
        const code = await s.waitForExit(timeoutMs(p.timeout));
        if (code === null) { await escalateKill(s); return { content: [{ type: "text", text: `Timed out.\n${s.outputText()}` }], details: { timedOut: true } }; }
        return { content: [{ type: "text", text: `exit ${code}\n${s.outputText()}` }], details: { exitCode: code } };
      }
      if (p.type === "background" || p.type === "monitor") {
        const kind = p.type;
        const session = deps.store.create({ command: p.command, cwd: wd, env: process.env, tty: p.tty ?? (kind === "background"), kind, maxConcurrent: kind === "background" ? bgCap : monCap });
        if (kind === "background") {
          void session.waitForExit(timeoutMs(maxTimeout)).then((code) => {
            deps.notify({ kind: "background-exit", taskId: session.id, text: `[task ${session.id}] exited ${code}\n${session.outputText().slice(-2000)}` });
          });
        }
        // monitor streaming is wired in index.ts via onData → notify; here we just register.
        return { content: [{ type: "text", text: `[task ${session.id}] started (${kind}). Use shells(action=output, session_id=${session.id}) or wait.` }], details: { taskId: session.id, kind } };
      }
      // wait
      const taskId = parseInt(p.command, 10);
      if (Number.isFinite(taskId)) {
        const s = deps.store.get(taskId);
        if (!s) return { content: [{ type: "text", text: `no such task ${taskId}` }], details: { error: "no-such-task" } };
        const code = await s.waitForExit(timeoutMs(p.timeout));
        return { content: [{ type: "text", text: code === null ? `[task ${taskId}] still running\n${s.outputText()}` : `[task ${taskId}] exit ${code}\n${s.outputText()}` }], details: { taskId, exitCode: code } };
      }
      // no task → schedule a wake
      deps.notify({ kind: "wait-wake", text: `wait elapsed (${p.timeout ?? defTimeout})` });
      return { content: [{ type: "text", text: `waited ${p.timeout ?? defTimeout}` }], details: { waited: true } };
    },
  };

  const shell_write: ToolDefinition<typeof writeSchema, any> = {
    name: "shell_write", label: "shell_write", description: "Send stdin to a running background/monitor session.",
    promptSnippet: "Send input to a shell session (shell_write).", parameters: writeSchema,
    async execute(_id, params) {
      const p = stripReason(params) as { session_id: number; chars?: string; chars_b64?: string };
      const s = deps.store.get(p.session_id);
      if (!s) throw new Error(`no such session ${p.session_id}`);
      const data = p.chars_b64 != null ? Buffer.from(p.chars_b64, "base64").toString("binary") : decodeChars(p.chars ?? "");
      const ok = s.write(data);
      return { content: [{ type: "text", text: ok ? "sent" : "write failed (session not writable)" }], details: { ok } };
    },
  };

  const shells: ToolDefinition<typeof shellsSchema, any> = {
    name: "shells", label: "shells", description: "Manage shell sessions: list | stop | output.",
    promptSnippet: "List/stop/read shell sessions (shells).", parameters: shellsSchema,
    async execute(_id, params) {
      const p = stripReason(params) as { action: string; session_id?: number; signal?: string };
      if (p.action === "list") {
        return { content: [{ type: "text", text: JSON.stringify(deps.store.list(), null, 2) }], details: { sessions: deps.store.list() } };
      }
      if (p.session_id == null) throw new Error(`shells ${p.action} requires session_id`);
      const s = deps.store.get(p.session_id);
      if (!s) throw new Error(`no such session ${p.session_id}`);
      if (p.action === "output") {
        return { content: [{ type: "text", text: s.outputText() }], details: { taskId: p.session_id, running: !s.hasExited } };
      }
      // stop
      const ok = await escalateKill(s);
      deps.store.remove(p.session_id);
      return { content: [{ type: "text", text: ok ? `stopped ${p.session_id}` : `failed to stop ${p.session_id}` }], details: { ok } };
    },
  };

  return [shell, shell_write, shells];
}
```

- [ ] **Step 4: Run → PASS; typecheck → 0.** (The `cat`/`shell_write` test may be timing-sensitive; if flaky, increase the 150ms wait — do not change the assertion intent.)

- [ ] **Step 5: Commit**
```bash
git add src/tools/shell/shell-tools.ts src/tools/shell/shell-tools.test.ts
git commit -m "feat(tools): shell (oneshot/background/monitor/wait) + shell_write + shells"
```

---

## Task 9: Options schemas + `/tasks` command + index wiring

**Files:** Create `src/tools/options-schemas.ts`, `src/tools/shell/tasks-command.ts`, `src/tools/index.ts`. Modify `extensions/wookiee/index.ts`.

- [ ] **Step 1: Implement `src/tools/options-schemas.ts`** — register lightweight validators for known tool options (warn on wrong-typed limits/caps). Example:
```ts
import { registerToolOptionsSchema, type ToolOptionsValidator } from "../config/index.ts";

const limitObj: ToolOptionsValidator = (o) => {
  const errs: string[] = [];
  const lim = (o as any).limit;
  if (lim !== undefined && (typeof lim !== "object" || lim === null)) errs.push("options.limit must be a mapping");
  return errs;
};

export function registerToolOptionsSchemas(): void {
  for (const t of ["file_read", "find", "grep"]) registerToolOptionsSchema(t, limitObj);
  registerToolOptionsSchema("shell", (o) => {
    const errs: string[] = [];
    const bg = (o as any).background;
    if (bg && typeof bg.max_concurrent !== "undefined" && typeof bg.max_concurrent !== "number") errs.push("shell.options.background.max_concurrent must be a number");
    return errs;
  });
}
```

- [ ] **Step 2: Implement `src/tools/shell/tasks-command.ts`** — a `/tasks` command listing sessions and offering to stop one (gate on `ctx.hasUI`):
```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { SessionStore } from "./runtime/store.ts";
import { escalateKill } from "./runtime/escalate.ts";

export function registerTasksCommand(pi: ExtensionAPI, store: SessionStore): void {
  pi.registerCommand("tasks", {
    description: "List and manage running shell sessions",
    handler: async (_args, ctx) => {
      const list = store.list();
      if (!ctx.hasUI) { process.stdout.write(JSON.stringify(list, null, 2) + "\n"); return; }
      if (list.length === 0) { ctx.ui.notify("no shell sessions", "info"); return; }
      const labels = list.map((s) => `${s.id} [${s.kind}] ${s.running ? "running" : "exited"} — ${s.command.slice(0, 50)}`);
      const picked = await ctx.ui.select("Shell sessions", [...labels, "Close"]);
      if (!picked || picked === "Close") return;
      const id = Number(picked.split(" ")[0]);
      const action = await ctx.ui.select(`Session ${id}`, ["Stop", "Cancel"]);
      if (action === "Stop") {
        const s = store.get(id);
        if (s) { await escalateKill(s); store.remove(id); ctx.ui.notify(`stopped ${id}`, "info"); }
      }
    },
  });
}
```

- [ ] **Step 3: Implement `src/tools/index.ts`** — `installToolSuite(pi, store)`: register all tool defs, register options schemas, register `/tasks`, and on `session_start`/`session_tree` set the active tools to (current minus the 7 built-ins) plus enabled wookiee tools; wire shell `notify` → `pi.sendMessage`/`sendUserMessage`; wire monitor streaming via the session's output (poll-based or onData hook through the store). Reconcile `registerTool`, `getActiveTools`/`setActiveTools`, `sendMessage` against the d.ts.
```ts
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { ConfigStore } from "../config/index.ts";
import { BUILTIN_TOOL_NAMES, CONFIG_KEY_TO_TOOL } from "./registry.ts";
import { createFileReadTool } from "./file-read.ts";
import { createFileWriteTool } from "./file-write.ts";
import { createFileEditTool } from "./file-edit.ts";
import { createFindTool, createGrepTool } from "./search.ts";
import { createShellTools, type ShellNotice } from "./shell/shell-tools.ts";
import { SessionStore } from "./shell/runtime/store.ts";
import { registerTasksCommand } from "./shell/tasks-command.ts";
import { registerToolOptionsSchemas } from "./options-schemas.ts";

export function installToolSuite(pi: ExtensionAPI, configStore: ConfigStore): void {
  registerToolOptionsSchemas();
  const sessions = new SessionStore();

  const notify = (n: ShellNotice) => {
    pi.sendMessage({ customType: "wookiee:shell", content: n.text, display: true, details: n }, { triggerTurn: n.kind !== "monitor-line", deliverAs: "followUp" });
  };

  const buildAndRegister = (cwd: string) => {
    const config = configStore.get();
    const cwdNow = cwd;
    const defs = [
      createFileReadTool(cwdNow, config),
      createFileWriteTool(cwdNow, config),
      createFileEditTool(cwdNow, config),
      createFindTool(cwdNow, config),
      createGrepTool(cwdNow, config),
      ...createShellTools(cwdNow, config, { store: sessions, notify }),
    ];
    for (const def of defs) {
      const cfgKey = Object.keys(CONFIG_KEY_TO_TOOL).find((k) => CONFIG_KEY_TO_TOOL[k] === def.name);
      const enabled = cfgKey ? config.tools[cfgKey]?.enabled !== false && config.tools[def.name]?.enabled !== false : true;
      if (enabled) pi.registerTool(def as any);
    }
    // drop built-ins, keep our tools active
    const active = pi.getActiveTools().filter((n) => !(BUILTIN_TOOL_NAMES as readonly string[]).includes(n));
    for (const def of defs) if (!active.includes(def.name)) active.push(def.name);
    pi.setActiveTools(active);
  };

  pi.on("session_start", async (_e, ctx: ExtensionContext) => buildAndRegister(ctx.cwd));
  pi.on("session_tree", async (_e, ctx: ExtensionContext) => buildAndRegister(ctx.cwd));
  pi.on("session_shutdown", async () => sessions.terminateAll());
  registerTasksCommand(pi, sessions);
}
```

> IMPORTANT config-key reconciliation: the Cycle-2 engine gates by the tool name present in `config.tools`. Since tools register as `file_read` but the user's `settings.yaml` uses `read`, Task 9 must ALSO make `config.tools.file_read` resolve. Simplest: in `extensions/wookiee/index.ts`, after loading config, alias config keys to tool names (copy `config.tools.read` → `config.tools.file_read`, etc.) before the permission engine reads it. Implement this aliasing in the config load step or a small adapter, and ADD a test asserting an `examples/settings.yaml`-style config exposes `file_read`/`file_write`/`file_edit` after aliasing. Reconcile exactly where this belongs (config store vs adapter) and report.

- [ ] **Step 4: Wire into `extensions/wookiee/index.ts`** — add `import { installToolSuite } from "../../src/tools/index.ts";` and call `installToolSuite(pi, store);` after `installPermissionEngine(pi, store);`. Apply the config-key aliasing so the permission engine and tools agree on names.

- [ ] **Step 5: Typecheck + full suite** — `npm test`; reconcile all signature mismatches against the d.ts. Expect all unit tests green.

- [ ] **Step 6: Manual smoke test (end-to-end)** — verify built-ins are replaced and a tool runs gated:
```bash
mkdir -p /tmp/wk-tools/.pi
cat > /tmp/wk-tools/.pi/settings.yaml <<'YAML'
permissions:
  rules:
    paths:
      "./**": allow
    shell:
      "echo *": allow
tools:
  read: { enabled: true, read_only: true, matcher_param: path, path_matcher_param: path }
  shell: { enabled: true, matcher_param: command, path_matcher_param: command }
YAML
cd /tmp/wk-tools && echo "hello from wookiee" > sample.txt
timeout 60 pi -e /home/arnold/.pi/agent/custom-extensions/pi-wookiee/extensions/wookiee/index.ts --list-tools </dev/null 2>&1 | head -30 || true
timeout 60 pi -e /home/arnold/.pi/agent/custom-extensions/pi-wookiee/extensions/wookiee/index.ts -p "Use file_read to read sample.txt and tell me its contents, then use shell oneshot to run: echo done" </dev/null 2>&1 | tail -30
rm -rf /tmp/wk-tools
```
Expected: the extension loads; `file_read`/`shell` are present (built-in `read`/`bash` are gone); the agent reads the file and runs the echo. Report observed output. (If `--list-tools` from the introspection extension isn't loaded here, skip that line; the `-p` run is the key check.)

- [ ] **Step 7: Commit**
```bash
git add src/tools/options-schemas.ts src/tools/shell/tasks-command.ts src/tools/index.ts extensions/wookiee/index.ts
git commit -m "feat(tools): options schemas, /tasks, and tool-suite wiring (replace built-ins)"
```

---

## Self-review notes (plan author)

- **Spec coverage:** file_read text/dir/image + sharp (T2); file_write (T3); multi-file file_edit preflight+rollback+queue (T4); find/grep + limit clamp (T5); required `reason` (T1, used everywhere); shell oneshot/background/monitor/wait + runtime (T6–T8); shell_write chars/chars_b64 (T8); shells list/stop/output (T8); /tasks (T9); built-in replacement via setActiveTools + options schemas + formatter reuse-ready (T9). PTY optional with pipe fallback (T6). Concurrency caps (T7/T8).
- **Deferred / pragmatic (noted):** custom formatter-driven TUI rendering (`renderCall`/`renderResult`) is NOT implemented in v1 — tools omit custom renderers and inherit pi defaults; the formatter (Cycle 2) is used by the permission prompt. Monitor per-line streaming is wired via `notify`→`sendMessage` in index; the precise onData→message hook is reconciled in T9. The config-key→tool-name aliasing (read→file_read) is handled in T9 wiring so the engine + tools agree; covered by a test.
- **Reconciliation required during build:** exact `create*ToolDefinition` option/`execute` arity, `registerTool`/`setActiveTools`/`getActiveTools`/`sendMessage` signatures, `StringEnum` import, ESM `require` for node-pty (`createRequire`). The implementer adapts to the installed d.ts; tests/typecheck are the gate.
- **Type consistency:** `withReason`/`stripReason`, `clampLimit`/`resolveSizeBytes`, `BUILTIN_TOOL_NAMES`/`CONFIG_KEY_TO_TOOL`/`WOOKIEE_TOOL_NAMES`, `createFile{Read,Write,Edit}Tool`, `create{Find,Grep}Tool`, `createShellTools`/`ShellDeps`/`ShellNotice`, `SessionStore`/`ExecSession`/`escalateKill`/`RingBuffer`/`spawnChild`/`SpawnedChild`, `installToolSuite` are used consistently.
- **Risk:** native deps (`sharp` required, `node-pty` optional) must install in this env (T0 verifies). Shell tests spawn real `bash` (fast commands) — keep timeouts generous.
```
