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
