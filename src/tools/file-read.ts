import { readFile, stat } from "node:fs/promises";
import { extname, isAbsolute, resolve } from "node:path";
import { Type } from "typebox";
import {
  createReadToolDefinition,
  createLsToolDefinition,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { WookieeConfig } from "../config/index.ts";
import { withReason, stripReason } from "./reason.ts";
import { clampLimit } from "./limits.ts";
import { isImagePath, scaleImage } from "./image.ts";

const schema = withReason(
  Type.Object({
    path: Type.String({ description: "File or directory path (relative or absolute)." }),
    offset: Type.Optional(Type.Number({ description: "1-indexed start line (text files)." })),
    limit: Type.Optional(Type.Number({ description: "Max lines to read (text files)." })),
  }),
);

export function createFileReadTool(cwd: string, config: WookieeConfig): ToolDefinition<typeof schema, any> {
  const opts = (config.tools.file_read?.options ?? {}) as any;
  const limitOpts = {
    default: typeof opts.limit?.default_lines === "number" ? opts.limit.default_lines : 2000,
    max: typeof opts.limit?.max_lines === "number" ? opts.limit.max_lines : 5000,
  };
  const maxImage = typeof opts.limit?.max_image_size === "string" ? opts.limit.max_image_size : "2000x2000";

  const readDef = createReadToolDefinition(cwd);
  const lsDef = createLsToolDefinition(cwd);

  return {
    name: "file_read",
    label: "file_read",
    description: "Read a text file, list a directory, or read an image (auto-scaled). Use offset/limit for large files.",
    promptSnippet: "Read files/dirs/images (file_read).",
    parameters: schema,
    async execute(id, params, signal, onUpdate, ctx) {
      const p = stripReason(params) as { path: string; offset?: number; limit?: number };
      const abs = isAbsolute(p.path) ? p.path : resolve(cwd, p.path.replace(/^@/, ""));
      const st = await stat(abs).catch(() => null);
      if (st?.isDirectory()) {
        const r = await lsDef.execute(id, { path: p.path } as any, signal, onUpdate as any, ctx);
        return { ...r, details: { ...((r as any).details ?? {}), kind: "dir" } } as any;
      }
      if (isImagePath(abs)) {
        const buf = await readFile(abs);
        const img = await scaleImage(buf, extname(abs), maxImage);
        return {
          content: [{ type: "image", data: img.data, mimeType: img.mimeType }],
          details: { kind: "image", scaled: img.scaled, mimeType: img.mimeType },
        } as any;
      }
      const limit = clampLimit(p.limit, limitOpts);
      const r = await readDef.execute(id, { path: p.path, offset: p.offset, limit } as any, signal, onUpdate as any, ctx);
      return { ...r, details: { ...((r as any).details ?? {}), kind: "file", offset: p.offset ?? 1 } } as any;
    },
  };
}
