import { test } from "node:test";
import assert from "node:assert/strict";
import { clampLimit, resolveSizeBytes } from "./limits.ts";

test("clampLimit applies default when absent and caps at max", () => {
  assert.equal(clampLimit(undefined, { default: 20, max: 100 }), 20);
  assert.equal(clampLimit(50, { default: 20, max: 100 }), 50);
  assert.equal(clampLimit(500, { default: 20, max: 100 }), 100);
  assert.equal(clampLimit(-5, { default: 20, max: 100 }), 20);
});

test("resolveSizeBytes parses a size string, falling back on bad input", () => {
  assert.equal(resolveSizeBytes("50KB", 1024), 51200);
  assert.equal(resolveSizeBytes(undefined, 1234), 1234);
  assert.equal(resolveSizeBytes("garbage", 1234), 1234);
});
