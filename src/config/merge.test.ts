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
