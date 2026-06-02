import { test } from "node:test";
import assert from "node:assert/strict";
import { aliasToolKeys } from "./registry.ts";
import { defaultConfig } from "../config/index.ts";

test("aliasToolKeys mirrors read→file_read etc. (idempotent)", () => {
  const c = defaultConfig();
  c.tools.read = { enabled: true, read_only: true, path_matcher_param: "path", display: "collapsed", options: {} } as any;
  aliasToolKeys(c);
  assert.ok(c.tools.file_read, "file_read alias must exist");
  assert.equal(c.tools.file_read.read_only, true);
  // idempotent + does not clobber an explicit file_read
  c.tools.file_read.read_only = false;
  aliasToolKeys(c);
  assert.equal(c.tools.file_read.read_only, false);
});
