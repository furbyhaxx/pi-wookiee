import { test } from "node:test";
import assert from "node:assert/strict";
import { SessionStore } from "./store.ts";

test("SessionStore assigns ids and enforces the concurrency cap", () => {
  const store = new SessionStore();
  const a = store.create({ command: "sleep 1", cwd: process.cwd(), env: process.env, tty: false, kind: "background", maxConcurrent: 2 });
  const b = store.create({ command: "sleep 1", cwd: process.cwd(), env: process.env, tty: false, kind: "background", maxConcurrent: 2 });
  assert.notEqual(a.id, b.id);
  assert.throws(() => store.create({ command: "sleep 1", cwd: process.cwd(), env: process.env, tty: false, kind: "background", maxConcurrent: 2 }), /concurrent/i);
  store.get(a.id)!.kill("SIGKILL");
  store.get(b.id)!.kill("SIGKILL");
});
