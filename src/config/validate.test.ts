import { test } from "node:test";
import assert from "node:assert/strict";
import { validateConfig } from "./validate.ts";
import { resetToolOptionsSchemas, registerToolOptionsSchema } from "./options-registry.ts";
import type { Diagnostic } from "./schema.ts";

test("valid config is preserved with defaults filled in", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig(
    {
      permissions: {
        llm_judge: { enabled: true, model: "deepseek/deepseek-v4-flash" },
        rules: { paths: [["./**", "allow"]], shell: [["rm *", "ask"]] },
      },
      tools: { read: { read_only: true, matcher_param: "path", path_matcher_param: "path" } },
    },
    diags,
  );
  assert.equal(cfg.permissions.llm_judge.enabled, true);
  assert.deepEqual(cfg.permissions.rules.paths, [["./**", "allow"]]);
  assert.equal(cfg.tools.read.enabled, true);
  assert.equal(cfg.tools.read.display, "collapsed");
  assert.equal(cfg.tools.read.read_only, true);
  assert.equal(diags.length, 0);
});

test("invalid display enum warns and falls back to default", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig({ tools: { read: { display: "foo" } } }, diags);
  assert.equal(cfg.tools.read.display, "collapsed");
  assert.ok(diags.some((d) => d.path === "tools.read.display"));
});

test("FAIL-OPEN GUARD: an invalid rule decision is dropped, never becomes allow", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig(
    { permissions: { rules: { paths: [["~/.env", "alloww"], ["./ok", "allow"]] } } },
    diags,
  );
  assert.deepEqual(cfg.permissions.rules.paths, [["./ok", "allow"]]);
  assert.ok(diags.some((d) => d.path.startsWith("permissions.rules.paths")));
});

test("invalid llm_judge.enabled type warns and defaults to false", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig({ permissions: { llm_judge: { enabled: "yes", model: 5 } } }, diags);
  assert.equal(cfg.permissions.llm_judge.enabled, false);
  assert.equal(cfg.permissions.llm_judge.model, "");
  assert.equal(diags.filter((d) => d.path.startsWith("permissions.llm_judge")).length, 2);
});

test("unknown tool option warns when a tool registered a validator", () => {
  resetToolOptionsSchemas();
  registerToolOptionsSchema("read", (opts) =>
    typeof (opts as any).bogus !== "undefined" ? ["unknown option: bogus"] : [],
  );
  const diags: Diagnostic[] = [];
  validateConfig({ tools: { read: { options: { bogus: 1 } } } }, diags);
  assert.ok(diags.some((d) => d.message.includes("unknown option: bogus")));
  resetToolOptionsSchemas();
});
