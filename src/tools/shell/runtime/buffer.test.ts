import { test } from "node:test";
import assert from "node:assert/strict";
import { RingBuffer } from "./buffer.ts";

test("RingBuffer keeps head+tail under cap, marks truncation", () => {
  const b = new RingBuffer(10);
  b.push(Buffer.from("abcdefghij")); // exactly 10
  assert.equal(b.text(), "abcdefghij");
  assert.ok(!b.truncated);
  b.push(Buffer.from("KLMNOP"));
  assert.ok(b.truncated);
  const t = b.text();
  assert.ok(t.startsWith("abcde")); // head retained
  assert.ok(t.endsWith("KLMNOP"));  // tail retained
  assert.ok(t.length <= 10 + 64);   // cap (plus elision marker allowance)
});
