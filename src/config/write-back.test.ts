import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendPermissionRule } from "./write-back.ts";

test("appends a rule preserving comments and existing rules", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wookiee-wb-"));
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  const file = join(cwd, ".pi", "settings.yaml");
  writeFileSync(
    file,
    `# my permissions
permissions:
  rules:
    shell:
      "rm *": ask        # keep me
`,
  );

  await appendPermissionRule({ cwd, category: "shell", pattern: "git push", decision: "allow" });

  const text = readFileSync(file, "utf8");
  assert.match(text, /# my permissions/);
  assert.match(text, /# keep me/);
  assert.match(text, /"rm \*": ask/);
  assert.match(text, /git push: allow/);

  rmSync(cwd, { recursive: true, force: true });
});

test("creates .pi/settings.yaml (with header) when missing", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wookiee-wb-"));
  await appendPermissionRule({ cwd, category: "paths", pattern: "./build/**", decision: "allow" });
  const file = join(cwd, ".pi", "settings.yaml");
  assert.ok(existsSync(file));
  const text = readFileSync(file, "utf8");
  assert.match(text, /paths:/);
  assert.match(text, /\.\/build\/\*\*: allow/);
  rmSync(cwd, { recursive: true, force: true });
});

test("is idempotent: identical pattern->decision is not duplicated", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wookiee-wb-"));
  await appendPermissionRule({ cwd, category: "shell", pattern: "ls *", decision: "allow" });
  await appendPermissionRule({ cwd, category: "shell", pattern: "ls *", decision: "allow" });
  const text = readFileSync(join(cwd, ".pi", "settings.yaml"), "utf8");
  const occurrences = text.split("\n").filter((l) => l.includes("ls *")).length;
  assert.equal(occurrences, 1);
  rmSync(cwd, { recursive: true, force: true });
});

test("re-granting a pattern with a different decision updates in place (no duplicate)", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wookiee-wb-"));
  await appendPermissionRule({ cwd, category: "shell", pattern: "rm *", decision: "ask" });
  await appendPermissionRule({ cwd, category: "shell", pattern: "rm *", decision: "allow" });
  const text = readFileSync(join(cwd, ".pi", "settings.yaml"), "utf8");
  const lines = text.split("\n").filter((l) => l.includes("rm *"));
  assert.equal(lines.length, 1, "pattern must appear exactly once");
  assert.match(lines[0], /rm \*.*:\s*allow/, "decision must be updated to the latest grant");
  rmSync(cwd, { recursive: true, force: true });
});
