import type { Diagnostic, RawConfig, RawRule } from "./schema.ts";

type Scope = "global" | "project";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function normalizeRuleCategory(value: unknown): RawRule[] {
  // mapping form: { pattern: decision } (insertion order preserved)
  if (isPlainObject(value)) {
    return Object.entries(value).map(([pattern, decision]) => [pattern, decision] as RawRule);
  }
  // sequence form: [ { pattern: decision }, ... ] or [ [pattern, decision], ... ]
  if (Array.isArray(value)) {
    const out: RawRule[] = [];
    for (const item of value) {
      if (Array.isArray(item) && item.length === 2) {
        out.push([String(item[0]), item[1]] as RawRule);
      } else if (isPlainObject(item)) {
        for (const [pattern, decision] of Object.entries(item)) {
          out.push([pattern, decision] as RawRule);
        }
      }
    }
    return out;
  }
  return [];
}

export function normalizeScope(raw: unknown, scope: Scope, diagnostics: Diagnostic[]): RawConfig {
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw)) {
    diagnostics.push({
      level: "warning",
      scope,
      path: "(root)",
      message: `settings.yaml (${scope}) is not a mapping; ignoring this scope`,
    });
    return {};
  }

  const out: RawConfig = {};

  if (isPlainObject(raw.permissions)) {
    const perms = raw.permissions;
    out.permissions = {};
    if (isPlainObject(perms.llm_judge)) {
      out.permissions.llm_judge = { ...perms.llm_judge };
    } else if (perms.llm_judge !== undefined) {
      diagnostics.push({
        level: "warning",
        scope,
        path: "permissions.llm_judge",
        message: "`permissions.llm_judge` must be a mapping; ignoring",
      });
    }
    if (isPlainObject(perms.rules)) {
      const rules: Record<string, RawRule[]> = {};
      for (const [category, value] of Object.entries(perms.rules)) {
        rules[category] = normalizeRuleCategory(value);
      }
      out.permissions.rules = rules;
    } else if (perms.rules !== undefined) {
      diagnostics.push({
        level: "warning",
        scope,
        path: "permissions.rules",
        message: "`permissions.rules` must be a mapping; ignoring",
      });
    }
  } else if (raw.permissions !== undefined) {
    diagnostics.push({
      level: "warning",
      scope,
      path: "permissions",
      message: "`permissions` must be a mapping; ignoring",
    });
  }

  if (isPlainObject(raw.tools)) {
    const tools: Record<string, Record<string, unknown>> = {};
    for (const [name, cfg] of Object.entries(raw.tools)) {
      if (isPlainObject(cfg)) tools[name] = structuredClone(cfg);
      else
        diagnostics.push({
          level: "warning",
          scope,
          path: `tools.${name}`,
          message: "tool config must be a mapping; ignoring",
        });
    }
    out.tools = tools;
  } else if (raw.tools !== undefined) {
    diagnostics.push({
      level: "warning",
      scope,
      path: "tools",
      message: "`tools` must be a mapping; ignoring",
    });
  }

  return out;
}
