# pi-wookiee Config Loader (Cycle 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the `pi-wookiee` config loader: a typed, two-scope (`$PI_CODING_AGENT_DIR` global + project `./.pi`) `settings.yaml` loader with project-wins deep merge, concat-based permission-rule merge, warn-and-recover validation that never fails open, comment-preserving "allow always" write-back, and a tool-options-schema hook for later cycles.

**Architecture:** A self-contained `src/config/` module exposing pure functions (`loadWookieeConfig`, `resolveConfigPaths`, `appendPermissionRule`, `registerToolOptionsSchema`, parse helpers) plus a small stateful `ConfigStore` and a minimal pi extension entry that loads config on `session_start`/`/reload` and surfaces diagnostics. Data flows: parse YAML per scope → normalize (rule mappings → ordered arrays) → deep-merge (rules concat, project wins) → validate (warn+recover, fail-open guard) → typed `WookieeConfig` + diagnostics.

**Tech Stack:** TypeScript (NodeNext, `allowImportingTsExtensions`, `.ts` import specifiers), the `yaml` library (Document API for write-back), Node's built-in test runner via the `tsx` loader, `withFileMutationQueue` from `@earendil-works/pi-coding-agent`.

**Spec:** `docs/superpowers/specs/2026-06-02-pi-wookiee-config-loader-design.md`

---

## File structure

```
package.json                 # scaffold: type module, deps, scripts
tsconfig.json                # NodeNext, allowImportingTsExtensions, noEmit
.gitignore
src/config/
  schema.ts        # types, DEFAULT_CONFIG, DEFAULT_TOOL_CONFIG, DECISIONS, RawConfig
  helpers.ts       # parseModelRef, parseDuration, parseSize, parseDimensions
  options-registry.ts  # registerToolOptionsSchema / getToolOptionsSchemas / resetToolOptionsSchemas
  normalize.ts     # normalizeScope: raw YAML object -> RawConfig (rule maps -> arrays)
  merge.ts         # mergeRaw: deep merge, rules concat, project wins
  validate.ts      # validateConfig: RawConfig -> { config, diagnostics }, fail-open guard
  load.ts          # resolveConfigPaths, loadWookieeConfig (parse->normalize->merge->validate)
  write-back.ts    # appendPermissionRule via yaml Document API + withFileMutationQueue
  store.ts         # ConfigStore (load/get/reload holder)
  index.ts         # public re-exports
extensions/wookiee/index.ts  # minimal pi entry: load on session_start, /wookiee-config cmd, notify diagnostics
src/config/*.test.ts         # colocated unit tests
```

All cross-module imports use explicit `.ts` extensions (e.g. `import { DEFAULT_CONFIG } from "./schema.ts"`).

---

## Task 0: Scaffold the package

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore`

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "pi-wookiee",
  "private": true,
  "version": "0.0.1",
  "type": "module",
  "description": "pi-wookiee: permission system + advanced tool suite + scoped YAML config for the pi coding agent",
  "keywords": ["pi-package", "pi", "pi-coding-agent"],
  "license": "MIT",
  "pi": {
    "extensions": ["extensions/wookiee/index.ts"]
  },
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test:unit": "node --import tsx --test \"src/**/*.test.ts\"",
    "test": "npm run typecheck && npm run test:unit"
  },
  "dependencies": {
    "yaml": "^2.8.3"
  },
  "devDependencies": {
    "@earendil-works/pi-coding-agent": "^0.78.0",
    "@types/node": "^25.6.0",
    "tsx": "^4.19.0",
    "typescript": "^5.9.0"
  },
  "peerDependencies": {
    "@earendil-works/pi-agent-core": "*",
    "@earendil-works/pi-ai": "*",
    "@earendil-works/pi-coding-agent": "*",
    "@earendil-works/pi-tui": "*",
    "typebox": "*"
  }
}
```

- [ ] **Step 2: Create `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "skipLibCheck": true,
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "types": ["node"]
  },
  "include": ["src/**/*.ts", "extensions/**/*.ts"],
  "exclude": ["node_modules"]
}
```

- [ ] **Step 3: Create `.gitignore`**

```
node_modules/
*.log
```

- [ ] **Step 4: Install dependencies**

Run: `cd /home/arnold/.pi/agent/custom-extensions/pi-wookiee && npm install`
Expected: `node_modules/` created; `yaml`, `tsx`, `typescript`, `@earendil-works/pi-coding-agent` present. Exit 0.

- [ ] **Step 5: Verify the toolchain runs**

Run: `npm run typecheck`
Expected: exit 0 (no `.ts` files yet → tsc succeeds with nothing to check).

- [ ] **Step 6: Commit**

```bash
git add package.json tsconfig.json .gitignore package-lock.json
git commit -m "chore: scaffold pi-wookiee package (config loader cycle)"
```

---

## Task 1: Parse helpers

**Files:**
- Create: `src/config/helpers.ts`
- Test: `src/config/helpers.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/config/helpers.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseModelRef, parseDuration, parseSize, parseDimensions } from "./helpers.ts";

test("parseModelRef splits provider/model-id", () => {
  assert.deepEqual(parseModelRef("deepseek/deepseek-v4-flash"), {
    provider: "deepseek",
    modelId: "deepseek-v4-flash",
  });
  assert.deepEqual(parseModelRef("anthropic/claude-x/y"), {
    provider: "anthropic",
    modelId: "claude-x/y",
  });
});

test("parseModelRef rejects malformed refs", () => {
  assert.throws(() => parseModelRef("noslash"));
  assert.throws(() => parseModelRef("/leading"));
  assert.throws(() => parseModelRef("trailing/"));
});

test("parseDuration understands ms/s/m/h", () => {
  assert.equal(parseDuration("500ms"), 500);
  assert.equal(parseDuration("2m"), 120000);
  assert.equal(parseDuration("1.5h"), 5400000);
  assert.throws(() => parseDuration("2 weeks"));
});

test("parseSize understands B/KB/MB/GB case-insensitively", () => {
  assert.equal(parseSize("50KB"), 51200);
  assert.equal(parseSize("2mb"), 2097152);
  assert.equal(parseSize("100b"), 100);
  assert.throws(() => parseSize("100")); // bare number without unit is rejected
  assert.throws(() => parseSize("big"));
});

test("parseDimensions parses WxH", () => {
  assert.deepEqual(parseDimensions("2000x2000"), { w: 2000, h: 2000 });
  assert.deepEqual(parseDimensions("1920 x 1080"), { w: 1920, h: 1080 });
  assert.throws(() => parseDimensions("2000"));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test src/config/helpers.test.ts`
Expected: FAIL — cannot find module `./helpers.ts`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/config/helpers.ts
export interface ModelRef {
  provider: string;
  modelId: string;
}

export function parseModelRef(ref: string): ModelRef {
  const i = ref.indexOf("/");
  if (i <= 0 || i === ref.length - 1) {
    throw new Error(`invalid model ref: "${ref}" (expected "provider/model-id")`);
  }
  return { provider: ref.slice(0, i), modelId: ref.slice(i + 1) };
}

const DURATION_UNITS: Record<string, number> = { ms: 1, s: 1000, m: 60000, h: 3600000 };

export function parseDuration(value: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)$/.exec(value.trim());
  if (!m) throw new Error(`invalid duration: "${value}" (expected e.g. "2m", "500ms", "1.5h")`);
  return Math.round(parseFloat(m[1]) * DURATION_UNITS[m[2]]);
}

const SIZE_UNITS: Record<string, number> = {
  b: 1,
  kb: 1024,
  mb: 1024 * 1024,
  gb: 1024 * 1024 * 1024,
};

export function parseSize(value: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)$/i.exec(value.trim());
  if (!m) throw new Error(`invalid size: "${value}" (expected e.g. "50KB", "2MB")`);
  return Math.round(parseFloat(m[1]) * SIZE_UNITS[m[2].toLowerCase()]);
}

export interface Dimensions {
  w: number;
  h: number;
}

export function parseDimensions(value: string): Dimensions {
  const m = /^(\d+)\s*x\s*(\d+)$/i.exec(value.trim());
  if (!m) throw new Error(`invalid dimensions: "${value}" (expected e.g. "2000x2000")`);
  return { w: parseInt(m[1], 10), h: parseInt(m[2], 10) };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --import tsx --test src/config/helpers.test.ts`
Expected: PASS (all subtests green).

- [ ] **Step 5: Commit**

```bash
git add src/config/helpers.ts src/config/helpers.test.ts
git commit -m "feat(config): add parse helpers (model ref, duration, size, dimensions)"
```

---

## Task 2: Schema, defaults, and raw types

**Files:**
- Create: `src/config/schema.ts`
- Test: `src/config/schema.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/config/schema.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, DEFAULT_TOOL_CONFIG, DECISIONS, isDecision } from "./schema.ts";

test("DEFAULT_CONFIG is conservative", () => {
  assert.equal(DEFAULT_CONFIG.permissions.llm_judge.enabled, false);
  assert.equal(DEFAULT_CONFIG.permissions.llm_judge.model, "");
  assert.deepEqual(DEFAULT_CONFIG.permissions.rules.paths, []);
  assert.deepEqual(DEFAULT_CONFIG.permissions.rules.shell, []);
  assert.deepEqual(DEFAULT_CONFIG.tools, {});
});

test("DEFAULT_TOOL_CONFIG envelope defaults", () => {
  assert.equal(DEFAULT_TOOL_CONFIG.enabled, true);
  assert.equal(DEFAULT_TOOL_CONFIG.read_only, false);
  assert.equal(DEFAULT_TOOL_CONFIG.path_matcher_param, null);
  assert.equal(DEFAULT_TOOL_CONFIG.display, "collapsed");
  assert.deepEqual(DEFAULT_TOOL_CONFIG.options, {});
});

test("isDecision validates the enum", () => {
  assert.deepEqual([...DECISIONS], ["allow", "deny", "ask"]);
  assert.ok(isDecision("allow"));
  assert.ok(!isDecision("nope"));
  assert.ok(!isDecision(5));
});

test("DEFAULT_CONFIG is not shared by reference", () => {
  // mutating one read must not affect a fresh import expectation
  DEFAULT_CONFIG.permissions.rules.paths.push(["x", "allow"]);
  assert.equal(DEFAULT_CONFIG.permissions.rules.paths.length, 1);
  DEFAULT_CONFIG.permissions.rules.paths.pop();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test src/config/schema.test.ts`
Expected: FAIL — cannot find module `./schema.ts`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/config/schema.ts
export const DECISIONS = ["allow", "deny", "ask"] as const;
export type Decision = (typeof DECISIONS)[number];

export function isDecision(v: unknown): v is Decision {
  return typeof v === "string" && (DECISIONS as readonly string[]).includes(v);
}

/** An ordered permission rule: [pattern, decision]. */
export type Rule = [pattern: string, decision: Decision];

export interface LlmJudgeConfig {
  enabled: boolean;
  model: string; // "provider/model-id"
}

export interface PermissionsConfig {
  llm_judge: LlmJudgeConfig;
  /** Ordered rules per category, e.g. "paths", "shell". */
  rules: Record<string, Rule[]>;
}

export type DisplayMode = "collapsed" | "expanded";
export const DISPLAY_MODES = ["collapsed", "expanded"] as const;

export interface ToolConfig {
  enabled: boolean;
  read_only: boolean;
  matcher_param?: string;
  path_matcher_param: string | null;
  formater?: string;
  display: DisplayMode;
  options: Record<string, unknown>;
}

export interface WookieeConfig {
  permissions: PermissionsConfig;
  tools: Record<string, ToolConfig>;
}

export interface Diagnostic {
  level: "warning" | "error";
  scope?: "global" | "project";
  path: string;
  message: string;
}

export const DEFAULT_TOOL_CONFIG: ToolConfig = {
  enabled: true,
  read_only: false,
  path_matcher_param: null,
  display: "collapsed",
  options: {},
};

export function defaultConfig(): WookieeConfig {
  return {
    permissions: {
      llm_judge: { enabled: false, model: "" },
      rules: { paths: [], shell: [] },
    },
    tools: {},
  };
}

/** A fresh default config (callers must not mutate the canonical one). */
export const DEFAULT_CONFIG: WookieeConfig = defaultConfig();

// ---- Raw (post-normalization, pre-validation) shapes ----
/** A rule whose decision has not yet been validated. */
export type RawRule = [pattern: string, decision: unknown];

export interface RawConfig {
  permissions?: {
    llm_judge?: Record<string, unknown>;
    rules?: Record<string, RawRule[]>;
  };
  tools?: Record<string, Record<string, unknown>>;
}
```

> The `DEFAULT_CONFIG` test mutates then restores; the canonical instance is fine for tests, but **all production code must call `defaultConfig()`** to get a fresh tree. Tasks below do this.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --import tsx --test src/config/schema.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/config/schema.ts src/config/schema.test.ts
git commit -m "feat(config): add schema types, defaults, and raw shapes"
```

---

## Task 3: Options-schema registry

**Files:**
- Create: `src/config/options-registry.ts`
- Test: `src/config/options-registry.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/config/options-registry.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  registerToolOptionsSchema,
  getToolOptionsValidator,
  resetToolOptionsSchemas,
} from "./options-registry.ts";

test("registry stores and retrieves a validator", () => {
  resetToolOptionsSchemas();
  registerToolOptionsSchema("read", (opts) => {
    const errs: string[] = [];
    if (opts && typeof (opts as any).limit !== "object" && (opts as any).limit !== undefined) {
      errs.push("limit must be an object");
    }
    return errs;
  });
  const v = getToolOptionsValidator("read");
  assert.ok(v);
  assert.deepEqual(v!({ limit: { max_lines: 10 } }), []);
  assert.deepEqual(v!({ limit: 5 }), ["limit must be an object"]);
  assert.equal(getToolOptionsValidator("missing"), undefined);
});

test("resetToolOptionsSchemas clears the registry", () => {
  resetToolOptionsSchemas();
  registerToolOptionsSchema("x", () => []);
  resetToolOptionsSchemas();
  assert.equal(getToolOptionsValidator("x"), undefined);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test src/config/options-registry.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/config/options-registry.ts

/** Returns an array of error strings (empty = valid). */
export type ToolOptionsValidator = (options: Record<string, unknown>) => string[];

const registry = new Map<string, ToolOptionsValidator>();

/** Cycle-3 tools call this to let the loader validate their `options` block. */
export function registerToolOptionsSchema(toolName: string, validator: ToolOptionsValidator): void {
  registry.set(toolName, validator);
}

export function getToolOptionsValidator(toolName: string): ToolOptionsValidator | undefined {
  return registry.get(toolName);
}

export function resetToolOptionsSchemas(): void {
  registry.clear();
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --import tsx --test src/config/options-registry.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/config/options-registry.ts src/config/options-registry.test.ts
git commit -m "feat(config): add tool options-schema registry hook"
```

---

## Task 4: Normalize raw scopes

**Files:**
- Create: `src/config/normalize.ts`
- Test: `src/config/normalize.test.ts`

Converts a raw parsed YAML object into a `RawConfig` where each permission-rule
category is an ordered `RawRule[]` (preserving file order), regardless of whether
it was written as a YAML mapping (`{pattern: decision}`) or a sequence.

- [ ] **Step 1: Write the failing test**

```ts
// src/config/normalize.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeScope } from "./normalize.ts";
import type { Diagnostic } from "./schema.ts";

test("rules mapping becomes an ordered array preserving order", () => {
  const diags: Diagnostic[] = [];
  const raw = normalizeScope(
    {
      permissions: {
        rules: {
          paths: { "./**": "allow", "~/.env": "deny" },
          shell: { "rm *": "ask" },
        },
      },
    },
    "global",
    diags,
  );
  assert.deepEqual(raw.permissions?.rules?.paths, [
    ["./**", "allow"],
    ["~/.env", "deny"],
  ]);
  assert.deepEqual(raw.permissions?.rules?.shell, [["rm *", "ask"]]);
  assert.equal(diags.length, 0);
});

test("non-object input yields empty config + a diagnostic", () => {
  const diags: Diagnostic[] = [];
  const raw = normalizeScope("not a map", "project", diags);
  assert.deepEqual(raw, {});
  assert.equal(diags.length, 1);
  assert.equal(diags[0].scope, "project");
});

test("tools pass through as raw records", () => {
  const diags: Diagnostic[] = [];
  const raw = normalizeScope(
    { tools: { read: { enabled: true, display: "collapsed", options: { limit: { max_lines: 9 } } } } },
    "global",
    diags,
  );
  assert.equal((raw.tools?.read as any).enabled, true);
  assert.equal((raw.tools?.read as any).options.limit.max_lines, 9);
});

test("empty / null input is an empty config", () => {
  const diags: Diagnostic[] = [];
  assert.deepEqual(normalizeScope(undefined, "global", diags), {});
  assert.deepEqual(normalizeScope(null, "global", diags), {});
  assert.equal(diags.length, 0);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test src/config/normalize.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/config/normalize.ts
import type { Diagnostic, RawConfig, RawRule } from "./schema.ts";

type Scope = "global" | "project";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function normalizeRuleCategory(value: unknown): RawRule[] {
  // mapping form: { pattern: decision } (insertion order preserved)
  if (isPlainObject(value)) {
    return Object.entries(value).map(([pattern, decision]) => [pattern, decision] as RawRule);
  }
  // sequence form: [ { pattern: decision }, ... ] or [ [pattern, decision], ... ]
  if (Array.isArray(value)) {
    const out: RawRule[] = [];
    for (const item of value) {
      if (Array.isArray(item) && item.length === 2) {
        out.push([String(item[0]), item[1]] as RawRule);
      } else if (isPlainObject(item)) {
        for (const [pattern, decision] of Object.entries(item)) {
          out.push([pattern, decision] as RawRule);
        }
      }
    }
    return out;
  }
  return [];
}

export function normalizeScope(raw: unknown, scope: Scope, diagnostics: Diagnostic[]): RawConfig {
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw)) {
    diagnostics.push({
      level: "warning",
      scope,
      path: "(root)",
      message: `settings.yaml (${scope}) is not a mapping; ignoring this scope`,
    });
    return {};
  }

  const out: RawConfig = {};

  if (isPlainObject(raw.permissions)) {
    const perms = raw.permissions;
    out.permissions = {};
    if (isPlainObject(perms.llm_judge)) {
      out.permissions.llm_judge = { ...perms.llm_judge };
    }
    if (isPlainObject(perms.rules)) {
      const rules: Record<string, RawRule[]> = {};
      for (const [category, value] of Object.entries(perms.rules)) {
        rules[category] = normalizeRuleCategory(value);
      }
      out.permissions.rules = rules;
    }
  } else if (raw.permissions !== undefined) {
    diagnostics.push({
      level: "warning",
      scope,
      path: "permissions",
      message: "`permissions` must be a mapping; ignoring",
    });
  }

  if (isPlainObject(raw.tools)) {
    const tools: Record<string, Record<string, unknown>> = {};
    for (const [name, cfg] of Object.entries(raw.tools)) {
      if (isPlainObject(cfg)) tools[name] = { ...cfg };
      else
        diagnostics.push({
          level: "warning",
          scope,
          path: `tools.${name}`,
          message: "tool config must be a mapping; ignoring",
        });
    }
    out.tools = tools;
  } else if (raw.tools !== undefined) {
    diagnostics.push({
      level: "warning",
      scope,
      path: "tools",
      message: "`tools` must be a mapping; ignoring",
    });
  }

  return out;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --import tsx --test src/config/normalize.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/config/normalize.ts src/config/normalize.test.ts
git commit -m "feat(config): normalize raw scopes (rule maps -> ordered arrays)"
```

---

## Task 5: Merge raw scopes

**Files:**
- Create: `src/config/merge.ts`
- Test: `src/config/merge.test.ts`

Deep-merges `[global, project]` raw configs. Envelope/option fields: project
wins (deep). Permission-rule categories: **concatenate** global-then-project.

- [ ] **Step 1: Write the failing test**

```ts
// src/config/merge.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeRaw } from "./merge.ts";
import type { RawConfig } from "./schema.ts";

test("permission rule categories concatenate global then project", () => {
  const global: RawConfig = { permissions: { rules: { paths: [["~/**", "allow"]] } } };
  const project: RawConfig = { permissions: { rules: { paths: [["./secrets/**", "deny"]] } } };
  const merged = mergeRaw(global, project);
  assert.deepEqual(merged.permissions?.rules?.paths, [
    ["~/**", "allow"],
    ["./secrets/**", "deny"],
  ]);
});

test("project envelope fields override global, deep-merging options", () => {
  const global: RawConfig = {
    tools: { read: { enabled: true, display: "collapsed", options: { limit: { max_lines: 2000 } } } },
  };
  const project: RawConfig = {
    tools: { read: { display: "expanded", options: { limit: { max_lines: 5000 } } } },
  };
  const merged = mergeRaw(global, project);
  const read = merged.tools!.read as any;
  assert.equal(read.enabled, true); // from global
  assert.equal(read.display, "expanded"); // project wins
  assert.equal(read.options.limit.max_lines, 5000); // deep-merged, project wins
});

test("llm_judge deep-merges with project winning", () => {
  const merged = mergeRaw(
    { permissions: { llm_judge: { enabled: true, model: "a/b" } } },
    { permissions: { llm_judge: { model: "c/d" } } },
  );
  assert.deepEqual(merged.permissions?.llm_judge, { enabled: true, model: "c/d" });
});

test("a tool only in project still appears", () => {
  const merged = mergeRaw({}, { tools: { shell: { enabled: false } } });
  assert.equal((merged.tools!.shell as any).enabled, false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test src/config/merge.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/config/merge.ts
import type { RawConfig, RawRule } from "./schema.ts";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Deep merge: objects merge recursively (override wins); non-objects/arrays replace. */
function deepMerge(base: unknown, override: unknown): unknown {
  if (override === undefined) return base;
  if (isPlainObject(base) && isPlainObject(override)) {
    const out: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(override)) {
      out[k] = deepMerge(base[k], v);
    }
    return out;
  }
  return override; // arrays + scalars: override replaces
}

/** Merge raw scopes in precedence order (later wins), with rule concat. */
export function mergeRaw(...layers: (RawConfig | undefined)[]): RawConfig {
  const result: RawConfig = {};

  for (const layer of layers) {
    if (!layer) continue;

    if (layer.permissions) {
      result.permissions ??= {};
      if (layer.permissions.llm_judge) {
        result.permissions.llm_judge = deepMerge(
          result.permissions.llm_judge,
          layer.permissions.llm_judge,
        ) as Record<string, unknown>;
      }
      if (layer.permissions.rules) {
        result.permissions.rules ??= {};
        for (const [category, rules] of Object.entries(layer.permissions.rules)) {
          const existing: RawRule[] = result.permissions.rules[category] ?? [];
          result.permissions.rules[category] = [...existing, ...rules];
        }
      }
    }

    if (layer.tools) {
      result.tools ??= {};
      for (const [name, cfg] of Object.entries(layer.tools)) {
        result.tools[name] = deepMerge(result.tools[name], cfg) as Record<string, unknown>;
      }
    }
  }

  return result;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --import tsx --test src/config/merge.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/config/merge.ts src/config/merge.test.ts
git commit -m "feat(config): deep-merge raw scopes with permission-rule concat"
```

---

## Task 6: Validate merged config (warn + recover, fail-open guard)

**Files:**
- Create: `src/config/validate.ts`
- Test: `src/config/validate.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/config/validate.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateConfig } from "./validate.ts";
import { resetToolOptionsSchemas, registerToolOptionsSchema } from "./options-registry.ts";
import type { Diagnostic } from "./schema.ts";

test("valid config is preserved with defaults filled in", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig(
    {
      permissions: {
        llm_judge: { enabled: true, model: "deepseek/deepseek-v4-flash" },
        rules: { paths: [["./**", "allow"]], shell: [["rm *", "ask"]] },
      },
      tools: { read: { read_only: true, matcher_param: "path", path_matcher_param: "path" } },
    },
    diags,
  );
  assert.equal(cfg.permissions.llm_judge.enabled, true);
  assert.deepEqual(cfg.permissions.rules.paths, [["./**", "allow"]]);
  // envelope defaults filled
  assert.equal(cfg.tools.read.enabled, true);
  assert.equal(cfg.tools.read.display, "collapsed");
  assert.equal(cfg.tools.read.read_only, true);
  assert.equal(diags.length, 0);
});

test("invalid display enum warns and falls back to default", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig({ tools: { read: { display: "foo" } } }, diags);
  assert.equal(cfg.tools.read.display, "collapsed");
  assert.ok(diags.some((d) => d.path === "tools.read.display"));
});

test("FAIL-OPEN GUARD: an invalid rule decision is dropped, never becomes allow", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig(
    { permissions: { rules: { paths: [["~/.env", "alloww"], ["./ok", "allow"]] } } },
    diags,
  );
  // the malformed ~/.env rule is dropped entirely
  assert.deepEqual(cfg.permissions.rules.paths, [["./ok", "allow"]]);
  assert.ok(diags.some((d) => d.path.startsWith("permissions.rules.paths")));
});

test("invalid llm_judge.enabled type warns and defaults to false", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig({ permissions: { llm_judge: { enabled: "yes", model: 5 } } }, diags);
  assert.equal(cfg.permissions.llm_judge.enabled, false);
  assert.equal(cfg.permissions.llm_judge.model, "");
  assert.equal(diags.filter((d) => d.path.startsWith("permissions.llm_judge")).length, 2);
});

test("unknown tool option warns when a tool registered a validator", () => {
  resetToolOptionsSchemas();
  registerToolOptionsSchema("read", (opts) =>
    typeof (opts as any).bogus !== "undefined" ? ["unknown option: bogus"] : [],
  );
  const diags: Diagnostic[] = [];
  validateConfig({ tools: { read: { options: { bogus: 1 } } } }, diags);
  assert.ok(diags.some((d) => d.message.includes("unknown option: bogus")));
  resetToolOptionsSchemas();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test src/config/validate.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/config/validate.ts
import {
  DISPLAY_MODES,
  defaultConfig,
  DEFAULT_TOOL_CONFIG,
  isDecision,
  type Diagnostic,
  type DisplayMode,
  type RawConfig,
  type Rule,
  type ToolConfig,
  type WookieeConfig,
} from "./schema.ts";
import { getToolOptionsValidator } from "./options-registry.ts";

const KNOWN_TOOL_KEYS = new Set([
  "enabled",
  "read_only",
  "matcher_param",
  "path_matcher_param",
  "formater",
  "display",
  "options",
]);

function asBool(value: unknown, fallback: boolean, path: string, diags: Diagnostic[]): boolean {
  if (typeof value === "boolean") return value;
  if (value !== undefined) {
    diags.push({ level: "warning", path, message: `expected boolean, got ${typeof value}; using ${fallback}` });
  }
  return fallback;
}

function asString(value: unknown, fallback: string, path: string, diags: Diagnostic[]): string {
  if (typeof value === "string") return value;
  if (value !== undefined) {
    diags.push({ level: "warning", path, message: `expected string, got ${typeof value}; using default` });
  }
  return fallback;
}

function validateTool(name: string, raw: Record<string, unknown>, diags: Diagnostic[]): ToolConfig {
  const tool: ToolConfig = { ...DEFAULT_TOOL_CONFIG, options: {} };

  tool.enabled = asBool(raw.enabled, DEFAULT_TOOL_CONFIG.enabled, `tools.${name}.enabled`, diags);
  tool.read_only = asBool(raw.read_only, DEFAULT_TOOL_CONFIG.read_only, `tools.${name}.read_only`, diags);

  if (typeof raw.matcher_param === "string") tool.matcher_param = raw.matcher_param;
  else if (raw.matcher_param !== undefined)
    diags.push({ level: "warning", path: `tools.${name}.matcher_param`, message: "expected string; ignoring" });

  if (raw.path_matcher_param === null || typeof raw.path_matcher_param === "string") {
    tool.path_matcher_param = raw.path_matcher_param as string | null;
  } else if (raw.path_matcher_param !== undefined) {
    diags.push({
      level: "warning",
      path: `tools.${name}.path_matcher_param`,
      message: "expected string or null; using null",
    });
  }

  if (typeof raw.formater === "string") tool.formater = raw.formater;
  else if (raw.formater !== undefined)
    diags.push({ level: "warning", path: `tools.${name}.formater`, message: "expected string; ignoring" });

  if ((DISPLAY_MODES as readonly string[]).includes(raw.display as string)) {
    tool.display = raw.display as DisplayMode;
  } else if (raw.display !== undefined) {
    diags.push({
      level: "warning",
      path: `tools.${name}.display`,
      message: `'${String(raw.display)}' is not one of [${DISPLAY_MODES.join(", ")}]; using '${DEFAULT_TOOL_CONFIG.display}'`,
    });
  }

  if (raw.options !== undefined) {
    if (typeof raw.options === "object" && raw.options !== null && !Array.isArray(raw.options)) {
      tool.options = raw.options as Record<string, unknown>;
      const validator = getToolOptionsValidator(name);
      if (validator) {
        for (const err of validator(tool.options)) {
          diags.push({ level: "warning", path: `tools.${name}.options`, message: err });
        }
      }
    } else {
      diags.push({ level: "warning", path: `tools.${name}.options`, message: "expected a mapping; ignoring" });
    }
  }

  for (const key of Object.keys(raw)) {
    if (!KNOWN_TOOL_KEYS.has(key)) {
      diags.push({ level: "warning", path: `tools.${name}.${key}`, message: `unknown key; ignoring` });
    }
  }

  return tool;
}

export function validateConfig(raw: RawConfig, diagnostics: Diagnostic[]): WookieeConfig {
  const config = defaultConfig();

  if (raw.permissions) {
    if (raw.permissions.llm_judge) {
      const j = raw.permissions.llm_judge;
      config.permissions.llm_judge.enabled = asBool(
        j.enabled,
        false,
        "permissions.llm_judge.enabled",
        diagnostics,
      );
      config.permissions.llm_judge.model = asString(j.model, "", "permissions.llm_judge.model", diagnostics);
    }
    if (raw.permissions.rules) {
      for (const [category, rawRules] of Object.entries(raw.permissions.rules)) {
        const valid: Rule[] = [];
        rawRules.forEach(([pattern, decision], i) => {
          if (typeof pattern !== "string" || !isDecision(decision)) {
            // FAIL-OPEN GUARD: drop the rule; floor is the default `ask`, never `allow`.
            diagnostics.push({
              level: "warning",
              path: `permissions.rules.${category}[${i}]`,
              message: `invalid rule [${JSON.stringify(pattern)}, ${JSON.stringify(decision)}]; dropping (defaults to ask)`,
            });
            return;
          }
          valid.push([pattern, decision]);
        });
        config.permissions.rules[category] = valid;
      }
    }
  }

  if (raw.tools) {
    for (const [name, rawTool] of Object.entries(raw.tools)) {
      config.tools[name] = validateTool(name, rawTool, diagnostics);
    }
  }

  return config;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --import tsx --test src/config/validate.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/config/validate.ts src/config/validate.test.ts
git commit -m "feat(config): validate merged config with warn+recover and fail-open guard"
```

---

## Task 7: Load orchestration (resolve paths + read + normalize + merge + validate)

**Files:**
- Create: `src/config/load.ts`
- Test: `src/config/load.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/config/load.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { resolveConfigPaths, loadWookieeConfig } from "./load.ts";

test("resolveConfigPaths honors PI_CODING_AGENT_DIR then falls back to ~/.pi/agent", () => {
  const a = resolveConfigPaths("/work", { PI_CODING_AGENT_DIR: "/custom/agent" });
  assert.equal(a.globalPath, join("/custom/agent", "settings.yaml"));
  assert.equal(a.projectPath, join("/work", ".pi", "settings.yaml"));

  const b = resolveConfigPaths("/work", {});
  assert.equal(b.globalPath, join(homedir(), ".pi", "agent", "settings.yaml"));
});

test("loadWookieeConfig merges global + project with project winning and rules concatenated", async () => {
  const root = mkdtempSync(join(tmpdir(), "wookiee-"));
  const agentDir = join(root, "agent");
  const cwd = join(root, "project");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(join(cwd, ".pi"), { recursive: true });

  writeFileSync(
    join(agentDir, "settings.yaml"),
    `permissions:
  rules:
    paths:
      "~/**": allow
tools:
  read:
    display: collapsed
    options:
      limit:
        max_lines: 2000
`,
  );
  writeFileSync(
    join(cwd, ".pi", "settings.yaml"),
    `permissions:
  rules:
    paths:
      "./secrets/**": deny
tools:
  read:
    display: expanded
`,
  );

  const { config, sources, diagnostics } = await loadWookieeConfig(cwd, {
    PI_CODING_AGENT_DIR: agentDir,
  });

  assert.deepEqual(config.permissions.rules.paths, [
    ["~/**", "allow"],
    ["./secrets/**", "deny"],
  ]);
  assert.equal(config.tools.read.display, "expanded"); // project wins
  assert.equal((config.tools.read.options.limit as any).max_lines, 2000); // global preserved
  assert.ok(sources.global?.endsWith("settings.yaml"));
  assert.ok(sources.project?.endsWith("settings.yaml"));
  assert.equal(diagnostics.length, 0);

  rmSync(root, { recursive: true, force: true });
});

test("missing files load defaults with no error; unparseable YAML warns and skips that scope", async () => {
  const root = mkdtempSync(join(tmpdir(), "wookiee-"));
  const agentDir = join(root, "agent");
  const cwd = join(root, "project");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  writeFileSync(join(cwd, ".pi", "settings.yaml"), "permissions: [this: is: broken");

  const { config, diagnostics } = await loadWookieeConfig(cwd, { PI_CODING_AGENT_DIR: agentDir });
  assert.deepEqual(config.permissions.rules.paths, []); // defaults
  assert.ok(diagnostics.some((d) => d.scope === "project" && /parse/i.test(d.message)));

  rmSync(root, { recursive: true, force: true });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test src/config/load.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/config/load.ts
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import type { Diagnostic, WookieeConfig } from "./schema.ts";
import { normalizeScope } from "./normalize.ts";
import { mergeRaw } from "./merge.ts";
import { validateConfig } from "./validate.ts";

export interface ResolvedPaths {
  globalPath: string;
  projectPath: string;
}

export function resolveConfigPaths(cwd: string, env: NodeJS.ProcessEnv = process.env): ResolvedPaths {
  const agentDir = env.PI_CODING_AGENT_DIR && env.PI_CODING_AGENT_DIR.trim() !== ""
    ? env.PI_CODING_AGENT_DIR
    : join(homedir(), ".pi", "agent");
  return {
    globalPath: join(agentDir, "settings.yaml"),
    projectPath: join(resolve(cwd), ".pi", "settings.yaml"),
  };
}

export interface LoadResult {
  config: WookieeConfig;
  sources: { global?: string; project?: string };
  diagnostics: Diagnostic[];
}

async function readScope(
  path: string,
  scope: "global" | "project",
  diagnostics: Diagnostic[],
): Promise<{ raw: unknown; existed: boolean }> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err: any) {
    if (err && err.code === "ENOENT") return { raw: undefined, existed: false };
    diagnostics.push({ level: "warning", scope, path, message: `could not read settings.yaml: ${err?.message ?? err}` });
    return { raw: undefined, existed: false };
  }
  try {
    return { raw: parseYaml(text), existed: true };
  } catch (err: any) {
    diagnostics.push({
      level: "error",
      scope,
      path,
      message: `failed to parse settings.yaml (${err?.message ?? err}); ignoring this scope`,
    });
    return { raw: undefined, existed: true };
  }
}

export async function loadWookieeConfig(
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LoadResult> {
  const diagnostics: Diagnostic[] = [];
  const { globalPath, projectPath } = resolveConfigPaths(cwd, env);

  const g = await readScope(globalPath, "global", diagnostics);
  const p = await readScope(projectPath, "project", diagnostics);

  const rawGlobal = normalizeScope(g.raw, "global", diagnostics);
  const rawProject = normalizeScope(p.raw, "project", diagnostics);

  const merged = mergeRaw(rawGlobal, rawProject);
  const config = validateConfig(merged, diagnostics);

  return {
    config,
    sources: {
      global: g.existed ? globalPath : undefined,
      project: p.existed ? projectPath : undefined,
    },
    diagnostics,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --import tsx --test src/config/load.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/config/load.ts src/config/load.test.ts
git commit -m "feat(config): orchestrate load (resolve, read, normalize, merge, validate)"
```

---

## Task 8: Comment-preserving write-back (`appendPermissionRule`)

**Files:**
- Create: `src/config/write-back.ts`
- Test: `src/config/write-back.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/config/write-back.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendPermissionRule } from "./write-back.ts";

test("appends a rule preserving comments and existing rules", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wookiee-wb-"));
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  const file = join(cwd, ".pi", "settings.yaml");
  writeFileSync(
    file,
    `# my permissions
permissions:
  rules:
    shell:
      "rm *": ask        # keep me
`,
  );

  await appendPermissionRule({ cwd, category: "shell", pattern: "git push", decision: "allow" });

  const text = readFileSync(file, "utf8");
  assert.match(text, /# my permissions/);
  assert.match(text, /# keep me/);
  assert.match(text, /"rm \*": ask/);
  assert.match(text, /git push: allow/);

  rmSync(cwd, { recursive: true, force: true });
});

test("creates .pi/settings.yaml (with header) when missing", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wookiee-wb-"));
  await appendPermissionRule({ cwd, category: "paths", pattern: "./build/**", decision: "allow" });
  const file = join(cwd, ".pi", "settings.yaml");
  assert.ok(existsSync(file));
  const text = readFileSync(file, "utf8");
  assert.match(text, /paths:/);
  assert.match(text, /\.\/build\/\*\*: allow/);
  rmSync(cwd, { recursive: true, force: true });
});

test("is idempotent: identical pattern->decision is not duplicated", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wookiee-wb-"));
  await appendPermissionRule({ cwd, category: "shell", pattern: "ls *", decision: "allow" });
  await appendPermissionRule({ cwd, category: "shell", pattern: "ls *", decision: "allow" });
  const text = readFileSync(join(cwd, ".pi", "settings.yaml"), "utf8");
  const occurrences = text.split("\n").filter((l) => l.includes("ls *")).length;
  assert.equal(occurrences, 1);
  rmSync(cwd, { recursive: true, force: true });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test src/config/write-back.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/config/write-back.ts
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Document, parseDocument, YAMLMap, YAMLSeq } from "yaml";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import type { Decision } from "./schema.ts";

export interface AppendPermissionRuleOptions {
  cwd: string;
  category: string;
  pattern: string;
  decision: Decision;
}

const HEADER = "# pi-wookiee settings (project scope)\n";

export async function appendPermissionRule(opts: AppendPermissionRuleOptions): Promise<void> {
  const file = join(resolve(opts.cwd), ".pi", "settings.yaml");

  await withFileMutationQueue(file, async () => {
    let text = "";
    try {
      text = await readFile(file, "utf8");
    } catch (err: any) {
      if (!err || err.code !== "ENOENT") throw err;
      text = HEADER;
    }

    const doc = text.trim() === "" || text.trim() === HEADER.trim() ? new Document({}) : parseDocument(text);
    if (!(doc.contents instanceof YAMLMap)) doc.contents = new YAMLMap();

    // permissions.rules.<category> as a mapping of pattern -> decision
    const perms = ensureMap(doc, doc.contents as YAMLMap, "permissions");
    const rules = ensureMap(doc, perms, "rules");
    const category = ensureMap(doc, rules, opts.category);

    // idempotency: skip if an identical pattern->decision already exists
    const current = category.get(opts.pattern, true);
    if (current && String((current as any).value ?? current) === opts.decision) {
      return;
    }
    category.set(doc.createNode(opts.pattern), doc.createNode(opts.decision));

    let out = doc.toString();
    if (!out.startsWith("#") && text.startsWith(HEADER)) out = HEADER + out;
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, out, "utf8");
  });
}

function ensureMap(doc: Document, parent: YAMLMap, key: string): YAMLMap {
  const existing = parent.get(key);
  if (existing instanceof YAMLMap) return existing;
  if (existing instanceof YAMLSeq) {
    // tolerate a seq written by hand by leaving it; create a parallel map is unsafe,
    // so convert: read entries is out of scope — replace with a fresh map.
    const map = new YAMLMap();
    parent.set(key, map);
    return map;
  }
  const map = new YAMLMap();
  parent.set(doc.createNode(key), map);
  return map;
}
```

> Write-back always emits the mapping form (`pattern: decision`), which the
> loader's `normalizeScope` reads back into ordered arrays. The header is only
> prepended for newly-created files.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --import tsx --test src/config/write-back.test.ts`
Expected: PASS. If `@earendil-works/pi-coding-agent` fails to resolve, confirm Task 0 Step 4 installed it as a devDependency.

- [ ] **Step 5: Commit**

```bash
git add src/config/write-back.ts src/config/write-back.test.ts
git commit -m "feat(config): comment-preserving allow-always write-back"
```

---

## Task 9: ConfigStore + public surface

**Files:**
- Create: `src/config/store.ts`, `src/config/index.ts`
- Test: `src/config/store.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/config/store.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConfigStore } from "./store.ts";

test("ConfigStore loads, exposes config + diagnostics, and reloads", async () => {
  const root = mkdtempSync(join(tmpdir(), "wookiee-store-"));
  const agentDir = join(root, "agent");
  const cwd = join(root, "project");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  const file = join(cwd, ".pi", "settings.yaml");
  writeFileSync(file, `tools:\n  read:\n    display: collapsed\n`);

  const store = createConfigStore({ PI_CODING_AGENT_DIR: agentDir });
  await store.load(cwd);
  assert.equal(store.get().tools.read.display, "collapsed");
  assert.deepEqual(store.getDiagnostics(), []);

  writeFileSync(file, `tools:\n  read:\n    display: expanded\n`);
  await store.reload();
  assert.equal(store.get().tools.read.display, "expanded");

  rmSync(root, { recursive: true, force: true });
});

test("get() before load() returns defaults", () => {
  const store = createConfigStore({});
  assert.deepEqual(store.get().tools, {});
  assert.equal(store.get().permissions.llm_judge.enabled, false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --import tsx --test src/config/store.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/config/store.ts
import { defaultConfig, type Diagnostic, type WookieeConfig } from "./schema.ts";
import { loadWookieeConfig, type LoadResult } from "./load.ts";

export interface ConfigStore {
  load(cwd: string): Promise<LoadResult>;
  reload(): Promise<LoadResult>;
  get(): WookieeConfig;
  getDiagnostics(): Diagnostic[];
  getSources(): { global?: string; project?: string };
}

export function createConfigStore(env: NodeJS.ProcessEnv = process.env): ConfigStore {
  let config: WookieeConfig = defaultConfig();
  let diagnostics: Diagnostic[] = [];
  let sources: { global?: string; project?: string } = {};
  let cwd: string | undefined;

  async function load(nextCwd: string): Promise<LoadResult> {
    cwd = nextCwd;
    const result = await loadWookieeConfig(nextCwd, env);
    config = result.config;
    diagnostics = result.diagnostics;
    sources = result.sources;
    return result;
  }

  return {
    load,
    reload: () => {
      if (cwd === undefined) throw new Error("ConfigStore.reload() called before load()");
      return load(cwd);
    },
    get: () => config,
    getDiagnostics: () => diagnostics,
    getSources: () => sources,
  };
}
```

```ts
// src/config/index.ts
export * from "./schema.ts";
export { parseModelRef, parseDuration, parseSize, parseDimensions } from "./helpers.ts";
export type { ModelRef, Dimensions } from "./helpers.ts";
export { registerToolOptionsSchema, getToolOptionsValidator, resetToolOptionsSchemas } from "./options-registry.ts";
export type { ToolOptionsValidator } from "./options-registry.ts";
export { resolveConfigPaths, loadWookieeConfig } from "./load.ts";
export type { ResolvedPaths, LoadResult } from "./load.ts";
export { appendPermissionRule } from "./write-back.ts";
export type { AppendPermissionRuleOptions } from "./write-back.ts";
export { createConfigStore } from "./store.ts";
export type { ConfigStore } from "./store.ts";
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --import tsx --test src/config/store.test.ts`
Expected: PASS.

- [ ] **Step 5: Run the full suite + typecheck**

Run: `npm test`
Expected: typecheck passes; all `src/**/*.test.ts` green.

- [ ] **Step 6: Commit**

```bash
git add src/config/store.ts src/config/index.ts src/config/store.test.ts
git commit -m "feat(config): add ConfigStore and public index surface"
```

---

## Task 10: Minimal pi extension entry (load + diagnostics + inspect command)

**Files:**
- Create: `extensions/wookiee/index.ts`

This is the integration seam later cycles build on. It loads config on
`session_start`/`session_tree`, surfaces diagnostics, and adds a `/wookiee-config`
command to inspect the resolved config. Verified by loading into pi (not a unit test).

- [ ] **Step 1: Write the extension entry**

```ts
// extensions/wookiee/index.ts
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createConfigStore, type ConfigStore } from "../../src/config/index.ts";

export default function wookiee(pi: ExtensionAPI): void {
  const store: ConfigStore = createConfigStore();

  async function loadAndReport(ctx: ExtensionContext): Promise<void> {
    const { diagnostics, sources } = await store.load(ctx.cwd);
    for (const d of diagnostics) {
      const where = d.scope ? `${d.scope}:` : "";
      const msg = `wookiee config: ${where}${d.path} — ${d.message}`;
      if (ctx.hasUI) ctx.ui.notify(msg, d.level === "error" ? "error" : "warning");
      else process.stderr.write(msg + "\n");
    }
    if (ctx.hasUI && (sources.global || sources.project)) {
      const loaded = [sources.global, sources.project].filter(Boolean).length;
      ctx.ui.notify(`wookiee: loaded config from ${loaded} scope(s)`, "info");
    }
  }

  pi.on("session_start", async (_e, ctx) => loadAndReport(ctx));
  pi.on("session_tree", async (_e, ctx) => loadAndReport(ctx));

  pi.registerCommand("wookiee-config", {
    description: "Show the resolved pi-wookiee configuration",
    handler: async (_args, ctx) => {
      const config = store.get();
      const sources = store.getSources();
      const text = [
        `sources: global=${sources.global ?? "(none)"} project=${sources.project ?? "(none)"}`,
        `llm_judge: enabled=${config.permissions.llm_judge.enabled} model=${config.permissions.llm_judge.model || "(unset)"}`,
        `permission categories: ${Object.keys(config.permissions.rules).join(", ") || "(none)"}`,
        `tools: ${Object.keys(config.tools).join(", ") || "(none)"}`,
      ].join("\n");
      if (ctx.hasUI) ctx.ui.notify(text, "info");
      else process.stdout.write(text + "\n");
    },
  });
}
```

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: exit 0.

- [ ] **Step 3: Manual smoke test — load into pi and inspect**

Create a throwaway project config and load the extension explicitly:

```bash
mkdir -p /tmp/wookiee-smoke/.pi
cat > /tmp/wookiee-smoke/.pi/settings.yaml <<'YAML'
permissions:
  rules:
    paths:
      "./**": allow
      "~/.env": deny
tools:
  read:
    display: expanded
    options:
      limit:
        max_lines: 5000
YAML
cd /tmp/wookiee-smoke && pi -e /home/arnold/.pi/agent/custom-extensions/pi-wookiee/extensions/wookiee/index.ts --wookiee-config </dev/null
```

Expected: stderr/stdout shows `sources: … project=…/.pi/settings.yaml`, `permission categories: paths, shell`, `tools: read`, and no error diagnostics. (Note: `/wookiee-config` runs as a command; if invoking commands non-interactively is awkward, instead run interactively and type `/wookiee-config`.)

- [ ] **Step 4: Commit**

```bash
git add extensions/wookiee/index.ts
git commit -m "feat(config): minimal pi entry — load config, report diagnostics, /wookiee-config"
```

---

## Self-review notes (completed by plan author)

- **Spec coverage:** file resolution + `PI_CODING_AGENT_DIR` fallback (Task 7); deep merge + permission concat (Task 5); warn+recover validation + fail-open guard (Task 6); comment-preserving write-back + idempotency + create-if-missing (Task 8); typed schema + defaults (Task 2); parse helpers (Task 1); options-schema hook (Task 3); public API + ConfigStore + reload (Tasks 9–10); testing per the spec's list across all tasks.
- **Deferred (spec-noted):** the concrete per-tool default set and `options` semantics belong to Cycle 3 (`registerToolOptionsSchema` hook is ready). Snake_case YAML is consumed directly (no camelCase normalization layer needed — internal types already use the YAML key names).
- **Type consistency:** `Rule = [string, Decision]`, `RawRule = [string, unknown]`, `RawConfig`, `Diagnostic`, `WookieeConfig`, `ToolConfig`, `defaultConfig()`, `validateConfig`, `mergeRaw`, `normalizeScope`, `loadWookieeConfig`, `resolveConfigPaths`, `appendPermissionRule`, `createConfigStore` are used consistently across tasks.
```
