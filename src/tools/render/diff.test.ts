import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDiffText } from "./diff.ts";

test("single-line replacement trims common context and numbers both sides", () => {
  const r = buildDiffText("a\nb\nc", "a\nB\nc");
  assert.equal(r.removed, 1);
  assert.equal(r.added, 1);
  assert.deepEqual(r.text.split("\n"), ["-2 b", "+2 B"]);
});

test("insertion records added lines only", () => {
  const r = buildDiffText("a\nc", "a\nb\nc");
  assert.equal(r.removed, 0);
  assert.equal(r.added, 1);
  assert.deepEqual(r.text.split("\n"), ["+2 b"]);
});

test("deletion records removed lines only", () => {
  const r = buildDiffText("a\nb\nc", "a\nc");
  assert.equal(r.removed, 1);
  assert.equal(r.added, 0);
  assert.deepEqual(r.text.split("\n"), ["-2 b"]);
});

test("identical content yields an empty diff", () => {
  const r = buildDiffText("a\nb", "a\nb");
  assert.equal(r.added, 0);
  assert.equal(r.removed, 0);
  assert.equal(r.text, "");
});

test("line numbers are right-aligned to the widest line number", () => {
  const old = Array.from({ length: 12 }, (_, i) => `l${i + 1}`).join("\n");
  const next = old.replace("l10", "L10");
  const r = buildDiffText(old, next);
  // widest number is 12 → width 2, so line 10 renders as "10" (already width 2)
  assert.deepEqual(r.text.split("\n"), ["-10 l10", "+10 L10"]);
});

test("emitted lines parse under renderDiff's grammar", () => {
  const r = buildDiffText("a\nb\nc", "a\nB\nc");
  const grammar = /^([+-\s])(\s*\d*)\s(.*)$/;
  for (const line of r.text.split("\n")) {
    assert.ok(grammar.test(line), `line did not match: ${JSON.stringify(line)}`);
  }
});
