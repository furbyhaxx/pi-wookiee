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

test("display_options.collapsed_lines is parsed into a number", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig({ tools: { read: { display_options: { collapsed_lines: 5 } } } }, diags);
  assert.equal(cfg.tools.read.display_options?.collapsed_lines, 5);
  assert.equal(diags.length, 0);
});

test("partial governed tool config preserves matcher defaults", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig({ tools: { read: { display: "expanded" }, file_read: { display: "collapsed" } } }, diags);
  assert.equal(cfg.tools.read.matcher_param, "path");
  assert.equal(cfg.tools.read.path_matcher_param, "path");
  assert.equal(cfg.tools.file_read.matcher_param, "path");
  assert.equal(cfg.tools.file_read.path_matcher_param, "path");
  assert.equal(cfg.tools.read.display, "expanded");
  assert.equal(diags.length, 0);
});

test("non-number collapsed_lines warns and is ignored", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig({ tools: { read: { display_options: { collapsed_lines: "lots" } } } }, diags);
  assert.equal(cfg.tools.read.display_options?.collapsed_lines, undefined);
  assert.ok(diags.some((d) => d.path === "tools.read.display_options.collapsed_lines"));
});

test("display_options.show_reason is parsed as a boolean", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig({ tools: { read: { display_options: { show_reason: false } } } }, diags);
  assert.equal(cfg.tools.read.display_options?.show_reason, false);
  assert.equal(diags.length, 0);
});

test("non-boolean show_reason warns and is ignored", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig({ tools: { read: { display_options: { show_reason: "yes" } } } }, diags);
  assert.equal(cfg.tools.read.display_options?.show_reason, undefined);
  assert.ok(diags.some((d) => d.path === "tools.read.display_options.show_reason"));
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

test("fail-open: every non-exact decision value is dropped", () => {
  const probes = ["alloww", "ALLOW", " allow", true, 1, null, {}, ["allow"]];
  for (const decision of probes) {
    const diags: Diagnostic[] = [];
    const cfg = validateConfig(
      { permissions: { rules: { paths: [["p", decision as any]] } } },
      diags,
    );
    assert.deepEqual(cfg.permissions.rules.paths, [], `decision ${JSON.stringify(decision)} must be dropped`);
    assert.ok(diags.length >= 1);
  }
});

test("fail-open: non-string patterns are dropped", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig(
    { permissions: { rules: { paths: [[42 as any, "allow"], [null as any, "allow"]] } } },
    diags,
  );
  assert.deepEqual(cfg.permissions.rules.paths, []);
});

test("asBool does not truthy-coerce string 'false' or 'true'", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig({ tools: { read: { enabled: "false" as any } } }, diags);
  assert.equal(cfg.tools.read.enabled, true); // falls back to default, not coerced from "false"
  assert.ok(diags.some((d) => d.path === "tools.read.enabled"));
});

test("non-array rule category warns and recovers (no throw)", () => {
  const diags: Diagnostic[] = [];
  const cfg = validateConfig({ permissions: { rules: { paths: null as any } } }, diags);
  assert.deepEqual(cfg.permissions.rules.paths, []); // default preserved
  assert.ok(diags.some((d) => d.path === "permissions.rules.paths"));
});

test("validated options is a clone, not an alias of input", () => {
  const diags: Diagnostic[] = [];
  const input = { tools: { read: { options: { limit: { max_lines: 1 } } } } };
  const cfg = validateConfig(input, diags);
  (input.tools.read.options.limit as any).max_lines = 999;
  assert.equal((cfg.tools.read.options.limit as any).max_lines, 1);
});
