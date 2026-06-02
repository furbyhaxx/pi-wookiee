import { Type } from "typebox";
import { createFindToolDefinition, createGrepToolDefinition, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { WookieeConfig } from "../config/index.ts";
import { withReason, stripReason } from "./reason.ts";
import { clampLimit } from "./limits.ts";

function limitOpts(config: WookieeConfig, tool: string) {
  const o = (config.tools[tool]?.options ?? {}) as any;
  return {
    default: typeof o.limit?.default_matches === "number" ? o.limit.default_matches : 20,
    max: typeof o.limit?.max_matches === "number" ? o.limit.max_matches : 100,
  };
}

const findSchema = withReason(Type.Object({
  pattern: Type.String({ description: "Glob pattern (e.g. **/*.ts)." }),
  path: Type.Optional(Type.String()),
  limit: Type.Optional(Type.Number()),
}));

export function createFindTool(cwd: string, config: WookieeConfig): ToolDefinition<typeof findSchema, any> {
  const inner = createFindToolDefinition(cwd);
  const lo = limitOpts(config, "find");
  return {
    name: "find", label: "find", description: "Find files by glob pattern.",
    promptSnippet: "Find files (find).", parameters: findSchema,
    async execute(id, params, signal, onUpdate, ctx) {
      const p = stripReason(params) as any;
      return inner.execute(id, { ...p, limit: clampLimit(p.limit, lo) } as any, signal, onUpdate as any, ctx);
    },
  };
}

const grepSchema = withReason(Type.Object({
  pattern: Type.String({ description: "Search pattern." }),
  path: Type.Optional(Type.String()),
  glob: Type.Optional(Type.String()),
  ignoreCase: Type.Optional(Type.Boolean()),
  literal: Type.Optional(Type.Boolean()),
  context: Type.Optional(Type.Number()),
  limit: Type.Optional(Type.Number()),
}));

export function createGrepTool(cwd: string, config: WookieeConfig): ToolDefinition<typeof grepSchema, any> {
  const inner = createGrepToolDefinition(cwd);
  const lo = limitOpts(config, "grep");
  return {
    name: "grep", label: "grep", description: "Search file contents for a pattern.",
    promptSnippet: "Search contents (grep).", parameters: grepSchema,
    async execute(id, params, signal, onUpdate, ctx) {
      const p = stripReason(params) as any;
      return inner.execute(id, { ...p, limit: clampLimit(p.limit, lo) } as any, signal, onUpdate as any, ctx);
    },
  };
}
