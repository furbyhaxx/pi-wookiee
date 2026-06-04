import { test } from "node:test";
import assert from "node:assert/strict";
import { humanSize, readSummary, writeSummary, editSummary, shellSummary, findSummary, grepSummary, countGrepMatches } from "./summaries.ts";

test("humanSize formats bytes, KB and MB", () => {
  assert.equal(humanSize(512), "512 B");
  assert.equal(humanSize(1900), "1.9 KB");
  assert.equal(humanSize(5 * 1024 * 1024), "5.0 MB");
});

test("readSummary describes a text file with line and byte counts", () => {
  assert.equal(readSummary({ kind: "file", lines: 58, bytes: 1900 }), "Read 58 lines (1.9 KB)");
});

test("readSummary describes a directory listing", () => {
  assert.equal(readSummary({ kind: "dir", entries: 18 }), "Listed 18 entries");
});

test("readSummary describes a scaled image", () => {
  assert.equal(readSummary({ kind: "image", scaled: "4000×3000 → 2000×1500" }), "Image 4000×3000 → 2000×1500");
});

test("writeSummary reports lines and size", () => {
  assert.equal(writeSummary({ lines: 2125, bytes: 86016 }), "Wrote 2125 lines (84.0 KB)");
});

test("editSummary pluralizes and shows added/removed", () => {
  assert.equal(editSummary({ files: 1, added: 4, removed: 1 }), "Updated 1 file · +4 −1");
  assert.equal(editSummary({ files: 3, added: 21, removed: 0 }), "Updated 3 files · +21 −0");
});

test("shellSummary reports exit code, line count and duration", () => {
  assert.equal(shellSummary({ exitCode: 0, lines: 18, durationMs: 240 }), "exit 0 · 18 lines · 240ms");
});

test("shellSummary reports a timeout", () => {
  assert.equal(shellSummary({ timedOut: true, lines: 312, durationMs: 120000 }), "timed out · killed · 312 lines");
});

test("shellSummary singularizes a single line", () => {
  assert.equal(shellSummary({ exitCode: 1, lines: 1, durationMs: 12 }), "exit 1 · 1 line · 12ms");
});

test("findSummary counts files (or says none)", () => {
  assert.equal(findSummary(12), "Found 12 files");
  assert.equal(findSummary(1), "Found 1 file");
  assert.equal(findSummary(0), "No files found");
});

test("grepSummary pluralizes matches with the -es suffix", () => {
  assert.equal(grepSummary(3), "Found 3 matches");
  assert.equal(grepSummary(1), "Found 1 match");
  assert.equal(grepSummary(0), "No matches");
});

test("countGrepMatches counts file:line: prefixed lines, ignoring notices and context", () => {
  const text = "src/a.ts:10: foo\nsrc/a.ts:11- context\nsrc/b.ts:3: bar\n\n[Truncated: 100 results limit]";
  assert.equal(countGrepMatches(text), 2);
});
