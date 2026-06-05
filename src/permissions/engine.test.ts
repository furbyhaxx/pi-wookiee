import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateRules, decide } from "./engine.ts";
import { defaultConfig } from "../config/index.ts";
import type { WookieeConfig } from "../config/index.ts";

function cfg(mut: (c: WookieeConfig) => void): WookieeConfig {
  const c = defaultConfig();
  mut(c);
  return c;
}

const readTool = (c: WookieeConfig) => {
  c.tools.file_read = {
    enabled: true, read_only: true, matcher_param: "path", path_matcher_param: "path",
    display: "collapsed", options: {},
  };
};
const shellTool = (c: WookieeConfig) => {
  c.tools.shell = { enabled: true, read_only: false, matcher_param: "command", path_matcher_param: "command", display: "collapsed", options: {} };
};

test("relative './**' pattern matches files under cwd (pattern anchored to cwd)", () => {
  const c = cfg((x) => { readTool(x); x.permissions.rules.paths = [["./**", "allow"]]; });
  const ev = evaluateRules({ tool: "file_read", params: { path: "src/a.ts" }, cwd: "/proj" }, c);
  assert.equal(ev.decision, "allow");
  // a file outside cwd is NOT matched by './**'
  const ev2 = evaluateRules({ tool: "file_read", params: { path: "/etc/passwd" }, cwd: "/proj" }, c);
  assert.equal(ev2.decision, "ask");
});

test("'~/.env' deny matches the real home .env; bare '**/.env' still matches anywhere", async () => {
  const home = (await import("node:os")).homedir();
  const c = cfg((x) => { readTool(x); x.permissions.rules.paths = [["~/**", "allow"], ["~/.env", "deny"]]; });
  const ev = evaluateRules({ tool: "file_read", params: { path: `${home}/.env` }, cwd: "/proj" }, c);
  assert.equal(ev.decision, "deny");
  const c2 = cfg((x) => { readTool(x); x.permissions.rules.paths = [["**/.env", "deny"]]; });
  const ev2 = evaluateRules({ tool: "file_read", params: { path: `${home}/.env` }, cwd: "/proj" }, c2);
  assert.equal(ev2.decision, "deny");
});

test("explicit path deny wins via most-restrictive", () => {
  const c = cfg((x) => { readTool(x); x.permissions.rules.paths = [["/repo/**", "allow"], ["**/.env", "deny"]]; });
  const ev = evaluateRules({ tool: "file_read", params: { path: "/repo/.env" }, cwd: "/repo" }, c);
  assert.equal(ev.decision, "deny");
});

test("no matching rule defaults to ask", () => {
  const c = cfg(readTool);
  const ev = evaluateRules({ tool: "file_read", params: { path: "/outside/x" }, cwd: "/repo" }, c);
  assert.equal(ev.decision, "ask");
});

test("shell danger set denies rm -rf / even inside a compound command", () => {
  const c = cfg(shellTool);
  const ev = evaluateRules({ tool: "shell", params: { command: "echo hi && rm -rf /" }, cwd: "/" }, c);
  assert.equal(ev.decision, "deny");
});

test("shell does NOT treat its command string as a path (echo hi with ./** allow stays ask)", () => {
  // regression: shell path_matcher_param=command must not match the whole command
  // against path rules; only real path tokens are extracted.
  const c = cfg((x) => { shellTool(x); x.permissions.rules.paths = [["./**", "allow"]]; });
  const ev = evaluateRules({ tool: "shell", params: { command: "echo hi" }, cwd: "/proj" }, c);
  assert.equal(ev.decision, "ask");
  // but a real path token IN the command is still caught by path rules:
  const c2 = cfg((x) => { shellTool(x); x.permissions.rules.paths = [["**/.secret", "deny"]]; });
  const ev2 = evaluateRules({ tool: "shell", params: { command: "cat ./dir/.secret" }, cwd: "/proj" }, c2);
  assert.equal(ev2.decision, "deny");
});

test("shell danger denies a fork bomb (full-command match survives splitting)", () => {
  const c = cfg(shellTool);
  const ev = evaluateRules({ tool: "shell", params: { command: ":(){ :|:& };:" }, cwd: "/" }, c);
  assert.equal(ev.decision, "deny");
});

test("decide: explicit allow short-circuits (no judge, no prompt)", async () => {
  const c = cfg((x) => { readTool(x); x.permissions.rules.paths = [["/**", "allow"]]; });
  let judged = false, prompted = false;
  const out = await decide({ tool: "file_read", params: { path: "/a" }, cwd: "/" }, c, {
    grants: { has: () => false, add: () => {} },
    judge: async () => { judged = true; return { action: "suggest", reason: "" }; },
    prompt: async () => { prompted = true; return { kind: "deny" }; },
    hasUI: true,
  });
  assert.equal(out.decision, "allow");
  assert.equal(out.source, "rule");
  assert.ok(!judged && !prompted);
});

test("decide: ask → judge allow auto-resolves", async () => {
  const c = cfg(readTool);
  const out = await decide({ tool: "file_read", params: { path: "/outside/a" }, cwd: "/repo" }, c, {
    grants: { has: () => false, add: () => {} },
    judge: async () => ({ action: "allow", reason: "fine" }),
    prompt: async () => { throw new Error("should not prompt"); },
    hasUI: true,
  });
  assert.equal(out.decision, "allow");
  assert.equal(out.source, "judge");
});

test("decide: ask → judge suggest → user prompt (allow once records grant)", async () => {
  const c = cfg(readTool);
  const added: string[] = [];
  const out = await decide({ tool: "file_read", params: { path: "/outside/a" }, cwd: "/repo" }, c, {
    grants: { has: () => false, add: (k) => added.push(k) },
    judge: async () => ({ action: "suggest", suggestion: "allow", reason: "maybe" }),
    prompt: async () => ({ kind: "allow-once" }),
    hasUI: true,
  });
  assert.equal(out.decision, "allow");
  assert.equal(out.source, "user");
  assert.equal(added.length, 1);
});

test("decide: existing allow-once grant short-circuits the prompt", async () => {
  const c = cfg(readTool);
  const out = await decide({ tool: "file_read", params: { path: "/outside/a" }, cwd: "/repo" }, c, {
    grants: { has: () => true, add: () => {} },
    judge: async () => { throw new Error("should not judge"); },
    prompt: async () => { throw new Error("should not prompt"); },
    hasUI: true,
  });
  assert.equal(out.decision, "allow");
  assert.equal(out.source, "grant");
});

test("decide: no UI + judge suggest → deny with reason", async () => {
  const c = cfg(readTool);
  const out = await decide({ tool: "file_read", params: { path: "/outside/a" }, cwd: "/repo" }, c, {
    grants: { has: () => false, add: () => {} },
    judge: async () => ({ action: "suggest", reason: "unsure" }),
    prompt: async () => { throw new Error("no ui"); },
    hasUI: false,
  });
  assert.equal(out.decision, "deny");
  assert.equal(out.source, "no-ui");
});

test("decide: disabled tool is denied", async () => {
  const c = cfg((x) => { readTool(x); x.tools.file_read.enabled = false; });
  const out = await decide({ tool: "file_read", params: { path: "/a" }, cwd: "/" }, c, {
    grants: { has: () => false, add: () => {} }, judge: async () => ({ action: "allow", reason: "" }),
    prompt: async () => ({ kind: "deny" }), hasUI: true,
  });
  assert.equal(out.decision, "deny");
  assert.equal(out.source, "disabled");
});

test("decide: allow-always records a grant and calls onAllowAlways with (category, pattern)", async () => {
  const c = cfg((x) => {
    x.tools.shell = { enabled: true, read_only: false, matcher_param: "command", path_matcher_param: null, display: "collapsed", options: {} };
  });
  const added: string[] = [];
  const always: Array<[string, string]> = [];
  const out = await decide({ tool: "shell", params: { command: "git push origin main" }, cwd: "/" }, c, {
    grants: { has: () => false, add: (k) => added.push(k) },
    judge: async () => ({ action: "suggest", reason: "" }),
    prompt: async () => ({ kind: "allow-always", category: "shell", pattern: "git push *" }),
    hasUI: true,
    onAllowAlways: async (category, pattern) => { always.push([category, pattern]); },
  });
  assert.equal(out.decision, "allow");
  assert.equal(out.source, "user");
  assert.equal(added.length, 1);
  assert.deepEqual(always, [["shell", "git push *"]]);
});

test("decide: shell prompts use the first unresolved segment, not the whole command prefix", async () => {
  const c = cfg((x) => {
    shellTool(x);
    x.permissions.rules.shell = [["set -euo *", "allow"]];
  });
  const seen: string[] = [];
  const out = await decide({
    tool: "shell",
    params: { command: "set -euo pipefail\nssh host 'echo prod; echo dev'" },
    cwd: "/repo",
  }, c, {
    grants: { has: () => false, add: () => {} },
    judge: async () => ({ action: "suggest", reason: "" }),
    prompt: async (req) => {
      seen.push(String(req.params.command));
      return { kind: "allow-once" };
    },
    hasUI: true,
  });
  assert.equal(out.decision, "allow");
  assert.deepEqual(seen, ["ssh host 'echo prod; echo dev'"]);
});

test("decide: shell allow-always can satisfy later matching segments in the same command", async () => {
  const c = cfg(shellTool);
  const prompted: string[] = [];
  const out = await decide({
    tool: "shell",
    params: { command: "sudo -n pct exec 666001 -- sh -lc \"ip addr show\"; sudo -n pct exec 666002 -- sh -lc \"ip route show\"" },
    cwd: "/repo",
  }, c, {
    grants: { has: () => false, add: () => {} },
    judge: async () => ({ action: "suggest", reason: "" }),
    prompt: async (req) => {
      prompted.push(String(req.params.command));
      return { kind: "allow-always", category: "shell", pattern: "sudo -n pct exec *" };
    },
    hasUI: true,
    onAllowAlways: async (category, pattern) => {
      c.permissions.rules[category] = [...(c.permissions.rules[category] ?? []), [pattern, "allow"]];
    },
  });
  assert.equal(out.decision, "allow");
  assert.deepEqual(prompted, ['sudo -n pct exec 666001 -- sh -lc "ip addr show"']);
});
