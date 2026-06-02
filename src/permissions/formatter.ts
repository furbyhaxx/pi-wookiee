import { resolveParamValues } from "./params.ts";

export interface FormatterInput {
  tool: string;
  params: Record<string, unknown>;
  matcherParam: string;
}

export type FormatterContext = Map<string, string>;

function stringifyValue(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.map(stringifyValue).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

export function buildFormatterContext(input: FormatterInput): FormatterContext {
  const ctx: FormatterContext = new Map();
  ctx.set("tool.name", input.tool);

  for (const [name, value] of Object.entries(input.params)) {
    ctx.set(`tool.param.${name}.name`, name);
    ctx.set(`tool.param.${name}.value`, stringifyValue(value));
  }

  if (input.matcherParam.includes("[]")) {
    ctx.set(`tool.param.${input.matcherParam}`, resolveParamValues(input.params, input.matcherParam).join(", "));
  }

  ctx.set("match.param.name", input.matcherParam);
  ctx.set("match.param.value", resolveParamValues(input.params, input.matcherParam).join(", "));

  return ctx;
}

export function renderTemplate(template: string, ctx: FormatterContext, misses: string[] = []): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, key: string) => {
    if (ctx.has(key)) return ctx.get(key)!;
    misses.push(key);
    return "";
  });
}
