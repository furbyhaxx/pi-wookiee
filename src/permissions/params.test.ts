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
