import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFindTool, createGrepTool } from "./search.ts";
import { defaultConfig } from "../config/index.ts";

test("find returns matching files", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-find-"));
  writeFileSync(join(cwd, "a.ts"), "x");
  writeFileSync(join(cwd, "b.js"), "y");
  const tool = createFindTool(cwd, defaultConfig());
  const res = await tool.execute("id", { pattern: "**/*.ts", reason: "find ts" } as any, undefined, undefined, { cwd } as any);
  const text = res.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /a\.ts/);
  rmSync(cwd, { recursive: true, force: true });
});

test("grep finds content matches", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-grep-"));
  writeFileSync(join(cwd, "f.txt"), "needle here\nother\n");
  const tool = createGrepTool(cwd, defaultConfig());
  const res = await tool.execute("id", { pattern: "needle", reason: "search" } as any, undefined, undefined, { cwd } as any);
  const text = res.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /needle/);
  rmSync(cwd, { recursive: true, force: true });
});
