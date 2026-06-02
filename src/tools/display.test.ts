import { test } from "node:test";
import assert from "node:assert/strict";
import { makeRenderCall, makeRenderResult } from "./display.ts";

const theme = {} as any;
const ctx = {} as any;

test("renderCall renders the formater template into lines", () => {
  const rc = makeRenderCall({ tool: "file_read", matcherParam: "path", formater: "{{tool.name}}({{match.param.name}}={{match.param.value}})\n ⎿ {{tool.param.reason.value}}", display: "collapsed" });
  const comp = rc({ path: "/tmp/x", reason: "checking" }, theme, ctx);
  assert.deepEqual(comp.render(80), ["file_read(path=/tmp/x)", " ⎿ checking"]);
});

test("renderCall falls back to a default template when none configured", () => {
  const rc = makeRenderCall({ tool: "find", matcherParam: "pattern", display: "collapsed" });
  const comp = rc({ pattern: "**/*.ts", reason: "r" }, theme, ctx);
  const out = comp.render(80).join("\n");
  assert.match(out, /find/);
  assert.match(out, /\*\*\/\*\.ts/);
});

test("renderResult collapsed shows only the first line; expanded shows all", () => {
  const result = { content: [{ type: "text", text: "line1\nline2\nline3" }], details: {} } as any;
  const collapsed = makeRenderResult({ tool: "t", matcherParam: "x", display: "collapsed" });
  assert.deepEqual(collapsed(result, { expanded: false, isPartial: false }, theme, ctx).render(80), ["line1"]);
  // explicit expand via options overrides collapsed config
  assert.deepEqual(collapsed(result, { expanded: true, isPartial: false }, theme, ctx).render(80), ["line1", "line2", "line3"]);
  // expanded config shows all
  const expanded = makeRenderResult({ tool: "t", matcherParam: "x", display: "expanded" });
  assert.deepEqual(expanded(result, { expanded: false, isPartial: false }, theme, ctx).render(80), ["line1", "line2", "line3"]);
});

test("renderResult summarizes image content", () => {
  const result = { content: [{ type: "image", data: "AAAA", mimeType: "image/png" }], details: {} } as any;
  const rr = makeRenderResult({ tool: "file_read", matcherParam: "path", display: "collapsed" });
  const out = rr(result, { expanded: false, isPartial: false }, theme, ctx).render(80).join("\n");
  assert.match(out, /image\/png/);
});
