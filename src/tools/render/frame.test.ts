import { test } from "node:test";
import assert from "node:assert/strict";
import { collapse, headerLine, bodyLines, intentLine, BULLET, CONNECTOR, INTENT } from "./frame.ts";

test("intentLine renders the reason under the header with the intent glyph", () => {
  assert.equal(intentLine("check the clamp"), `  ${INTENT} check the clamp`);
});

test("headerLine prefixes the bullet glyph", () => {
  assert.equal(headerLine("Read(foo.ts)"), `${BULLET} Read(foo.ts)`);
});

test("collapse head keeps the first N lines and counts the rest", () => {
  const lines = ["a", "b", "c", "d", "e"];
  const r = collapse(lines, 2, { tail: false });
  assert.deepEqual(r.shown, ["a", "b"]);
  assert.equal(r.hidden, 3);
  assert.equal(r.atTail, false);
});

test("collapse tail keeps the last N lines and counts the rest", () => {
  const lines = ["a", "b", "c", "d", "e"];
  const r = collapse(lines, 2, { tail: true });
  assert.deepEqual(r.shown, ["d", "e"]);
  assert.equal(r.hidden, 3);
  assert.equal(r.atTail, true);
});

test("collapse returns everything when within the cap", () => {
  const lines = ["a", "b"];
  const r = collapse(lines, 5, { tail: false });
  assert.deepEqual(r.shown, ["a", "b"]);
  assert.equal(r.hidden, 0);
});

test("collapse with expanded=true shows everything regardless of cap", () => {
  const lines = ["a", "b", "c"];
  const r = collapse(lines, 1, { tail: false, expanded: true });
  assert.deepEqual(r.shown, ["a", "b", "c"]);
  assert.equal(r.hidden, 0);
});

test("bodyLines renders the connector summary then indented body", () => {
  const out = bodyLines({ summary: "Read 3 lines", lines: ["x", "y", "z"], collapsedLines: 10 });
  assert.equal(out[0], `  ${CONNECTOR}  Read 3 lines`);
  assert.deepEqual(out.slice(1), ["     x", "     y", "     z"]);
});

test("bodyLines collapses head and appends the +N hint after the shown lines", () => {
  const out = bodyLines({
    summary: "Read 5 lines",
    lines: ["a", "b", "c", "d", "e"],
    collapsedLines: 2,
    expandHint: "ctrl+r to expand",
  });
  assert.equal(out[0], `  ${CONNECTOR}  Read 5 lines`);
  assert.deepEqual(out.slice(1, 3), ["     a", "     b"]);
  assert.equal(out[3], "     … +3 lines (ctrl+r to expand)");
  assert.equal(out.length, 4);
});

test("bodyLines collapses tail with the +N hint before the shown lines", () => {
  const out = bodyLines({
    summary: "exit 0",
    lines: ["a", "b", "c", "d", "e"],
    collapsedLines: 2,
    tail: true,
    expandHint: "ctrl+r to expand",
  });
  assert.equal(out[0], `  ${CONNECTOR}  exit 0`);
  assert.equal(out[1], "     … +3 lines (ctrl+r to expand)");
  assert.deepEqual(out.slice(2), ["     d", "     e"]);
});

test("bodyLines with only a summary emits a single line", () => {
  const out = bodyLines({ summary: "sent 6 bytes" });
  assert.deepEqual(out, [`  ${CONNECTOR}  sent 6 bytes`]);
});
