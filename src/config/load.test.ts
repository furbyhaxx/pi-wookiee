import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { resolveConfigPaths, loadWookieeConfig } from "./load.ts";

test("resolveConfigPaths honors PI_CODING_AGENT_DIR then falls back to ~/.pi/agent", () => {
  const a = resolveConfigPaths("/work", { PI_CODING_AGENT_DIR: "/custom/agent" });
  assert.equal(a.globalPath, join("/custom/agent", "settings.yaml"));
  assert.equal(a.projectPath, join("/work", ".pi", "settings.yaml"));

  const b = resolveConfigPaths("/work", {});
  assert.equal(b.globalPath, join(homedir(), ".pi", "agent", "settings.yaml"));
});

test("loadWookieeConfig merges global + project with project winning and rules concatenated", async () => {
  const root = mkdtempSync(join(tmpdir(), "wookiee-"));
  const agentDir = join(root, "agent");
  const cwd = join(root, "project");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(join(cwd, ".pi"), { recursive: true });

  writeFileSync(
    join(agentDir, "settings.yaml"),
    `permissions:
  rules:
    paths:
      "~/**": allow
tools:
  read:
    display: collapsed
    options:
      limit:
        max_lines: 2000
`,
  );
  writeFileSync(
    join(cwd, ".pi", "settings.yaml"),
    `permissions:
  rules:
    paths:
      "./secrets/**": deny
tools:
  read:
    display: expanded
`,
  );

  const { config, sources, diagnostics } = await loadWookieeConfig(cwd, {
    PI_CODING_AGENT_DIR: agentDir,
  });

  assert.deepEqual(config.permissions.rules.paths, [
    ["~/**", "allow"],
    ["./secrets/**", "deny"],
  ]);
  assert.equal(config.tools.read.display, "expanded");
  assert.equal((config.tools.read.options.limit as any).max_lines, 2000);
  assert.ok(sources.global?.endsWith("settings.yaml"));
  assert.ok(sources.project?.endsWith("settings.yaml"));
  assert.equal(diagnostics.length, 0);

  rmSync(root, { recursive: true, force: true });
});

test("missing files load defaults with no error; unparseable YAML warns and skips that scope", async () => {
  const root = mkdtempSync(join(tmpdir(), "wookiee-"));
  const agentDir = join(root, "agent");
  const cwd = join(root, "project");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  writeFileSync(join(cwd, ".pi", "settings.yaml"), "permissions: [this: is: broken");

  const { config, sources, diagnostics } = await loadWookieeConfig(cwd, { PI_CODING_AGENT_DIR: agentDir });
  assert.deepEqual(config.permissions.rules.paths, [["./**", "allow"]]);
  assert.ok(diagnostics.some((d) => d.scope === "project" && /parse/i.test(d.message)));
  assert.ok(sources.project?.endsWith("settings.yaml"), "parse error: sources.project should be defined");

  rmSync(root, { recursive: true, force: true });
});

test("a present-but-unreadable settings file warns and is still counted in sources", async () => {
  const root = mkdtempSync(join(tmpdir(), "wookiee-"));
  const agentDir = join(root, "agent");
  const cwd = join(root, "project");
  mkdirSync(agentDir, { recursive: true });
  // Make the global settings.yaml a DIRECTORY -> readFile throws EISDIR (non-ENOENT)
  mkdirSync(join(agentDir, "settings.yaml"), { recursive: true });
  mkdirSync(join(cwd, ".pi"), { recursive: true });

  const { sources, diagnostics } = await loadWookieeConfig(cwd, { PI_CODING_AGENT_DIR: agentDir });
  assert.ok(diagnostics.some((d) => d.scope === "global" && /could not read/i.test(d.message)));
  assert.ok(sources.global?.endsWith("settings.yaml"), "unreadable file should still be in sources.global");

  rmSync(root, { recursive: true, force: true });
});
