import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, DEFAULT_TOOL_CONFIG, DECISIONS, isDecision } from "./schema.ts";

test("DEFAULT_CONFIG is conservative", () => {
  assert.equal(DEFAULT_CONFIG.permissions.llm_judge.enabled, false);
  assert.equal(DEFAULT_CONFIG.permissions.llm_judge.model, "");
  assert.deepEqual(DEFAULT_CONFIG.permissions.rules.paths, [["./**", "allow"]]);
  assert.deepEqual(DEFAULT_CONFIG.permissions.rules.shell, []);
  assert.deepEqual(Object.keys(DEFAULT_CONFIG.tools).sort(), [
    "edit",
    "find",
    "grep",
    "read",
    "shell",
    "shell_write",
    "shells",
    "write",
  ]);
  assert.equal(DEFAULT_CONFIG.tools.read.matcher_param, "path");
  assert.equal(DEFAULT_CONFIG.tools.read.path_matcher_param, "path");
  assert.equal(DEFAULT_CONFIG.tools.shell.matcher_param, "command");
});

test("DEFAULT_TOOL_CONFIG envelope defaults", () => {
  assert.equal(DEFAULT_TOOL_CONFIG.enabled, true);
  assert.equal(DEFAULT_TOOL_CONFIG.read_only, false);
  assert.equal(DEFAULT_TOOL_CONFIG.path_matcher_param, null);
  assert.equal(DEFAULT_TOOL_CONFIG.display, "collapsed");
  assert.deepEqual(DEFAULT_TOOL_CONFIG.options, {});
});

test("isDecision validates the enum", () => {
  assert.deepEqual([...DECISIONS], ["allow", "deny", "ask"]);
  assert.ok(isDecision("allow"));
  assert.ok(!isDecision("nope"));
  assert.ok(!isDecision(5));
});

test("DEFAULT_CONFIG is not shared by reference", () => {
  const before = DEFAULT_CONFIG.permissions.rules.paths.length;
  DEFAULT_CONFIG.permissions.rules.paths.push(["x", "allow"]);
  assert.equal(DEFAULT_CONFIG.permissions.rules.paths.length, before + 1);
  DEFAULT_CONFIG.permissions.rules.paths.pop();
});
