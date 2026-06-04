import { readFile, writeFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { Type } from "typebox";
import { withFileMutationQueue, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { WookieeConfig } from "../config/index.ts";
import { withReason, stripReason } from "./reason.ts";
import { buildDiffText } from "./render/diff.ts";

const editItem = Type.Object({
  path: Type.String({ description: "File to edit." }),
  oldText: Type.String({ description: "Exact text to replace; must occur exactly once in the file." }),
  newText: Type.String({ description: "Replacement text." }),
});
const schema = withReason(Type.Object({
  edits: Type.Array(editItem, { description: "One or more {path, oldText, newText} edits applied atomically." }),
}));

interface Edit { path: string; oldText: string; newText: string; }

function applyOne(content: string, oldText: string, newText: string): string {
  const first = content.indexOf(oldText);
  if (first === -1) throw new Error(`oldText not found: ${JSON.stringify(oldText.slice(0, 40))}`);
  if (content.indexOf(oldText, first + 1) !== -1) throw new Error(`oldText is not unique: ${JSON.stringify(oldText.slice(0, 40))}`);
  return content.slice(0, first) + newText + content.slice(first + oldText.length);
}

export function createFileEditTool(cwd: string, _config: WookieeConfig): ToolDefinition<typeof schema, any> {
  const abs = (p: string) => (isAbsolute(p) ? p : resolve(cwd, p));
  return {
    name: "file_edit",
    label: "file_edit",
    description: "Apply one or more exact-text edits across files atomically (preflight + rollback on failure).",
    promptSnippet: "Edit files precisely (file_edit).",
    parameters: schema,
    async execute(_id, params) {
      const { edits } = stripReason(params) as { edits: Edit[] };
      if (!edits.length) throw new Error("file_edit requires at least one edit");

      const byFile = new Map<string, Edit[]>();
      for (const e of edits) {
        const key = abs(e.path);
        const arr = byFile.get(key) ?? [];
        arr.push(e);
        byFile.set(key, arr);
      }

      const originals = new Map<string, string>();
      const nextContent = new Map<string, string>();
      for (const [file, fileEdits] of byFile) {
        const original = await readFile(file, "utf8");
        originals.set(file, original);
        let content = original;
        for (const e of fileEdits) content = applyOne(content, e.oldText, e.newText);
        nextContent.set(file, content);
      }

      const written: string[] = [];
      try {
        for (const [file, content] of nextContent) {
          await withFileMutationQueue(file, async () => { await writeFile(file, content, "utf8"); });
          written.push(file);
        }
      } catch (err) {
        for (const file of written) {
          await withFileMutationQueue(file, async () => { await writeFile(file, originals.get(file)!, "utf8"); });
        }
        throw err;
      }

      let added = 0;
      let removed = 0;
      const diffParts: string[] = [];
      for (const [file, next] of nextContent) {
        const d = buildDiffText(originals.get(file)!, next, { context: 0 });
        added += d.added;
        removed += d.removed;
        if (d.text) diffParts.push(d.text);
      }

      const summary = `Edited ${byFile.size} file(s), ${edits.length} edit(s).`;
      return {
        content: [{ type: "text", text: summary }],
        details: {
          files: [...byFile.keys()],
          fileCount: byFile.size,
          edits: edits.length,
          added,
          removed,
          diff: diffParts.join("\n"),
        },
      };
    },
  };
}
