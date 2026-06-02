import { test } from "node:test";
import assert from "node:assert/strict";
import { buildJudgeMessages, parseJudgeResponse, runJudge } from "./judge.ts";

test("parseJudgeResponse parses strict JSON", () => {
  assert.deepEqual(parseJudgeResponse('{"action":"allow","reason":"safe"}'), {
    action: "allow",
    reason: "safe",
  });
  assert.deepEqual(parseJudgeResponse('{"action":"suggest","suggestion":"deny","reason":"risky"}'), {
    action: "suggest",
    suggestion: "deny",
    reason: "risky",
  });
});

test("parseJudgeResponse tolerates fenced/extra text by extracting the JSON object", () => {
  const r = parseJudgeResponse('Sure:\n```json\n{"action":"deny","reason":"no"}\n```');
  assert.equal(r.action, "deny");
});

test("parseJudgeResponse falls back to suggest on garbage", () => {
  const r = parseJudgeResponse("not json at all");
  assert.equal(r.action, "suggest");
});

test("buildJudgeMessages includes tool, params, reason, traces", () => {
  const msgs = buildJudgeMessages(
    { tool: "shell", params: { command: "rm x" }, cwd: "/p", reason: "cleanup" },
    [{ category: "shell", pattern: "rm *", decision: "ask", value: "rm x" }],
  );
  const text = JSON.stringify(msgs);
  assert.match(text, /shell/);
  assert.match(text, /rm x/);
  assert.match(text, /cleanup/);
});

test("runJudge returns the parsed verdict; model error → suggest", async () => {
  const ok = await runJudge(
    { tool: "x", params: {}, cwd: "/" },
    [],
    async () => '{"action":"allow","reason":"ok"}',
  );
  assert.equal(ok.action, "allow");

  const bad = await runJudge({ tool: "x", params: {}, cwd: "/" }, [], async () => {
    throw new Error("network");
  });
  assert.equal(bad.action, "suggest");
});
