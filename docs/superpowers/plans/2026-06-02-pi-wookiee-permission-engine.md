# pi-wookiee Permission Engine (Cycle 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gate tool execution for pi-wookiee via a deterministic pipeline — config rules → LLM judge (only on `ask`) → interactive prompt — with Claude-Code-style command splitting, an inter-extension event-bus protocol, allow-once (session) / allow-always (write-back) persistence, and safe headless behavior.

**Architecture:** A `src/permissions/` module. Pure, dependency-injected core (`engine.decide`) so the whole pipeline is unit-testable without a real LLM or UI: matchers + formatter + grants + judge + bus are small focused modules; `engine.ts` composes them; `index.ts` wires the real `tool_call` handler, the Cycle-1 config store, the LLM judge (via `@earendil-works/pi-ai`), the interactive prompt (`ctx.ui`), and allow-always write-back (Cycle-1 `appendPermissionRule`).

**Tech Stack:** TypeScript (NodeNext, `.ts` imports), `minimatch` (path globs), `@earendil-works/pi-ai` `complete()` (judge), `node --import tsx --test`. Consumes Cycle-1 exports from `../config/index.ts`.

**Spec:** `docs/superpowers/specs/2026-06-02-pi-wookiee-permission-engine-design.md`
**Depends on:** Cycle 1 (built): `WookieeConfig`, `ToolConfig`, `Decision`, `appendPermissionRule`, `parseModelRef`, `createConfigStore`.

---

## Shared contracts (used across tasks — names are fixed)

```ts
// in src/permissions/types.ts (Task 1)
import type { Decision } from "../config/index.ts";

export interface PermissionRequest {
  tool: string;                        // e.g. "file_read", "shell"
  params: Record<string, unknown>;     // raw tool-call arguments
  cwd: string;
  reason?: string;                     // the tool's `reason` arg, if present
}

export interface MatchTrace {
  category: string;                    // "paths" | "<tool category>" | "danger"
  pattern: string;
  decision: Decision;
  value: string;                       // the value that matched
}

export interface Evaluation {
  decision: Decision;                  // combined (most-restrictive); default "ask"
  traces: MatchTrace[];                // every rule that matched (for display/judge)
}

export interface Outcome {
  decision: "allow" | "deny";
  reason?: string;                     // shown to the model on deny
  source: "rule" | "grant" | "judge" | "user" | "no-ui" | "claimed" | "disabled";
}
```

## File structure

```
src/permissions/
  types.ts        # PermissionRequest, MatchTrace, Evaluation, Outcome
  params.ts       # resolveParamValues (handles "edits[].path" array syntax)
  matchers.ts     # matchGlob, matchCommandPrefix, splitCommand, DANGER_RULES, mostRestrictive
  formatter.ts    # renderTemplate, buildFormatterContext
  grants.ts       # GRANT_CUSTOM_TYPE, grantKey, reconstructGrants
  bus.ts          # createPermissionBus (claims + request/response + requestPermission)
  judge.ts        # buildJudgeMessages, parseJudgeResponse, runJudge
  engine.ts       # evaluateRules, decide  (dependency-injected pipeline)
  prompt.ts       # derivePattern, runInteractivePrompt
  index.ts        # extension wiring (tool_call handler, bus, grants, judge, prompt, write-back)
  *.test.ts
```

---

## Task 0: Add the minimatch dependency

**Files:** Modify `package.json`.

- [ ] **Step 1:** Run `cd /home/arnold/.pi/agent/custom-extensions/pi-wookiee && npm install minimatch@^10`
Expected: `minimatch` added to `dependencies`, exit 0.

- [ ] **Step 2:** Verify it resolves: `node -e "console.log(require('minimatch/package.json').version)"` → prints a 10.x version.

- [ ] **Step 3: Commit**
```bash
git add package.json package-lock.json
git commit -m "chore(deps): add minimatch for permission path globbing"
```

---

## Task 1: Request types + param resolution

**Files:** Create `src/permissions/types.ts`, `src/permissions/params.ts`; Test: `src/permissions/params.test.ts`.

`resolveParamValues(params, spec)` resolves a matcher spec (`"path"`, `"command"`, or array form `"edits[].path"`) to the list of string values to match against. Missing/non-string values are skipped.

- [ ] **Step 1: Write `src/permissions/types.ts`** — exactly the "Shared contracts" block above (the `import type { Decision }` line plus the four interfaces).

- [ ] **Step 2: Write the failing test `src/permissions/params.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveParamValues } from "./params.ts";

test("plain key resolves a single string value", () => {
  assert.deepEqual(resolveParamValues({ path: "/a/b" }, "path"), ["/a/b"]);
  assert.deepEqual(resolveParamValues({ command: "ls" }, "command"), ["ls"]);
});

test("missing or non-string values yield empty", () => {
  assert.deepEqual(resolveParamValues({}, "path"), []);
  assert.deepEqual(resolveParamValues({ path: 5 }, "path"), []);
});

test("array form edits[].path collects each element's field", () => {
  const params = { edits: [{ path: "a.ts", oldText: "x" }, { path: "b.ts" }, { oldText: "y" }] };
  assert.deepEqual(resolveParamValues(params, "edits[].path"), ["a.ts", "b.ts"]);
});

test("array form with non-array or empty yields empty", () => {
  assert.deepEqual(resolveParamValues({ edits: "no" }, "edits[].path"), []);
  assert.deepEqual(resolveParamValues({}, "edits[].path"), []);
});
```

- [ ] **Step 3: Run** `node --import tsx --test src/permissions/params.test.ts` → FAIL.

- [ ] **Step 4: Implement `src/permissions/params.ts`**
```ts
/**
 * Resolve a matcher spec to the string values it selects from tool params.
 * Supports plain keys ("path") and a single array-projection ("edits[].path").
 */
export function resolveParamValues(params: Record<string, unknown>, spec: string): string[] {
  const arrayMatch = /^([^[]+)\[\]\.(.+)$/.exec(spec);
  if (arrayMatch) {
    const [, arrayKey, field] = arrayMatch;
    const arr = params[arrayKey];
    if (!Array.isArray(arr)) return [];
    const out: string[] = [];
    for (const item of arr) {
      if (item && typeof item === "object") {
        const v = (item as Record<string, unknown>)[field];
        if (typeof v === "string") out.push(v);
      }
    }
    return out;
  }
  const v = params[spec];
  return typeof v === "string" ? [v] : [];
}
```

- [ ] **Step 5: Run** the test → PASS. Run `npm run typecheck` → exit 0.

- [ ] **Step 6: Commit**
```bash
git add src/permissions/types.ts src/permissions/params.ts src/permissions/params.test.ts
git commit -m "feat(perm): request types + matcher param resolution"
```

---

## Task 2: Matchers (glob, command prefix, split, danger set, combine)

**Files:** Create `src/permissions/matchers.ts`; Test: `src/permissions/matchers.test.ts`.

- [ ] **Step 1: Write the failing test `src/permissions/matchers.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  matchGlob,
  matchCommandPrefix,
  splitCommand,
  DANGER_RULES,
  mostRestrictive,
} from "./matchers.ts";

test("matchGlob matches gitignore-style path globs", () => {
  assert.ok(matchGlob("/proj/src/a.ts", "/proj/**"));
  assert.ok(matchGlob("/tmp/x", "/tmp/**"));
  assert.ok(!matchGlob("/etc/passwd", "/tmp/**"));
  assert.ok(matchGlob("/home/u/.env", "**/.env"));
});

test("matchCommandPrefix matches token-prefix with * wildcard", () => {
  assert.ok(matchCommandPrefix("git push origin main", "git push"));
  assert.ok(matchCommandPrefix("git push", "git push"));
  assert.ok(!matchCommandPrefix("git pushy", "git push")); // token boundary
  assert.ok(matchCommandPrefix("rm -rf x", "rm *"));
  assert.ok(matchCommandPrefix("npm run test:unit", "npm run test*"));
  assert.ok(!matchCommandPrefix("git status", "git push"));
});

test("splitCommand splits on shell operators", () => {
  assert.deepEqual(splitCommand("a && b || c | d ; e"), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(splitCommand("rm -rf / && echo hi"), ["rm -rf /", "echo hi"]);
  assert.deepEqual(splitCommand("only"), ["only"]);
});

test("DANGER_RULES flag rm -rf / and fork bombs as deny", () => {
  // each danger rule is [pattern, "deny"]; at least one matches "rm -rf /"
  const hit = DANGER_RULES.some(([p]) => matchCommandPrefix("rm -rf /", p));
  assert.ok(hit);
  assert.ok(DANGER_RULES.every(([, d]) => d === "deny"));
});

test("mostRestrictive: deny > ask > allow; default ask on empty", () => {
  assert.equal(mostRestrictive(["allow", "ask"]), "ask");
  assert.equal(mostRestrictive(["allow", "deny", "ask"]), "deny");
  assert.equal(mostRestrictive(["allow", "allow"]), "allow");
  assert.equal(mostRestrictive([]), "ask");
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement `src/permissions/matchers.ts`**
```ts
import { minimatch } from "minimatch";
import type { Decision, Rule } from "../config/index.ts";

/** Match an absolute path against a gitignore-style glob. dot:true so dotfiles match. */
export function matchGlob(absPath: string, pattern: string): boolean {
  return minimatch(absPath, pattern, { dot: true });
}

/**
 * Claude-Code-style command prefix match. The pattern is matched against the
 * command token-by-token; a trailing `*` (or `*` as its own token) matches the
 * rest. Matching is anchored at the start and respects token boundaries.
 */
export function matchCommandPrefix(command: string, pattern: string): boolean {
  const cmdTokens = command.trim().split(/\s+/);
  const patTokens = pattern.trim().split(/\s+/);
  for (let i = 0; i < patTokens.length; i++) {
    const pat = patTokens[i];
    if (pat === "*") return true; // wildcard token → matches remainder
    const tok = cmdTokens[i];
    if (tok === undefined) return false;
    if (pat.endsWith("*")) {
      const prefix = pat.slice(0, -1);
      if (!tok.startsWith(prefix)) return false;
      // trailing-* on a token matches that token and everything after it
      if (i === patTokens.length - 1) return true;
    } else if (tok !== pat) {
      return false;
    }
  }
  // all pattern tokens matched exactly; match iff command has no extra tokens
  return cmdTokens.length === patTokens.length;
}

const SPLIT_RE = /\s*(?:&&|\|\||[|;\n])\s*/;

/** Split a compound command into segments on shell operators. */
export function splitCommand(command: string): string[] {
  return command
    .split(SPLIT_RE)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Built-in always-deny dangerous command patterns (config-overridable). */
export const DANGER_RULES: Rule[] = [
  ["rm -rf /", "deny"],
  ["rm -rf /*", "deny"],
  ["rm -fr /", "deny"],
  ["rm -rf ~", "deny"],
  ["rm -rf ~/*", "deny"],
  ["mkfs*", "deny"],
  ["dd *", "deny"],
  [":(){ :|:& };:", "deny"],
];

const RANK: Record<Decision, number> = { allow: 0, ask: 1, deny: 2 };

/** Combine decisions: deny > ask > allow. Empty input defaults to "ask". */
export function mostRestrictive(decisions: Decision[]): Decision {
  let worst: Decision = "ask";
  let worstRank = -1;
  let sawAny = false;
  for (const d of decisions) {
    sawAny = true;
    if (RANK[d] > worstRank) {
      worst = d;
      worstRank = RANK[d];
    }
  }
  return sawAny ? worst : "ask";
}
```

> Note: `mostRestrictive(["allow","allow"])` must return `"allow"`, but an EMPTY list must return `"ask"` (the safe default). The `sawAny` flag distinguishes them.

- [ ] **Step 4: Run** the test → PASS. `npm run typecheck` → 0.

- [ ] **Step 5: Commit**
```bash
git add src/permissions/matchers.ts src/permissions/matchers.test.ts
git commit -m "feat(perm): matchers — path glob, command prefix, split, danger set, combine"
```

---

## Task 3: Formatter (`{{…}}` template renderer)

**Files:** Create `src/permissions/formatter.ts`; Test: `src/permissions/formatter.test.ts`.

- [ ] **Step 1: Write the failing test `src/permissions/formatter.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFormatterContext, renderTemplate } from "./formatter.ts";

const DEFAULT = "{{tool.name}}({{match.param.name}}={{match.param.value}})\n ⎿ {{tool.param.reason.value}}";

test("renders the default template", () => {
  const ctx = buildFormatterContext({
    tool: "file_read",
    params: { path: "/tmp/x", reason: "checking" },
    matcherParam: "path",
  });
  assert.equal(renderTemplate(DEFAULT, ctx), "file_read(path=/tmp/x)\n ⎿ checking");
});

test("array matcher joins values with comma", () => {
  const ctx = buildFormatterContext({
    tool: "file_edit",
    params: { edits: [{ path: "a.ts" }, { path: "b.ts" }], reason: "rename" },
    matcherParam: "edits[].path",
  });
  assert.equal(renderTemplate("{{match.param.value}}", ctx), "a.ts, b.ts");
  assert.equal(renderTemplate("{{tool.param.edits[].path}}", ctx), "a.ts, b.ts");
});

test("missing key renders empty and records a miss", () => {
  const ctx = buildFormatterContext({ tool: "x", params: {}, matcherParam: "path" });
  const misses: string[] = [];
  assert.equal(renderTemplate("[{{tool.param.nope.value}}]", ctx, misses), "[]");
  assert.ok(misses.includes("tool.param.nope.value"));
});

test("tool.param.<name>.name renders the literal key", () => {
  const ctx = buildFormatterContext({ tool: "x", params: { path: "/a", reason: "r" }, matcherParam: "path" });
  assert.equal(renderTemplate("{{tool.param.path.name}}", ctx), "path");
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement `src/permissions/formatter.ts`**
```ts
import { resolveParamValues } from "./params.ts";

export interface FormatterInput {
  tool: string;
  params: Record<string, unknown>;
  matcherParam: string;
}

/** A flat lookup table of dotted template keys → string values. */
export type FormatterContext = Map<string, string>;

function stringifyValue(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.map(stringifyValue).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

export function buildFormatterContext(input: FormatterInput): FormatterContext {
  const ctx: FormatterContext = new Map();
  ctx.set("tool.name", input.tool);

  // tool.param.<name>.name / .value for each plain param
  for (const [name, value] of Object.entries(input.params)) {
    ctx.set(`tool.param.${name}.name`, name);
    ctx.set(`tool.param.${name}.value`, stringifyValue(value));
  }

  // array-projection forms: tool.param.edits[].path → joined element values
  // (only build the one the formatter is likely to use: the matcherParam form)
  if (input.matcherParam.includes("[]")) {
    ctx.set(`tool.param.${input.matcherParam}`, resolveParamValues(input.params, input.matcherParam).join(", "));
  }

  // match.param.{name,value} — the matcher_param and its resolved value(s)
  ctx.set("match.param.name", input.matcherParam);
  ctx.set("match.param.value", resolveParamValues(input.params, input.matcherParam).join(", "));

  return ctx;
}

/** Replace {{ key }} with ctx values. Unknown keys → "" and pushed to `misses`. */
export function renderTemplate(template: string, ctx: FormatterContext, misses: string[] = []): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, key: string) => {
    if (ctx.has(key)) return ctx.get(key)!;
    misses.push(key);
    return "";
  });
}
```

- [ ] **Step 4: Run** → PASS. `npm run typecheck` → 0.

- [ ] **Step 5: Commit**
```bash
git add src/permissions/formatter.ts src/permissions/formatter.test.ts
git commit -m "feat(perm): formatter template renderer (shared with tool suite)"
```

---

## Task 4: Allow-once grants (session persistence)

**Files:** Create `src/permissions/grants.ts`; Test: `src/permissions/grants.test.ts`.

- [ ] **Step 1: Write the failing test `src/permissions/grants.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { GRANT_CUSTOM_TYPE, grantKey, reconstructGrants } from "./grants.ts";

test("grantKey is stable for the same tool+value", () => {
  assert.equal(grantKey("shell", "git push"), grantKey("shell", "git push"));
  assert.notEqual(grantKey("shell", "git push"), grantKey("shell", "rm -rf"));
});

test("reconstructGrants collects keys from custom grant entries on the branch", () => {
  const branch = [
    { type: "message" },
    { type: "custom", customType: GRANT_CUSTOM_TYPE, data: { key: "k1" } },
    { type: "custom", customType: "other", data: { key: "ignore" } },
    { type: "custom", customType: GRANT_CUSTOM_TYPE, data: { key: "k2" } },
  ];
  const set = reconstructGrants(branch as any);
  assert.ok(set.has("k1"));
  assert.ok(set.has("k2"));
  assert.ok(!set.has("ignore"));
  assert.equal(set.size, 2);
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement `src/permissions/grants.ts`**
```ts
export const GRANT_CUSTOM_TYPE = "wookiee:grant";

export interface GrantData {
  key: string;
  tool: string;
  value: string;
  ts: number;
}

/** A stable identity for an allow-once grant. */
export function grantKey(tool: string, value: string): string {
  return `${tool} ${value}`;
}

interface BranchEntry {
  type: string;
  customType?: string;
  data?: unknown;
}

/** Rebuild the set of granted keys by walking a session branch. */
export function reconstructGrants(branch: BranchEntry[]): Set<string> {
  const set = new Set<string>();
  for (const entry of branch) {
    if (entry.type === "custom" && entry.customType === GRANT_CUSTOM_TYPE) {
      const data = entry.data as GrantData | undefined;
      if (data && typeof data.key === "string") set.add(data.key);
    }
  }
  return set;
}
```

- [ ] **Step 4: Run** → PASS. `npm run typecheck` → 0.

- [ ] **Step 5: Commit**
```bash
git add src/permissions/grants.ts src/permissions/grants.test.ts
git commit -m "feat(perm): allow-once session grants (key + reconstruct)"
```

---

## Task 5: Event-bus protocol

**Files:** Create `src/permissions/bus.ts`; Test: `src/permissions/bus.test.ts`.

`createPermissionBus(events)` wraps a minimal event bus (`{ emit, on }`, matching `pi.events`). It tracks tool claims (opt-out) and answers permission requests via an injected resolver.

- [ ] **Step 1: Write the failing test `src/permissions/bus.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPermissionBus, requestPermission } from "./bus.ts";

/** Minimal in-memory event bus matching pi.events. */
function fakeBus() {
  const handlers = new Map<string, Array<(d: unknown) => void>>();
  return {
    emit(ch: string, data: unknown) {
      for (const h of handlers.get(ch) ?? []) h(data);
    },
    on(ch: string, h: (d: unknown) => void) {
      const arr = handlers.get(ch) ?? [];
      arr.push(h);
      handlers.set(ch, arr);
      return () => {
        const a = handlers.get(ch)!;
        a.splice(a.indexOf(h), 1);
      };
    },
  };
}

test("claims suppress gating for claimed tools", () => {
  const events = fakeBus();
  const bus = createPermissionBus(events, async () => ({ decision: "allow", source: "rule" }));
  assert.ok(!bus.isClaimed("shell"));
  events.emit("wookiee:permissions:claim", { extensionId: "x", tools: ["shell", "file_read"] });
  assert.ok(bus.isClaimed("shell"));
  assert.ok(bus.isClaimed("file_read"));
  assert.ok(!bus.isClaimed("grep"));
});

test("request → result round-trip via the resolver", async () => {
  const events = fakeBus();
  const seen: any[] = [];
  const bus = createPermissionBus(events, async (req) => {
    seen.push(req);
    return { decision: req.tool === "bad" ? "deny" : "allow", reason: "because", source: "rule" };
  });
  bus.listen();
  const res = await requestPermission(events, { tool: "good", params: {}, cwd: "/", reason: "r" }, 1000);
  assert.equal(res.decision, "allow");
  assert.equal(seen.length, 1);
});

test("requestPermission rejects/ô times out if no responder", async () => {
  const events = fakeBus();
  await assert.rejects(
    requestPermission(events, { tool: "x", params: {}, cwd: "/" }, 50),
    /timed out/i,
  );
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement `src/permissions/bus.ts`**
```ts
import type { Outcome, PermissionRequest } from "./types.ts";

export const CH_CLAIM = "wookiee:permissions:claim";
export const CH_REQUEST = "wookiee:permissions:request";
export const CH_RESULT = "wookiee:permissions:result";
export const CH_READY = "wookiee:permissions:ready";

/** The subset of pi.events we use. */
export interface MiniBus {
  emit(channel: string, data: unknown): void;
  on(channel: string, handler: (data: unknown) => void): () => void;
}

export interface ClaimMessage {
  extensionId: string;
  tools: string[];
}
export interface RequestMessage extends PermissionRequest {
  requestId: string;
  replyChannel?: string;
}
export interface ResultMessage {
  requestId: string;
  decision: "allow" | "deny";
  reason?: string;
}

export type Resolver = (req: PermissionRequest) => Promise<Outcome>;

export interface PermissionBus {
  isClaimed(tool: string): boolean;
  listen(): void;
  ready(): void;
}

export function createPermissionBus(events: MiniBus, resolve: Resolver): PermissionBus {
  const claimed = new Set<string>();
  events.on(CH_CLAIM, (data) => {
    const msg = data as ClaimMessage | undefined;
    if (msg && Array.isArray(msg.tools)) for (const t of msg.tools) claimed.add(t);
  });

  return {
    isClaimed: (tool) => claimed.has(tool),
    ready: () => events.emit(CH_READY, {}),
    listen: () => {
      events.on(CH_REQUEST, async (data) => {
        const req = data as RequestMessage | undefined;
        if (!req || typeof req.requestId !== "string") return;
        let result: ResultMessage;
        try {
          const outcome = await resolve(req);
          result = { requestId: req.requestId, decision: outcome.decision, reason: outcome.reason };
        } catch (err: any) {
          result = { requestId: req.requestId, decision: "deny", reason: `permission error: ${err?.message ?? err}` };
        }
        events.emit(req.replyChannel ?? CH_RESULT, result);
      });
    },
  };
}

let counter = 0;

/** Convenience for consumers: emit a request and await its correlated result. */
export function requestPermission(
  events: MiniBus,
  req: PermissionRequest,
  timeoutMs = 60000,
): Promise<{ decision: "allow" | "deny"; reason?: string }> {
  const requestId = `req-${++counter}-${Date.now()}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error("permission request timed out"));
    }, timeoutMs);
    const off = events.on(CH_RESULT, (data) => {
      const msg = data as ResultMessage | undefined;
      if (!msg || msg.requestId !== requestId) return;
      clearTimeout(timer);
      off();
      resolve({ decision: msg.decision, reason: msg.reason });
    });
    events.emit(CH_REQUEST, { ...req, requestId });
  });
}
```

> Fix the test title typo if desired (`rejects/ô`); the assertion is what matters.

- [ ] **Step 4: Run** → PASS. `npm run typecheck` → 0.

- [ ] **Step 5: Commit**
```bash
git add src/permissions/bus.ts src/permissions/bus.test.ts
git commit -m "feat(perm): event-bus protocol (claims + request/response)"
```

---

## Task 6: LLM judge

**Files:** Create `src/permissions/judge.ts`; Test: `src/permissions/judge.test.ts`.

`runJudge` takes an injected `modelCall(messages) => Promise<string>` so it is testable without a network call. `index.ts` provides the real `modelCall` via `@earendil-works/pi-ai`.

- [ ] **Step 1: Write the failing test `src/permissions/judge.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildJudgeMessages, parseJudgeResponse, runJudge } from "./judge.ts";

test("parseJudgeResponse parses strict JSON", () => {
  assert.deepEqual(parseJudgeResponse('{"action":"allow","reason":"safe"}'), {
    action: "allow",
    reason: "safe",
  });
  assert.deepEqual(parseJudgeResponse('{"action":"suggest","suggestion":"deny","reason":"risky"}'), {
    action: "suggest",
    suggestion: "deny",
    reason: "risky",
  });
});

test("parseJudgeResponse tolerates fenced/extra text by extracting the JSON object", () => {
  const r = parseJudgeResponse('Sure:\n```json\n{"action":"deny","reason":"no"}\n```');
  assert.equal(r.action, "deny");
});

test("parseJudgeResponse falls back to suggest on garbage", () => {
  const r = parseJudgeResponse("not json at all");
  assert.equal(r.action, "suggest");
});

test("buildJudgeMessages includes tool, params, reason, traces", () => {
  const msgs = buildJudgeMessages(
    { tool: "shell", params: { command: "rm x" }, cwd: "/p", reason: "cleanup" },
    [{ category: "shell", pattern: "rm *", decision: "ask", value: "rm x" }],
  );
  const text = JSON.stringify(msgs);
  assert.match(text, /shell/);
  assert.match(text, /rm x/);
  assert.match(text, /cleanup/);
});

test("runJudge returns the parsed verdict; model error → suggest", async () => {
  const ok = await runJudge(
    { tool: "x", params: {}, cwd: "/" },
    [],
    async () => '{"action":"allow","reason":"ok"}',
  );
  assert.equal(ok.action, "allow");

  const bad = await runJudge({ tool: "x", params: {}, cwd: "/" }, [], async () => {
    throw new Error("network");
  });
  assert.equal(bad.action, "suggest");
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement `src/permissions/judge.ts`**
```ts
import type { MatchTrace, PermissionRequest } from "./types.ts";

export interface JudgeVerdict {
  action: "allow" | "deny" | "suggest";
  suggestion?: "allow" | "deny";
  reason: string;
}

export interface JudgeMessage {
  role: "user" | "system";
  content: string;
}

const SYSTEM = [
  "You are a security gatekeeper for an AI coding agent's tool calls.",
  'Respond with ONLY a JSON object: {"action":"allow"|"deny"|"suggest","suggestion"?:"allow"|"deny","reason":string}.',
  "allow = clearly safe; deny = clearly dangerous; suggest = let a human decide (include your suggestion).",
  "Be concise. Default to suggest when unsure.",
].join(" ");

export function buildJudgeMessages(req: PermissionRequest, traces: MatchTrace[]): JudgeMessage[] {
  const body = {
    tool: req.tool,
    params: req.params,
    reason: req.reason ?? null,
    cwd: req.cwd,
    matchedRules: traces,
  };
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: `Evaluate this tool call:\n${JSON.stringify(body, null, 2)}` },
  ];
}

export function parseJudgeResponse(text: string): JudgeVerdict {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const obj = JSON.parse(text.slice(start, end + 1));
      const action = obj.action === "allow" || obj.action === "deny" ? obj.action : "suggest";
      const verdict: JudgeVerdict = { action, reason: typeof obj.reason === "string" ? obj.reason : "" };
      if (obj.suggestion === "allow" || obj.suggestion === "deny") verdict.suggestion = obj.suggestion;
      return verdict;
    } catch {
      /* fall through */
    }
  }
  return { action: "suggest", reason: "judge response was not valid JSON" };
}

export type ModelCall = (messages: JudgeMessage[]) => Promise<string>;

/** Run the judge; any error → a `suggest` verdict (never throws). */
export async function runJudge(
  req: PermissionRequest,
  traces: MatchTrace[],
  modelCall: ModelCall,
): Promise<JudgeVerdict> {
  try {
    const text = await modelCall(buildJudgeMessages(req, traces));
    return parseJudgeResponse(text);
  } catch (err: any) {
    return { action: "suggest", reason: `judge unavailable: ${err?.message ?? err}` };
  }
}
```

- [ ] **Step 4: Run** → PASS. `npm run typecheck` → 0.

- [ ] **Step 5: Commit**
```bash
git add src/permissions/judge.ts src/permissions/judge.test.ts
git commit -m "feat(perm): LLM judge (prompt build, strict-JSON parse, error->suggest)"
```

---

## Task 7: Engine — rule evaluation + decision pipeline

**Files:** Create `src/permissions/engine.ts`; Test: `src/permissions/engine.test.ts`.

`evaluateRules` is pure (config + request → `Evaluation`). `decide` runs the full pipeline with injected effectful deps so it is fully unit-testable.

- [ ] **Step 1: Write the failing test `src/permissions/engine.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateRules, decide } from "./engine.ts";
import { defaultConfig } from "../config/index.ts";
import type { WookieeConfig } from "../config/index.ts";

function cfg(mut: (c: WookieeConfig) => void): WookieeConfig {
  const c = defaultConfig();
  mut(c);
  return c;
}

const readTool = (c: WookieeConfig) => {
  c.tools.file_read = {
    enabled: true, read_only: true, matcher_param: "path", path_matcher_param: "path",
    display: "collapsed", options: {},
  };
};

test("explicit path deny wins via most-restrictive", () => {
  const c = cfg((x) => {
    readTool(x);
    x.permissions.rules.paths = [["/repo/**", "allow"], ["**/.env", "deny"]];
  });
  const ev = evaluateRules({ tool: "file_read", params: { path: "/repo/.env" }, cwd: "/repo" }, c);
  assert.equal(ev.decision, "deny");
});

test("no matching rule defaults to ask", () => {
  const c = cfg(readTool);
  const ev = evaluateRules({ tool: "file_read", params: { path: "/x" }, cwd: "/" }, c);
  assert.equal(ev.decision, "ask");
});

test("shell danger set denies rm -rf / even inside a compound command", () => {
  const c = cfg((x) => {
    x.tools.shell = { enabled: true, read_only: false, matcher_param: "command", path_matcher_param: "command", display: "collapsed", options: {} };
  });
  const ev = evaluateRules({ tool: "shell", params: { command: "echo hi && rm -rf /" }, cwd: "/" }, c);
  assert.equal(ev.decision, "deny");
});

test("decide: explicit allow short-circuits (no judge, no prompt)", async () => {
  const c = cfg((x) => { readTool(x); x.permissions.rules.paths = [["/**", "allow"]]; });
  let judged = false, prompted = false;
  const out = await decide({ tool: "file_read", params: { path: "/a" }, cwd: "/" }, c, {
    grants: { has: () => false, add: () => {} },
    judge: async () => { judged = true; return { action: "suggest", reason: "" }; },
    prompt: async () => { prompted = true; return { kind: "deny" }; },
    hasUI: true,
  });
  assert.equal(out.decision, "allow");
  assert.equal(out.source, "rule");
  assert.ok(!judged && !prompted);
});

test("decide: ask → judge allow auto-resolves", async () => {
  const c = cfg(readTool); // no rules → ask
  const out = await decide({ tool: "file_read", params: { path: "/a" }, cwd: "/" }, c, {
    grants: { has: () => false, add: () => {} },
    judge: async () => ({ action: "allow", reason: "fine" }),
    prompt: async () => { throw new Error("should not prompt"); },
    hasUI: true,
  });
  assert.equal(out.decision, "allow");
  assert.equal(out.source, "judge");
});

test("decide: ask → judge suggest → user prompt (allow once records grant)", async () => {
  const c = cfg(readTool);
  const added: string[] = [];
  const out = await decide({ tool: "file_read", params: { path: "/a" }, cwd: "/" }, c, {
    grants: { has: () => false, add: (k) => added.push(k) },
    judge: async () => ({ action: "suggest", suggestion: "allow", reason: "maybe" }),
    prompt: async () => ({ kind: "allow-once" }),
    hasUI: true,
  });
  assert.equal(out.decision, "allow");
  assert.equal(out.source, "user");
  assert.equal(added.length, 1);
});

test("decide: existing allow-once grant short-circuits the prompt", async () => {
  const c = cfg(readTool);
  const out = await decide({ tool: "file_read", params: { path: "/a" }, cwd: "/" }, c, {
    grants: { has: () => true, add: () => {} },
    judge: async () => { throw new Error("should not judge"); },
    prompt: async () => { throw new Error("should not prompt"); },
    hasUI: true,
  });
  assert.equal(out.decision, "allow");
  assert.equal(out.source, "grant");
});

test("decide: no UI + judge suggest → deny with reason", async () => {
  const c = cfg(readTool);
  const out = await decide({ tool: "file_read", params: { path: "/a" }, cwd: "/" }, c, {
    grants: { has: () => false, add: () => {} },
    judge: async () => ({ action: "suggest", reason: "unsure" }),
    prompt: async () => { throw new Error("no ui"); },
    hasUI: false,
  });
  assert.equal(out.decision, "deny");
  assert.equal(out.source, "no-ui");
});

test("decide: disabled tool is denied", async () => {
  const c = cfg((x) => { readTool(x); x.tools.file_read.enabled = false; });
  const out = await decide({ tool: "file_read", params: { path: "/a" }, cwd: "/" }, c, {
    grants: { has: () => false, add: () => {} }, judge: async () => ({ action: "allow", reason: "" }),
    prompt: async () => ({ kind: "deny" }), hasUI: true,
  });
  assert.equal(out.decision, "deny");
  assert.equal(out.source, "disabled");
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement `src/permissions/engine.ts`**
```ts
import { isAbsolute, resolve } from "node:path";
import { homedir } from "node:os";
import type { Decision, WookieeConfig } from "../config/index.ts";
import type { Evaluation, MatchTrace, Outcome, PermissionRequest } from "./types.ts";
import { resolveParamValues } from "./params.ts";
import { DANGER_RULES, matchCommandPrefix, matchGlob, mostRestrictive, splitCommand } from "./matchers.ts";
import { grantKey } from "./grants.ts";
import type { JudgeVerdict } from "./judge.ts";

function expandPath(value: string, cwd: string): string {
  let v = value;
  if (v === "~") v = homedir();
  else if (v.startsWith("~/")) v = `${homedir()}/${v.slice(2)}`;
  return isAbsolute(v) ? v : resolve(cwd, v);
}

/** Last-match-wins within one ordered category; returns undefined if no match. */
function matchPathCategory(rules: Array<[string, Decision]>, absPath: string): { decision: Decision; pattern: string } | undefined {
  let hit: { decision: Decision; pattern: string } | undefined;
  for (const [pattern, decision] of rules) {
    if (matchGlob(absPath, pattern)) hit = { decision, pattern };
  }
  return hit;
}

function matchCommandCategory(rules: Array<[string, Decision]>, command: string): { decision: Decision; pattern: string } | undefined {
  let hit: { decision: Decision; pattern: string } | undefined;
  for (const [pattern, decision] of rules) {
    if (matchCommandPrefix(command, pattern)) hit = { decision, pattern };
  }
  return hit;
}

/** Pure rule evaluation → combined decision + the matches that produced it. */
export function evaluateRules(req: PermissionRequest, config: WookieeConfig): Evaluation {
  const tool = config.tools[req.tool];
  const traces: MatchTrace[] = [];
  const decisions: Decision[] = [];
  if (!tool) return { decision: "ask", traces };

  // 1. path rules (against path_matcher_param value(s))
  if (tool.path_matcher_param) {
    const pathRules = config.permissions.rules.paths ?? [];
    for (const raw of resolveParamValues(req.params, tool.path_matcher_param)) {
      const abs = expandPath(raw, req.cwd);
      const hit = matchPathCategory(pathRules, abs);
      if (hit) {
        traces.push({ category: "paths", pattern: hit.pattern, decision: hit.decision, value: abs });
        decisions.push(hit.decision);
      }
    }
  }

  // 2. tool-category rules (against matcher_param), with shell specials
  if (tool.matcher_param) {
    const values = resolveParamValues(req.params, tool.matcher_param);
    const category = config.permissions.rules[req.tool] ?? [];
    if (req.tool === "shell") {
      // split, danger set, per-segment match, + path extraction
      const pathRules = config.permissions.rules.paths ?? [];
      for (const command of values) {
        for (const segment of splitCommand(command)) {
          const danger = matchCommandCategory(DANGER_RULES, segment);
          if (danger) { traces.push({ category: "danger", pattern: danger.pattern, decision: "deny", value: segment }); decisions.push("deny"); }
          const userHit = matchCommandCategory(category, segment);
          if (userHit) { traces.push({ category: req.tool, pattern: userHit.pattern, decision: userHit.decision, value: segment }); decisions.push(userHit.decision); }
          // best-effort path extraction: tokens that look like paths
          for (const tok of segment.split(/\s+/).slice(1)) {
            if (tok.startsWith("-")) continue;
            if (tok.includes("/") || tok.startsWith("~")) {
              const abs = expandPath(tok, req.cwd);
              const ph = matchPathCategory(pathRules, abs);
              if (ph) { traces.push({ category: "paths", pattern: ph.pattern, decision: ph.decision, value: abs }); decisions.push(ph.decision); }
            }
          }
        }
      }
    } else {
      for (const value of values) {
        const hit = matchCommandCategory(category, value);
        if (hit) { traces.push({ category: req.tool, pattern: hit.pattern, decision: hit.decision, value }); decisions.push(hit.decision); }
      }
    }
  }

  return { decision: mostRestrictive(decisions), traces };
}

export type PromptChoice =
  | { kind: "allow-once" }
  | { kind: "allow-always"; category: string; pattern: string }
  | { kind: "deny"; reason?: string };

export interface DecideDeps {
  grants: { has(key: string): boolean; add(key: string): void };
  judge?: (req: PermissionRequest, traces: MatchTrace[]) => Promise<JudgeVerdict>;
  prompt?: (req: PermissionRequest, ev: Evaluation, suggestion?: JudgeVerdict) => Promise<PromptChoice>;
  hasUI: boolean;
  onAllowAlways?: (category: string, pattern: string) => Promise<void>;
}

/** Full pipeline: rules → judge (on ask) → prompt. */
export async function decide(req: PermissionRequest, config: WookieeConfig, deps: DecideDeps): Promise<Outcome> {
  const tool = config.tools[req.tool];
  if (tool && tool.enabled === false) {
    return { decision: "deny", reason: `tool '${req.tool}' is disabled by wookiee config`, source: "disabled" };
  }

  const matcherValue = tool?.matcher_param ? resolveParamValues(req.params, tool.matcher_param).join(", ") : "";
  const key = grantKey(req.tool, matcherValue);

  const ev = evaluateRules(req, config);
  if (ev.decision === "allow") return { decision: "allow", source: "rule" };
  if (ev.decision === "deny") {
    const why = ev.traces.find((t) => t.decision === "deny");
    return { decision: "deny", reason: why ? `blocked by rule ${why.category}:${why.pattern}` : "blocked by policy", source: "rule" };
  }

  // ev.decision === "ask"
  if (deps.grants.has(key)) return { decision: "allow", source: "grant" };

  let suggestion: JudgeVerdict | undefined;
  if (deps.judge) {
    const verdict = await deps.judge(req, ev.traces);
    if (verdict.action === "allow") return { decision: "allow", source: "judge" };
    if (verdict.action === "deny") return { decision: "deny", reason: verdict.reason, source: "judge" };
    suggestion = verdict; // suggest → carry into prompt
  }

  if (!deps.hasUI || !deps.prompt) {
    return { decision: "deny", reason: suggestion?.reason ?? "no UI to confirm this action; denied", source: "no-ui" };
  }

  const choice = await deps.prompt(req, ev, suggestion);
  if (choice.kind === "allow-once") {
    deps.grants.add(key);
    return { decision: "allow", source: "user" };
  }
  if (choice.kind === "allow-always") {
    deps.grants.add(key);
    if (deps.onAllowAlways) await deps.onAllowAlways(choice.category, choice.pattern);
    return { decision: "allow", source: "user" };
  }
  return { decision: "deny", reason: choice.reason ?? "denied by user", source: "user" };
}
```

- [ ] **Step 4: Run** the test → PASS (all 10 cases). `npm run typecheck` → 0.

- [ ] **Step 5: Commit**
```bash
git add src/permissions/engine.ts src/permissions/engine.test.ts
git commit -m "feat(perm): engine — rule evaluation + decision pipeline (DI, fully tested)"
```

---

## Task 8: Interactive prompt + pattern derivation

**Files:** Create `src/permissions/prompt.ts`; Test: `src/permissions/prompt.test.ts`.

`derivePattern` is pure and tested directly. `runInteractivePrompt` uses an injected minimal `ui` (subset of `ctx.ui`) so it's testable.

- [ ] **Step 1: Write the failing test `src/permissions/prompt.test.ts`**
```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { derivePattern, runInteractivePrompt } from "./prompt.ts";

test("derivePattern: commands → token prefix with wildcard", () => {
  assert.equal(derivePattern("shell", "git push origin main"), "git push *");
  assert.equal(derivePattern("shell", "ls"), "ls *");
});

test("derivePattern: non-shell → the exact value", () => {
  assert.equal(derivePattern("file_read", "/repo/src/a.ts"), "/repo/src/a.ts");
});

test("runInteractivePrompt: allow once", async () => {
  const ui = {
    select: async () => "Allow once",
    input: async () => "",
  };
  const choice = await runInteractivePrompt(ui as any, "file_read", "/a", "paths", "display");
  assert.deepEqual(choice, { kind: "allow-once" });
});

test("runInteractivePrompt: allow always returns edited pattern", async () => {
  const ui = {
    select: async () => "Allow always",
    input: async (_t: string, def?: string) => def ?? "", // accept the proposed pattern
  };
  const choice = await runInteractivePrompt(ui as any, "shell", "git push origin", "shell", "display");
  assert.deepEqual(choice, { kind: "allow-always", category: "shell", pattern: "git push *" });
});

test("runInteractivePrompt: deny captures reason", async () => {
  const ui = {
    select: async () => "Deny",
    input: async () => "not safe",
  };
  const choice = await runInteractivePrompt(ui as any, "shell", "rm x", "shell", "display");
  assert.deepEqual(choice, { kind: "deny", reason: "not safe" });
});
```

- [ ] **Step 2: Run** → FAIL.

- [ ] **Step 3: Implement `src/permissions/prompt.ts`**
```ts
import type { PromptChoice } from "./engine.ts";

/** Propose an allow-always pattern: commands → "<first two tokens> *"; paths → exact value. */
export function derivePattern(tool: string, value: string): string {
  if (tool === "shell") {
    const tokens = value.trim().split(/\s+/);
    const head = tokens.slice(0, Math.min(2, tokens.length)).join(" ");
    return `${head} *`;
  }
  return value;
}

/** Minimal UI surface (subset of ctx.ui) for testability. */
export interface PromptUI {
  select(title: string, options: string[]): Promise<string | undefined>;
  input(title: string, placeholder?: string): Promise<string | undefined>;
}

export async function runInteractivePrompt(
  ui: PromptUI,
  tool: string,
  matcherValue: string,
  category: string,
  display: string,
): Promise<PromptChoice> {
  const choice = await ui.select(display, ["Allow once", "Allow always", "Deny"]);
  if (choice === "Allow once") return { kind: "allow-once" };
  if (choice === "Allow always") {
    const proposed = derivePattern(tool, matcherValue);
    const edited = (await ui.input("Pattern to allow always", proposed)) ?? proposed;
    return { kind: "allow-always", category, pattern: edited.trim() || proposed };
  }
  const reason = (await ui.input("Reason for denial (optional)")) ?? "";
  return { kind: "deny", reason: reason || undefined };
}
```

> Note: the test passes the proposed pattern back via `input(_t, def)`. The real `ctx.ui.input(title, placeholder?)` signature uses placeholder, not a default value; `index.ts` (Task 9) adapts by pre-filling via placeholder and treating empty input as "accept proposed". Keep `runInteractivePrompt`'s contract: empty/undefined input ⇒ use the proposed pattern.

- [ ] **Step 4: Run** → PASS. `npm run typecheck` → 0.

- [ ] **Step 5: Commit**
```bash
git add src/permissions/prompt.ts src/permissions/prompt.test.ts
git commit -m "feat(perm): interactive prompt + allow-always pattern derivation"
```

---

## Task 9: Extension wiring (`index.ts`)

**Files:** Create `src/permissions/index.ts`. Modify `extensions/wookiee/index.ts` to install the permission engine.

This wires everything: shares the Cycle-1 `ConfigStore`, registers the `tool_call` handler, builds the real judge `modelCall` (via `@earendil-works/pi-ai` + `ctx.modelRegistry`), the real prompt (via `ctx.ui`), reconstructs grants on `session_start`/`session_tree`, records allow-once via `pi.appendEntry`, allow-always via Cycle-1 `appendPermissionRule`, and starts the bus.

- [ ] **Step 1: Implement `src/permissions/index.ts`**
```ts
import type { ExtensionAPI, ExtensionContext, ToolCallEvent, ToolCallEventResult } from "@earendil-works/pi-coding-agent";
import { complete } from "@earendil-works/pi-ai";
import { appendPermissionRule, parseModelRef, type ConfigStore } from "../config/index.ts";
import { createPermissionBus, type MiniBus } from "./bus.ts";
import { decide, type DecideDeps, type PromptChoice } from "./engine.ts";
import { GRANT_CUSTOM_TYPE, grantKey, reconstructGrants, type GrantData } from "./grants.ts";
import { buildFormatterContext, renderTemplate } from "./formatter.ts";
import { runJudge, type JudgeMessage } from "./judge.ts";
import { runInteractivePrompt, derivePattern } from "./prompt.ts";
import { resolveParamValues } from "./params.ts";
import type { PermissionRequest } from "./types.ts";

const DEFAULT_FORMAT = "{{tool.name}}({{match.param.name}}={{match.param.value}})\n ⎿ {{tool.param.reason.value}}";

export function installPermissionEngine(pi: ExtensionAPI, store: ConfigStore): void {
  let grants = new Set<string>();

  const reload = (ctx: ExtensionContext) => {
    grants = reconstructGrants(ctx.sessionManager.getBranch() as any);
  };
  pi.on("session_start", async (_e, ctx) => reload(ctx));
  pi.on("session_tree", async (_e, ctx) => reload(ctx));

  const bus = createPermissionBus(pi.events as MiniBus, async (req) => {
    // bus requests reuse the same engine but with no UI (headless)
    return runDecision(req, undefined);
  });
  bus.listen();
  pi.on("session_start", async () => bus.ready());

  async function makeModelCall(ctx: ExtensionContext): Promise<((m: JudgeMessage[]) => Promise<string>) | undefined> {
    const judgeCfg = store.get().permissions.llm_judge;
    if (!judgeCfg.enabled || !judgeCfg.model) return undefined;
    let provider: string, modelId: string;
    try { ({ provider, modelId } = parseModelRef(judgeCfg.model)); } catch { return undefined; }
    const model = ctx.modelRegistry.find(provider, modelId);
    if (!model) return undefined;
    const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
    if (!auth.ok || !auth.apiKey) return undefined;
    return async (messages) => {
      const system = messages.find((m) => m.role === "system")?.content;
      const userMsgs = messages.filter((m) => m.role === "user");
      const res = await complete(
        model,
        { systemPrompt: system, messages: userMsgs.map((m) => ({ role: "user" as const, content: [{ type: "text" as const, text: m.content }], timestamp: Date.now() })) },
        { apiKey: auth.apiKey, headers: auth.headers },
      );
      return res.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
    };
  }

  async function runDecision(req: PermissionRequest, ctx: ExtensionContext | undefined): Promise<{ decision: "allow" | "deny"; reason?: string; source: string }> {
    const config = store.get();
    const tool = config.tools[req.tool];
    const hasUI = !!ctx?.hasUI;
    const modelCall = ctx ? await makeModelCall(ctx) : undefined;

    const deps: DecideDeps = {
      grants: { has: (k) => grants.has(k), add: (k) => { grants.add(k); pi.appendEntry<GrantData>(GRANT_CUSTOM_TYPE, { key: k, tool: req.tool, value: matcherVal(config, req), ts: Date.now() }); } },
      judge: modelCall ? (r, traces) => runJudge(r, traces, modelCall) : undefined,
      hasUI,
      prompt: hasUI && ctx ? async (r, ev, suggestion) => promptUser(ctx, config, r, suggestion) : undefined,
      onAllowAlways: async (category, pattern) => { await appendPermissionRule({ cwd: ctx?.cwd ?? process.cwd(), category, pattern, decision: "allow" }); },
    };
    return decide(req, config, deps);
  }

  function matcherVal(config: ReturnType<ConfigStore["get"]>, req: PermissionRequest): string {
    const tool = config.tools[req.tool];
    return tool?.matcher_param ? resolveParamValues(req.params, tool.matcher_param).join(", ") : "";
  }

  async function promptUser(ctx: ExtensionContext, config: ReturnType<ConfigStore["get"]>, req: PermissionRequest, suggestion?: { reason: string; suggestion?: string }): Promise<PromptChoice> {
    const tool = config.tools[req.tool];
    const matcherParam = tool?.matcher_param ?? "";
    const value = resolveParamValues(req.params, matcherParam).join(", ");
    const fctx = buildFormatterContext({ tool: req.tool, params: req.params, matcherParam });
    let display = renderTemplate(tool?.formater ?? DEFAULT_FORMAT, fctx);
    if (suggestion) display += `\n[judge: ${suggestion.suggestion ?? "suggest"} — ${suggestion.reason}]`;
    const category = req.tool === "shell" ? "shell" : "paths";
    // adapt ctx.ui to PromptUI (input placeholder pre-fills the proposed pattern)
    const ui = {
      select: (title: string, options: string[]) => ctx.ui.select(title, options),
      input: (title: string, placeholder?: string) => ctx.ui.input(title, placeholder),
    };
    return runInteractivePrompt(ui, req.tool, value, category, display);
  }

  pi.on("tool_call", async (event: ToolCallEvent, ctx: ExtensionContext): Promise<ToolCallEventResult | void> => {
    const config = store.get();
    const toolName = event.toolName;
    if (!(toolName in config.tools)) return; // not a wookiee-governed tool
    if (bus.isClaimed(toolName)) return; // another extension owns permissions
    const req: PermissionRequest = {
      tool: toolName,
      params: (event.input ?? {}) as Record<string, unknown>,
      cwd: ctx.cwd,
      reason: typeof (event.input as any)?.reason === "string" ? (event.input as any).reason : undefined,
    };
    const outcome = await runDecision(req, ctx);
    if (outcome.decision === "deny") return { block: true, reason: outcome.reason ?? "blocked by wookiee permissions" };
    return; // allow
  });
}
```

- [ ] **Step 2: Wire it into `extensions/wookiee/index.ts`** — add the import and call after the config store is created. Edit the existing entry:
  - Add import: `import { installPermissionEngine } from "../../src/permissions/index.ts";`
  - Inside the default function, after `const store = createConfigStore();`, the engine needs the store loaded before gating. Since `loadAndReport` already loads on `session_start`, call `installPermissionEngine(pi, store);` once during factory setup (its own `session_start`/`session_tree` handlers reconstruct grants; the `tool_call` handler reads `store.get()` live, which is populated by the existing `loadAndReport` that also runs on `session_start`). Add the call right after the `store` is created.

- [ ] **Step 3: Typecheck** `npm run typecheck`. Fix any signature mismatches against the installed `@earendil-works/pi-coding-agent` and `@earendil-works/pi-ai` d.ts files (e.g. `complete`'s options shape, `ToolCallEvent.toolName`/`.input`, `ctx.ui.select/input` return types, `modelRegistry.find`/`getApiKeyAndHeaders`). Report every adjustment. If a real type is incompatible with the code above, adapt the code to the real type (the d.ts is authoritative) — do NOT use `any` to paper over a genuinely different shape; only use casts where the runtime is known-correct but types are loose.

- [ ] **Step 4: Manual smoke test (interactive gating in print mode = headless deny path).** Create a temp project that denies a path and confirm a governed tool is blocked headlessly:
```bash
mkdir -p /tmp/wk-perm/.pi
cat > /tmp/wk-perm/.pi/settings.yaml <<'YAML'
permissions:
  rules:
    paths:
      "./**": ask
tools:
  file_read:
    enabled: true
    read_only: true
    matcher_param: path
    path_matcher_param: path
YAML
cd /tmp/wk-perm
# NOTE: file_read is a Cycle-3 tool; for this smoke test, gate the BUILT-IN read by temporarily
# adding a `read:` tool config instead, OR rely on Cycle 3. If file_read/read isn't registered yet,
# this smoke test only confirms the extension LOADS without error:
timeout 30 pi -e /home/arnold/.pi/agent/custom-extensions/pi-wookiee/extensions/wookiee/index.ts -p "say hi" </dev/null 2>&1 | head -20
rm -rf /tmp/wk-perm
```
Expected: extension loads with no error/stack trace. (Full end-to-end gating is validated in Cycle 3 once the tools exist; the engine's logic is already proven by `engine.test.ts`.) Report what you observed. If you can gate the built-in `read` by adding a `read:` config entry and observe a block/prompt, even better — report it.

- [ ] **Step 5: Run full suite** `npm test` — expect typecheck + all tests green.

- [ ] **Step 6: Commit**
```bash
git add src/permissions/index.ts extensions/wookiee/index.ts
git commit -m "feat(perm): wire permission engine into the pi extension (tool_call gating, judge, prompt, bus, grants)"
```

---

## Self-review notes (completed by plan author)

- **Spec coverage:** pipeline rules→judge(on ask)→prompt (Task 7); glob paths + CC-prefix commands + split + danger set + most-restrictive (Task 2); path+tool-category combine + shell path extraction (Task 7 `evaluateRules`); no-UI judge-or-deny (Task 7); allow-once session grants + allow-always write-back (Tasks 4, 7, 9); event-bus claim + request/response + `requestPermission` (Task 5); formatter shared with Cycle 3 (Task 3); judge strict-JSON + error→suggest (Task 6); wiring incl. claimed-tool opt-out and disabled-tool deny (Task 9).
- **Testability:** `decide` is dependency-injected (grants/judge/prompt/hasUI/onAllowAlways) so the full state machine is unit-tested without LLM/UI (Task 7). `runJudge` and `runInteractivePrompt` take injected `modelCall`/`ui`.
- **Type consistency:** `PermissionRequest`, `Evaluation`, `MatchTrace`, `Outcome`, `PromptChoice`, `DecideDeps`, `JudgeVerdict`, `grantKey`, `GRANT_CUSTOM_TYPE`, `createPermissionBus`/`requestPermission`, `evaluateRules`/`decide`, `derivePattern`/`runInteractivePrompt`, `buildFormatterContext`/`renderTemplate`, `resolveParamValues` are used consistently across tasks and re-exported as needed.
- **Deferred to Cycle 3 / noted:** end-to-end gating of real tools is validated in Cycle 3 (the engine logic is proven by unit tests here); the fancy `ctx.ui.custom` overlay is deferred — `runInteractivePrompt` uses `select`+`input` (spec allows this as the fallback). Task 9's exact pi/pi-ai signatures must be reconciled against the installed d.ts during implementation.
```
