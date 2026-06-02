import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isImagePath, scaleImage } from "./image.ts";
import { createFileReadTool } from "./file-read.ts";
import { defaultConfig } from "../config/index.ts";

test("isImagePath detects image extensions", () => {
  assert.ok(isImagePath("/a/b.png"));
  assert.ok(isImagePath("photo.JPEG"));
  assert.ok(!isImagePath("/a/b.txt"));
});

test("file_read returns a directory listing when path is a dir", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-read-"));
  mkdirSync(join(cwd, "sub"));
  writeFileSync(join(cwd, "a.txt"), "hi");
  const tool = createFileReadTool(cwd, defaultConfig());
  const res = await tool.execute("id1", { path: ".", reason: "list" } as any, undefined, undefined, { cwd } as any);
  const text = res.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /a\.txt/);
  assert.match(text, /sub/);
  rmSync(cwd, { recursive: true, force: true });
});

test("file_read returns text content for a text file", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "wk-read-"));
  writeFileSync(join(cwd, "f.txt"), "line1\nline2\n");
  const tool = createFileReadTool(cwd, defaultConfig());
  const res = await tool.execute("id2", { path: "f.txt", reason: "read" } as any, undefined, undefined, { cwd } as any);
  const text = res.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /line1/);
  rmSync(cwd, { recursive: true, force: true });
});

test("scaleImage returns base64 + mimeType (no upscale for small images)", async () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const out = await scaleImage(png, ".png", "2000x2000");
  assert.equal(out.mimeType, "image/png");
  assert.equal(out.scaled, false);
  assert.ok(out.data.length > 0);
});
