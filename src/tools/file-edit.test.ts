import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileEditTool } from "./file-edit.ts";
import { defaultConfig } from "../config/index.ts";

function setup() {
  const cwd = mkdtempSync(join(tmpdir(), "wk-edit-"));
  writeFileSync(join(cwd, "a.txt"), "alpha\nbeta\n");
  writeFileSync(join(cwd, "b.txt"), "one\ntwo\n");
  return cwd;
}

test("applies multiple edits across files", async () => {
  const cwd = setup();
  const tool = createFileEditTool(cwd, defaultConfig());
  await tool.execute("id", { reason: "rename", edits: [
    { path: "a.txt", oldText: "alpha", newText: "ALPHA" },
    { path: "b.txt", oldText: "two", newText: "TWO" },
  ] } as any, undefined, undefined, { cwd } as any);
  assert.equal(readFileSync(join(cwd, "a.txt"), "utf8"), "ALPHA\nbeta\n");
  assert.equal(readFileSync(join(cwd, "b.txt"), "utf8"), "one\nTWO\n");
  rmSync(cwd, { recursive: true, force: true });
});

test("rolls back all files if any edit fails preflight (oldText not unique/found)", async () => {
  const cwd = setup();
  const tool = createFileEditTool(cwd, defaultConfig());
  await assert.rejects(
    tool.execute("id", { reason: "x", edits: [
      { path: "a.txt", oldText: "alpha", newText: "ALPHA" },
      { path: "b.txt", oldText: "MISSING", newText: "Y" },
    ] } as any, undefined, undefined, { cwd } as any),
  );
  assert.equal(readFileSync(join(cwd, "a.txt"), "utf8"), "alpha\nbeta\n");
  rmSync(cwd, { recursive: true, force: true });
});

test("throws when oldText occurs more than once", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-edit-"));
  writeFileSync(join(cwd, "d.txt"), "x\nx\n");
  const tool = createFileEditTool(cwd, defaultConfig());
  await assert.rejects(
    tool.execute("id", { reason: "x", edits: [{ path: "d.txt", oldText: "x", newText: "y" }] } as any, undefined, undefined, { cwd } as any),
  );
  rmSync(cwd, { recursive: true, force: true });
});

test("multiple edits to the SAME file apply sequentially (each matched against the prior result)", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-edit-"));
  writeFileSync(join(cwd, "c.txt"), "alpha beta gamma\n");
  const tool = createFileEditTool(cwd, defaultConfig());
  await tool.execute("id", { reason: "seq", edits: [
    { path: "c.txt", oldText: "alpha", newText: "A" },
    { path: "c.txt", oldText: "gamma", newText: "G" },
  ] } as any, undefined, undefined, { cwd } as any);
  assert.equal(readFileSync(join(cwd, "c.txt"), "utf8"), "A beta G\n");
  rmSync(cwd, { recursive: true, force: true });
});
