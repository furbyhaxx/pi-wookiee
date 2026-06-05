import { test } from "node:test";
import assert from "node:assert/strict";
import { derivePattern, runInteractivePrompt } from "./prompt.ts";

test("derivePattern: commands → token prefix with wildcard", () => {
  assert.equal(derivePattern("shell", "git push origin main"), "git push *");
  assert.equal(derivePattern("shell", "ls"), "ls *");
});

test("derivePattern: shell prefixes keep useful ssh and sudo context", () => {
  assert.equal(
    derivePattern("shell", `ssh -o BatchMode=yes -o ConnectTimeout=8 arnold@host 'echo prod; echo dev'`),
    "ssh -o BatchMode=yes -o ConnectTimeout=8 arnold@host *",
  );
  assert.equal(
    derivePattern("shell", `sudo -n pct exec 666001 -- sh -lc \"ip addr show\"`),
    "sudo -n pct exec *",
  );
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

test("runInteractivePrompt: allow always opens a visibly prefilled editor", async () => {
  let prefill = "";
  const ui = {
    select: async () => "Allow always",
    input: async () => { throw new Error("should use editor when available"); },
    editor: async (_t: string, initial?: string) => {
      prefill = initial ?? "";
      return initial;
    },
  };
  const choice = await runInteractivePrompt(ui as any, "shell", "git push origin", "shell", "display");
  assert.equal(prefill, "git push *");
  assert.deepEqual(choice, { kind: "allow-always", category: "shell", pattern: "git push *" });
});

test("runInteractivePrompt: allow always falls back to input and accepts empty as proposed", async () => {
  const ui = {
    select: async () => "Allow always",
    input: async (_t: string, _placeholder?: string) => "",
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
