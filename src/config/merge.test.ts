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

test("arrays inside tool options replace (not concatenate)", () => {
  const merged = mergeRaw(
    { tools: { grep: { options: { globs: ["a", "b"] } } } },
    { tools: { grep: { options: { globs: ["c"] } } } },
  );
  assert.deepEqual((merged.tools!.grep as any).options.globs, ["c"]);
});

test("rule concat accumulates across three layers in order", () => {
  const merged = mergeRaw(
    { permissions: { rules: { shell: [["a", "allow"]] } } },
    { permissions: { rules: { shell: [["b", "ask"]] } } },
    { permissions: { rules: { shell: [["c", "deny"]] } } },
  );
  assert.deepEqual(merged.permissions?.rules?.shell, [
    ["a", "allow"],
    ["b", "ask"],
    ["c", "deny"],
  ]);
});

test("undefined layers in the middle are skipped", () => {
  const merged = mergeRaw(
    { tools: { read: { enabled: true } } },
    undefined,
    { tools: { read: { display: "expanded" } } },
  );
  assert.equal((merged.tools!.read as any).enabled, true);
  assert.equal((merged.tools!.read as any).display, "expanded");
});
