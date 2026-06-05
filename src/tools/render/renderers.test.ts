import { test } from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { makeToolRenderers } from "./index.ts";
import { BULLET, CONNECTOR } from "./frame.ts";

const W = 200;
const callLines = (name: string, args: any) => makeToolRenderers(name, 10).renderCall(args, undefined, {}).render(W);
const resultLines = (name: string, cap: number, result: any, expanded = false) =>
  makeToolRenderers(name, cap).renderResult(result, { expanded }, undefined, {}).render(W);

test("rendered lines never exceed the terminal width (header)", () => {
  const longPath = "a/very/long/".repeat(30) + "file.ts";
  const lines = makeToolRenderers("file_read", 10).renderCall({ path: longPath }, undefined, {}).render(40);
  for (const l of lines) assert.ok(visibleWidth(l) <= 40, `header line too wide (${visibleWidth(l)}): ${JSON.stringify(l)}`);
});

test("rendered lines never exceed the terminal width (body)", () => {
  const wide = "x".repeat(500);
  const lines = makeToolRenderers("file_read", 10).renderResult(
    { content: [{ type: "text", text: `${wide}\n${wide}` }], details: { kind: "file" } },
    { expanded: false },
    undefined,
    {},
  ).render(40);
  for (const l of lines) assert.ok(visibleWidth(l) <= 40, `body line too wide (${visibleWidth(l)}): ${JSON.stringify(l)}`);
});

test("renderCall shows the reason as a dim intent line when enabled", () => {
  const lines = makeToolRenderers("file_read", 10, true).renderCall({ path: "a.ts", reason: "verify clamp" }, undefined, {}).render(200);
  assert.deepEqual(lines, [`${BULLET} Read(a.ts)`, "  ↳ verify clamp"]);
});

test("renderCall omits the intent line when show_reason is off", () => {
  const lines = makeToolRenderers("file_read", 10, false).renderCall({ path: "a.ts", reason: "verify clamp" }, undefined, {}).render(200);
  assert.deepEqual(lines, [`${BULLET} Read(a.ts)`]);
});

test("renderCall omits the intent line when no reason is present", () => {
  const lines = makeToolRenderers("file_read", 10, true).renderCall({ path: "a.ts" }, undefined, {}).render(200);
  assert.deepEqual(lines, [`${BULLET} Read(a.ts)`]);
});

test("file_read header shows the Read verb and path", () => {
  assert.deepEqual(callLines("file_read", { path: "src/foo.ts" }), [`${BULLET} Read(src/foo.ts)`]);
});

test("file_read result summarizes lines/bytes and adds a numbered gutter", () => {
  const lines = resultLines("file_read", 10, {
    content: [{ type: "text", text: "alpha\nbeta" }],
    details: { kind: "file", offset: 1 },
  });
  assert.equal(lines[0], `  ${CONNECTOR}  Read 2 lines (10 B)`);
  assert.deepEqual(lines.slice(1), ["     1  alpha", "     2  beta"]);
});

test("file_read collapses a long body with a +N hint", () => {
  const text = Array.from({ length: 5 }, (_, i) => `line${i + 1}`).join("\n");
  const lines = resultLines("file_read", 2, { content: [{ type: "text", text }], details: { kind: "file" } });
  assert.match(lines.at(-1)!, /… \+3 lines/);
  assert.equal(lines.length, 4); // summary + 2 body + hint
});

test("file_edit header shows Update and the first file", () => {
  assert.deepEqual(callLines("file_edit", { edits: [{ path: "a.ts" }, { path: "b.ts" }] }), [`${BULLET} Update(a.ts +1 more)`]);
});

test("file_edit result shows the added/removed summary and a diff body", () => {
  const lines = resultLines("file_edit", 20, {
    content: [{ type: "text", text: "Edited 1 file(s), 1 edit(s)." }],
    details: { fileCount: 1, added: 1, removed: 1, diff: "-2 old\n+2 new" },
  });
  assert.equal(lines[0], `  ${CONNECTOR}  Updated 1 file · +1 −1`);
  assert.equal(lines.length, 3); // summary + 2 diff lines
});

test("shell oneshot summarizes exit/lines/duration and drops the 'exit N' prefix from the body", () => {
  const lines = resultLines("shell", 10, {
    content: [{ type: "text", text: "exit 0\nhello\nworld" }],
    details: { exitCode: 0, durationMs: 12, lines: 2 },
  });
  assert.equal(lines[0], `  ${CONNECTOR}  exit 0 · 2 lines · 12ms`);
  assert.deepEqual(lines.slice(1), ["     hello", "     world"]);
});

test("shell header flattens multiline commands into one physical TUI line", () => {
  const lines = callLines("shell", {
    command: "set -euo pipefail\nfor root in /Projects/a /Projects/b; do echo $root; done",
    type: "oneshot",
  });
  assert.equal(lines.length, 1);
  assert.match(lines[0], / ↵ /);
  assert.ok(lines.every((line) => !/[\r\n]/.test(line)), JSON.stringify(lines));
});

test("renderCall flattens multiline reason text", () => {
  const lines = makeToolRenderers("file_read", 10, true)
    .renderCall({ path: "a.ts", reason: "first line\nsecond line" }, undefined, {})
    .render(W);
  assert.deepEqual(lines, [`${BULLET} Read(a.ts)`, "  ↳ first line ↵ second line"]);
  assert.ok(lines.every((line) => !/[\r\n]/.test(line)), JSON.stringify(lines));
});

test("shell result strips terminal control characters from output rows", () => {
  const lines = resultLines("shell", 10, {
    content: [{ type: "text", text: "exit 0\nhello\r\n\u001b[2Jworld" }],
    details: { exitCode: 0, durationMs: 12, lines: 2 },
  });
  assert.deepEqual(lines.slice(1), ["     hello", "     world"]);
  assert.ok(lines.every((line) => !/[\r\n\u001b]/.test(line)), JSON.stringify(lines));
});

test("shells list flattens stored multiline commands", () => {
  const lines = resultLines("shells", 30, {
    content: [{ type: "text", text: "[]" }],
    details: { sessions: [{ id: 3, kind: "background", command: "npm run dev\necho later", running: true }] },
  });
  assert.equal(lines[1], "     ▶ 3  background  npm run dev ↵ echo later");
  assert.ok(lines.every((line) => !/[\r\n]/.test(line)), JSON.stringify(lines));
});

test("shell background start renders a task status, no body", () => {
  const lines = resultLines("shell", 10, {
    content: [{ type: "text", text: "[task 3] started (background). ..." }],
    details: { taskId: 3, kind: "background" },
  });
  assert.deepEqual(lines, [`  ${CONNECTOR}  ▶ Shell task 3 started`]);
});

test("shells list renders a session table", () => {
  const lines = resultLines("shells", 30, {
    content: [{ type: "text", text: "[]" }],
    details: { sessions: [{ id: 3, kind: "background", command: "npm run dev", running: true }] },
  });
  assert.equal(lines[0], `  ${CONNECTOR}  1 session`);
  assert.equal(lines[1], "     ▶ 3  background  npm run dev");
});

test("find header shows the Find verb with pattern and path", () => {
  assert.deepEqual(callLines("find", { pattern: "**/*.ts", path: "src" }), [`${BULLET} Find(**/*.ts in src)`]);
});

test("find result summarizes the file count and lists paths", () => {
  const lines = resultLines("find", 20, { content: [{ type: "text", text: "src/a.ts\nsrc/b.ts" }], details: {} });
  assert.equal(lines[0], `  ${CONNECTOR}  Found 2 files`);
  assert.deepEqual(lines.slice(1), ["     src/a.ts", "     src/b.ts"]);
});

test("find result reports no files for the empty sentinel", () => {
  const lines = resultLines("find", 20, { content: [{ type: "text", text: "No files found matching pattern" }], details: {} });
  assert.deepEqual(lines, [`  ${CONNECTOR}  No files found`]);
});

test("grep result counts matches and lists them", () => {
  const lines = resultLines("grep", 20, {
    content: [{ type: "text", text: "src/a.ts:10: foo\nsrc/b.ts:3: foobar" }],
    details: {},
  });
  assert.equal(lines[0], `  ${CONNECTOR}  Found 2 matches`);
  assert.deepEqual(lines.slice(1), ["     src/a.ts:10: foo", "     src/b.ts:3: foobar"]);
});

test("shell_write reports the byte count", () => {
  const lines = resultLines("shell_write", 0, { content: [{ type: "text", text: "sent" }], details: { ok: true, bytes: 6 } });
  assert.deepEqual(lines, [`  ${CONNECTOR}  sent 6 bytes`]);
});
