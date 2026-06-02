import { test } from "node:test";
import assert from "node:assert/strict";
import { createPermissionBus, requestPermission } from "./bus.ts";

/** Minimal in-memory event bus matching pi.events. */
function fakeBus() {
  const handlers = new Map<string, Array<(d: unknown) => void>>();
  return {
    emit(ch: string, data: unknown) {
      for (const h of [...(handlers.get(ch) ?? [])]) h(data);
    },
    on(ch: string, h: (d: unknown) => void) {
      const arr = handlers.get(ch) ?? [];
      arr.push(h);
      handlers.set(ch, arr);
      return () => {
        const a = handlers.get(ch)!;
        a.splice(a.indexOf(h), 1);
      };
    },
  };
}

test("claims suppress gating for claimed tools", () => {
  const events = fakeBus();
  const bus = createPermissionBus(events, async () => ({ decision: "allow", source: "rule" }));
  assert.ok(!bus.isClaimed("shell"));
  events.emit("wookiee:permissions:claim", { extensionId: "x", tools: ["shell", "file_read"] });
  assert.ok(bus.isClaimed("shell"));
  assert.ok(bus.isClaimed("file_read"));
  assert.ok(!bus.isClaimed("grep"));
});

test("request resolves via the resolver and returns to requestPermission", async () => {
  const events = fakeBus();
  const seen: any[] = [];
  const bus = createPermissionBus(events, async (req) => {
    seen.push(req);
    return { decision: req.tool === "bad" ? "deny" : "allow", reason: "because", source: "rule" };
  });
  bus.listen();
  const res = await requestPermission(events, { tool: "good", params: {}, cwd: "/", reason: "r" }, 1000);
  assert.equal(res.decision, "allow");
  assert.equal(seen.length, 1);
});

test("requestPermission times out if no responder", async () => {
  const events = fakeBus();
  await assert.rejects(
    requestPermission(events, { tool: "x", params: {}, cwd: "/" }, 50),
    /timed out/i,
  );
});
