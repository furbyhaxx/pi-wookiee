import type { Component } from "@earendil-works/pi-tui";
import { buildFormatterContext, renderTemplate } from "../permissions/formatter.ts";

const DEFAULT_FORMAT = "{{tool.name}}({{match.param.name}}={{match.param.value}})";

export interface DisplayConfig {
  tool: string;
  matcherParam: string;
  formater?: string;
  display: "collapsed" | "expanded";
}

function toLines(text: string): string[] {
  return text.split("\n");
}

export function makeRenderCall(cfg: DisplayConfig) {
  return (args: Record<string, unknown>, _theme: unknown, _ctx: unknown): Component => {
    const fctx = buildFormatterContext({ tool: cfg.tool, params: args ?? {}, matcherParam: cfg.matcherParam });
    const text = renderTemplate(cfg.formater ?? DEFAULT_FORMAT, fctx);
    return { render: () => toLines(text), invalidate: () => {} };
  };
}

interface ResultLike { content: Array<{ type: string; text?: string; mimeType?: string }>; }
interface ResultOptions { expanded: boolean; isPartial: boolean; }

export function makeRenderResult(cfg: DisplayConfig) {
  return (result: ResultLike, options: ResultOptions, _theme: unknown, _ctx: unknown): Component => {
    const parts = (result.content ?? []).map((c) =>
      c.type === "image" ? `[image ${c.mimeType ?? "?"}]` : (c.text ?? ""),
    );
    const text = parts.join("\n");
    const expanded = options.expanded || cfg.display === "expanded";
    const lines = toLines(text);
    const out = expanded ? lines : lines.slice(0, 1);
    return { render: () => out, invalidate: () => {} };
  };
}
