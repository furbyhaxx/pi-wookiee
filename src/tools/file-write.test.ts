import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileWriteTool } from "./file-write.ts";
import { defaultConfig } from "../config/index.ts";

test("file_write writes content (reason stripped), creating the file", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-write-"));
  const tool = createFileWriteTool(cwd, defaultConfig());
  await tool.execute("id", { path: "out/x.txt", content: "hello", reason: "create" } as any, undefined, undefined, { cwd } as any);
  const f = join(cwd, "out/x.txt");
  assert.ok(existsSync(f));
  assert.equal(readFileSync(f, "utf8"), "hello");
  rmSync(cwd, { recursive: true, force: true });
});
