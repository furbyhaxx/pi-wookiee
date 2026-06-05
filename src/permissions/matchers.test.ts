import { test } from "node:test";
import assert from "node:assert/strict";
import {
  matchGlob,
  matchCommandPrefix,
  splitCommand,
  DANGER_RULES,
  mostRestrictive,
} from "./matchers.ts";

test("matchGlob matches gitignore-style path globs", () => {
  assert.ok(matchGlob("/proj/src/a.ts", "/proj/**"));
  assert.ok(matchGlob("/tmp/x", "/tmp/**"));
  assert.ok(!matchGlob("/etc/passwd", "/tmp/**"));
  assert.ok(matchGlob("/home/u/.env", "**/.env"));
});

test("matchCommandPrefix matches token-prefix with * wildcard", () => {
  assert.ok(matchCommandPrefix("git push origin main", "git push"));
  assert.ok(matchCommandPrefix("git push", "git push"));
  assert.ok(!matchCommandPrefix("git pushy", "git push")); // token boundary
  assert.ok(matchCommandPrefix("rm -rf x", "rm *"));
  assert.ok(matchCommandPrefix("npm run test:unit", "npm run test*"));
  assert.ok(!matchCommandPrefix("git status", "git push"));
});

test("splitCommand splits on shell operators", () => {
  assert.deepEqual(splitCommand("a && b || c | d ; e"), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(splitCommand("rm -rf / && echo hi"), ["rm -rf /", "echo hi"]);
  assert.deepEqual(splitCommand("only"), ["only"]);
});

test("splitCommand respects operators inside quotes", () => {
  assert.deepEqual(splitCommand(`ssh host 'echo a; echo b && echo c'\necho done`), [
    `ssh host 'echo a; echo b && echo c'`,
    "echo done",
  ]);
  assert.deepEqual(splitCommand(`sh -lc \"echo a; echo b\" && printf '%s\n' ok`), [
    `sh -lc \"echo a; echo b\"`,
    `printf '%s\n' ok`,
  ]);
});

test("DANGER_RULES flag rm -rf / and fork bombs as deny", () => {
  const hit = DANGER_RULES.some(([p]) => matchCommandPrefix("rm -rf /", p));
  assert.ok(hit);
  assert.ok(DANGER_RULES.every(([, d]) => d === "deny"));
});

test("mostRestrictive: deny > ask > allow; default ask on empty", () => {
  assert.equal(mostRestrictive(["allow", "ask"]), "ask");
  assert.equal(mostRestrictive(["allow", "deny", "ask"]), "deny");
  assert.equal(mostRestrictive(["allow", "allow"]), "allow");
  assert.equal(mostRestrictive([]), "ask");
});

test("DANGER_RULES catch catastrophes but never over-block legit absolute paths", () => {
  // legitimate commands an agent routinely runs — must NOT be danger-denied
  const legit = [
    "rm -rf /home/user/project/node_modules",
    "rm -rf /tmp/build-artifacts",
    "rm -rf ./dist",
    "rm -rf ./node_modules",
    "rm -rf ../sibling-project",
    "rm -rf /home/user/project",
    "dd if=in.img of=out.img",
    "git push --force",
  ];
  for (const cmd of legit) {
    assert.ok(!DANGER_RULES.some(([p]) => matchCommandPrefix(cmd, p)), `${cmd} must NOT be danger-denied`);
  }
  // unambiguously catastrophic — must be danger-denied (matched against the full command)
  const catastrophic = [
    "rm -rf /",
    "rm -fr /",
    "rm -rf ~",
    "rm -fr ~",
    "rm -rf .",
    "rm -fr .",
    "rm -rf ./",
    "rm -rf ..",
    "rm -rf ../",
    "rm -rf ~/",
    "mkfs.ext4 /dev/sdb",
    ":(){ :|:& };:",
  ];
  for (const cmd of catastrophic) {
    assert.ok(DANGER_RULES.some(([p]) => matchCommandPrefix(cmd, p)), `${cmd} must be danger-denied`);
  }
});
