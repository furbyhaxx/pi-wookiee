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
