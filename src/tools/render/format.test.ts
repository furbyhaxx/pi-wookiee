import { test } from "node:test";
import assert from "node:assert/strict";
import { gutter, sessionsTable } from "./format.ts";

test("gutter right-aligns line numbers from the given start", () => {
  const out = gutter(["alpha", "beta"], 9);
  assert.deepEqual(out, [" 9  alpha", "10  beta"]);
});

test("gutter starts at 1 by default", () => {
  const out = gutter(["x"]);
  assert.deepEqual(out, ["1  x"]);
});

test("sessionsTable renders one aligned row per session with a status glyph", () => {
  const rows = sessionsTable([
    { id: 3, kind: "background", command: "npm run dev", running: true },
    { id: 5, kind: "background", command: "pytest -q", running: false },
  ]);
  assert.equal(rows[0], "▶ 3  background  npm run dev");
  assert.equal(rows[1], "✓ 5  background  pytest -q");
});

test("sessionsTable returns an empty array for no sessions", () => {
  assert.deepEqual(sessionsTable([]), []);
});
