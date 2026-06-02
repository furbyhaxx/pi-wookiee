import { test } from "node:test";
import assert from "node:assert/strict";
import { derivePattern, runInteractivePrompt } from "./prompt.ts";

test("derivePattern: commands → token prefix with wildcard", () => {
  assert.equal(derivePattern("shell", "git push origin main"), "git push *");
  assert.equal(derivePattern("shell", "ls"), "ls *");
});

test("derivePattern: non-shell → the exact value", () => {
  assert.equal(derivePattern("file_read", "/repo/src/a.ts"), "/repo/src/a.ts");
});

test("runInteractivePrompt: allow once", async () => {
  const ui = {
    select: async () => "Allow once",
    input: async () => "",
  };
  const choice = await runInteractivePrompt(ui as any, "file_read", "/a", "paths", "display");
  assert.deepEqual(choice, { kind: "allow-once" });
});

test("runInteractivePrompt: allow always returns edited pattern", async () => {
  const ui = {
    select: async () => "Allow always",
    input: async (_t: string, def?: string) => def ?? "",
  };
  const choice = await runInteractivePrompt(ui as any, "shell", "git push origin", "shell", "display");
  assert.deepEqual(choice, { kind: "allow-always", category: "shell", pattern: "git push *" });
});

test("runInteractivePrompt: deny captures reason", async () => {
  const ui = {
    select: async () => "Deny",
    input: async () => "not safe",
  };
  const choice = await runInteractivePrompt(ui as any, "shell", "rm x", "shell", "display");
  assert.deepEqual(choice, { kind: "deny", reason: "not safe" });
});
