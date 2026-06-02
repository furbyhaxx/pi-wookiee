import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Document, parseDocument, YAMLMap } from "yaml";
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import type { Decision } from "./schema.ts";

export interface AppendPermissionRuleOptions {
  cwd: string;
  category: string;
  pattern: string;
  decision: Decision;
}

const HEADER = "# pi-wookiee settings (project scope)\n";

export async function appendPermissionRule(opts: AppendPermissionRuleOptions): Promise<void> {
  const file = join(resolve(opts.cwd), ".pi", "settings.yaml");

  await withFileMutationQueue(file, async () => {
    // Read existing file or start with empty content
    let text = "";
    try {
      text = await readFile(file, "utf8");
    } catch (err: unknown) {
      if (!err || (err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      // File doesn't exist — start fresh with just the header
      text = "";
    }

    // Parse or create document, preserving comments when file existed
    const doc = text.trim() === "" ? new Document({}) : parseDocument(text);

    // Ensure doc.contents is a YAMLMap
    if (!(doc.contents instanceof YAMLMap)) {
      doc.contents = doc.createNode({}) as YAMLMap;
    }

    const root = doc.contents as YAMLMap;
    const perms = ensureMap(doc, root, "permissions");
    const rules = ensureMap(doc, perms, "rules");
    const category = ensureMap(doc, rules, opts.category);

    // Idempotency: if the exact pattern -> decision already exists, do nothing
    const existing = category.get(opts.pattern);
    if (existing === opts.decision) {
      return;
    }

    // Add or overwrite the entry
    category.set(opts.pattern, opts.decision);

    // Render to string
    let out = doc.toString();

    // Prepend header if the file was new (empty) or already had the header
    const hadHeader = text.startsWith("#") || text.trim() === "";
    if (hadHeader && !out.startsWith("#")) {
      out = HEADER + out;
    }

    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, out, "utf8");
  });
}

/** Ensures a YAMLMap child exists at `key` under `parent`. Returns it. */
function ensureMap(doc: Document, parent: YAMLMap, key: string): YAMLMap {
  const existing = parent.get(key);
  if (existing instanceof YAMLMap) return existing;
  // Create a new map and attach it
  const map = doc.createNode({}) as YAMLMap;
  parent.set(key, map);
  return parent.get(key) as YAMLMap;
}
