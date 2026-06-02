import { test } from "node:test";
import assert from "node:assert/strict";
import { SessionStore } from "./runtime/store.ts";
import { createShellTools } from "./shell-tools.ts";
import { defaultConfig } from "../../config/index.ts";

function tools() {
  const store = new SessionStore();
  const notes: any[] = [];
  const defs = createShellTools(process.cwd(), defaultConfig(), { store, notify: (m) => notes.push(m) });
  const byName = Object.fromEntries(defs.map((d) => [d.name, d]));
  return { byName, store, notes };
}

test("shell oneshot runs and returns output + exit code", async () => {
  const { byName } = tools();
  const res = await byName.shell.execute("id", { type: "oneshot", command: "echo hi", reason: "r" } as any, undefined, undefined, { cwd: process.cwd() } as any);
  const text = res.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /hi/);
});

test("shell background returns a taskId and shells list shows it", async () => {
  const { byName, store } = tools();
  const res = await byName.shell.execute("id", { type: "background", command: "sleep 0.2", reason: "r" } as any, undefined, undefined, { cwd: process.cwd() } as any);
  const det = (res as any).details;
  assert.ok(typeof det.taskId === "number");
  const listed = store.list().some((s) => s.id === det.taskId);
  assert.ok(listed);
  store.get(det.taskId)!.kill("SIGKILL");
});

test("shell wait joins a background task and returns its output", async () => {
  const { byName } = tools();
  const bg = await byName.shell.execute("id", { type: "background", command: "echo done", reason: "r" } as any, undefined, undefined, { cwd: process.cwd() } as any);
  const taskId = (bg as any).details.taskId;
  const res = await byName.shell.execute("id2", { type: "wait", command: String(taskId), reason: "r" } as any, undefined, undefined, { cwd: process.cwd() } as any);
  const text = res.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /done/);
});

test("shell_write sends stdin to a background session", async () => {
  const { byName } = tools();
  const bg = await byName.shell.execute("id", { type: "background", command: "cat", reason: "r", tty: false } as any, undefined, undefined, { cwd: process.cwd() } as any);
  const taskId = (bg as any).details.taskId;
  await byName.shell_write.execute("id2", { session_id: taskId, chars: "ping\\n", reason: "r" } as any, undefined, undefined, {} as any);
  await new Promise((r) => setTimeout(r, 200));
  const out = await byName.shells.execute("id3", { action: "output", session_id: taskId, reason: "r" } as any, undefined, undefined, {} as any);
  const text = out.content.map((c: any) => c.text ?? "").join("\n");
  assert.match(text, /ping/);
  byName.shells.execute("id4", { action: "stop", session_id: taskId, reason: "r" } as any, undefined, undefined, {} as any);
});

test("shell monitor streams output lines via notify", async () => {
  const { byName, notes } = tools();
  await byName.shell.execute("id", { type: "monitor", command: "printf 'mline1\\nmline2\\n'", reason: "r", tty: false } as any, undefined, undefined, { cwd: process.cwd() } as any);
  await new Promise((r) => setTimeout(r, 300));
  const monitorText = notes.filter((n) => n.kind === "monitor-line").map((n) => n.text).join("\n");
  assert.match(monitorText, /mline1/);
  assert.match(monitorText, /mline2/);
});

test("shell wait with no task schedules a deferred wake (returns immediately, fires later)", async () => {
  const { byName, notes } = tools();
  const before = Date.now();
  const res = await byName.shell.execute("id", { type: "wait", command: "", timeout: "100ms", reason: "r" } as any, undefined, undefined, { cwd: process.cwd() } as any);
  const elapsed = Date.now() - before;
  assert.ok(elapsed < 80, `execute must return immediately, took ${elapsed}ms`);
  assert.match(res.content.map((c: any) => c.text ?? "").join("\n"), /scheduled|wake/i);
  assert.equal(notes.filter((n) => n.kind === "wait-wake").length, 0, "no wake before the delay");
  await new Promise((r) => setTimeout(r, 220));
  assert.ok(notes.some((n) => n.kind === "wait-wake"), "wake must fire after the delay");
});
