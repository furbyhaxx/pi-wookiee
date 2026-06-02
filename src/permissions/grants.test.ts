import { test } from "node:test";
import assert from "node:assert/strict";
import { GRANT_CUSTOM_TYPE, grantKey, reconstructGrants } from "./grants.ts";

test("grantKey is stable for the same tool+value", () => {
  assert.equal(grantKey("shell", "git push"), grantKey("shell", "git push"));
  assert.notEqual(grantKey("shell", "git push"), grantKey("shell", "rm -rf"));
});

test("reconstructGrants collects keys from custom grant entries on the branch", () => {
  const branch = [
    { type: "message" },
    { type: "custom", customType: GRANT_CUSTOM_TYPE, data: { key: "k1" } },
    { type: "custom", customType: "other", data: { key: "ignore" } },
    { type: "custom", customType: GRANT_CUSTOM_TYPE, data: { key: "k2" } },
  ];
  const set = reconstructGrants(branch as any);
  assert.ok(set.has("k1"));
  assert.ok(set.has("k2"));
  assert.ok(!set.has("ignore"));
  assert.equal(set.size, 2);
});
