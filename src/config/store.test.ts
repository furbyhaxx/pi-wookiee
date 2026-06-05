import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConfigStore } from "./store.ts";

test("ConfigStore loads, exposes config + diagnostics, and reloads", async () => {
  const root = mkdtempSync(join(tmpdir(), "wookiee-store-"));
  const agentDir = join(root, "agent");
  const cwd = join(root, "project");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  const file = join(cwd, ".pi", "settings.yaml");
  writeFileSync(file, `tools:\n  read:\n    display: collapsed\n`);

  const store = createConfigStore({ PI_CODING_AGENT_DIR: agentDir });
  await store.load(cwd);
  assert.equal(store.get().tools.read.display, "collapsed");
  assert.deepEqual(store.getDiagnostics(), []);

  writeFileSync(file, `tools:\n  read:\n    display: expanded\n`);
  await store.reload();
  assert.equal(store.get().tools.read.display, "expanded");

  rmSync(root, { recursive: true, force: true });
});

test("get() before load() returns defaults", () => {
  const store = createConfigStore({});
  assert.equal(store.get().tools.read.matcher_param, "path");
  assert.equal(store.get().tools.shell.matcher_param, "command");
  assert.equal(store.get().permissions.llm_judge.enabled, false);
});
