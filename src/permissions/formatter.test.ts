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
