import { Type } from "typebox";
import { createWriteToolDefinition, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { WookieeConfig } from "../config/index.ts";
import { withReason, stripReason } from "./reason.ts";

const schema = withReason(
  Type.Object({
    path: Type.String({ description: "File path to write (relative or absolute)." }),
    content: Type.String({ description: "Full file content." }),
  }),
);

export function createFileWriteTool(cwd: string, _config: WookieeConfig): ToolDefinition<typeof schema, any> {
  const inner = createWriteToolDefinition(cwd);
  return {
    name: "file_write",
    label: "file_write",
    description: "Write content to a file, creating it (and parent dirs) if needed.",
    promptSnippet: "Write files (file_write).",
    parameters: schema,
    async execute(id, params, signal, onUpdate, ctx) {
      return inner.execute(id, stripReason(params) as any, signal, onUpdate as any, ctx);
    },
  };
}
