import { test } from "node:test";
import assert from "node:assert/strict";
import { MonitorStream } from "./monitor.ts";

test("MonitorStream extracts complete lines, buffering partial lines across feeds", () => {
  const s = new MonitorStream();
  assert.deepEqual(s.feed("a\nb\n"), ["a", "b"]);
  assert.deepEqual(s.feed("partial"), []);
  assert.deepEqual(s.feed("-more\nc\n"), ["partial-more", "c"]);
  assert.deepEqual(s.feed(Buffer.from("d\n")), ["d"]);
});

test("MonitorStream skips empty lines", () => {
  const s = new MonitorStream();
  assert.deepEqual(s.feed("\n\nx\n"), ["x"]);
});

test("MonitorStream sets flooded once the line count exceeds the limit", () => {
  const s = new MonitorStream(3);
  s.feed("1\n2\n3\n");
  assert.equal(s.flooded, false);
  s.feed("4\n5\n");
  assert.equal(s.flooded, true);
});
