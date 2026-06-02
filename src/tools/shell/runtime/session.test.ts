import { test } from "node:test";
import assert from "node:assert/strict";
import { ExecSession } from "./session.ts";

test("ExecSession captures output and exit code of a quick command", async () => {
  const s = new ExecSession(1, { command: "echo hello", cwd: process.cwd(), env: process.env, tty: false });
  s.start();
  const code = await s.waitForExit(5000);
  assert.equal(code, 0);
  assert.match(s.outputText(), /hello/);
});

test("ExecSession reports running then not running", async () => {
  const s = new ExecSession(2, { command: "sleep 0.3", cwd: process.cwd(), env: process.env, tty: false });
  s.start();
  assert.equal(s.hasExited, false);
  await s.waitForExit(5000);
  assert.equal(s.hasExited, true);
});

test("ExecSession onData delivers chunks to registered handler", async () => {
  const s = new ExecSession(3, { command: "printf 'x\\ny\\n'", cwd: process.cwd(), env: process.env, tty: false });
  const chunks: Buffer[] = [];
  s.onData((chunk) => chunks.push(chunk));
  s.start();
  await s.waitForExit(5000);
  const joined = Buffer.concat(chunks).toString("utf8");
  assert.match(joined, /x/);
  assert.match(joined, /y/);
});
