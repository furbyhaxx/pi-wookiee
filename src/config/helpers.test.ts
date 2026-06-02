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
