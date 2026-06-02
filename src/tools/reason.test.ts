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
