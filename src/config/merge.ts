import type { RawConfig, RawRule } from "./schema.ts";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Deep merge: objects merge recursively (override wins); non-objects/arrays replace. */
function deepMerge(base: unknown, override: unknown): unknown {
  if (override === undefined) return base;
  if (isPlainObject(base) && isPlainObject(override)) {
    const out: Record<string, unknown> = { ...base };
    for (const [k, v] of Object.entries(override)) {
      out[k] = deepMerge(base[k], v);
    }
    return out;
  }
  return override; // arrays + scalars: override replaces
}

/** Merge raw scopes in precedence order (later wins), with rule concat. */
export function mergeRaw(...layers: (RawConfig | undefined)[]): RawConfig {
  const result: RawConfig = {};

  for (const layer of layers) {
    if (!layer) continue;

    if (layer.permissions) {
      result.permissions ??= {};
      if (layer.permissions.llm_judge) {
        result.permissions.llm_judge = deepMerge(
          result.permissions.llm_judge,
          layer.permissions.llm_judge,
        ) as Record<string, unknown>;
      }
      if (layer.permissions.rules) {
        result.permissions.rules ??= {};
        for (const [category, rules] of Object.entries(layer.permissions.rules)) {
          const existing: RawRule[] = result.permissions.rules[category] ?? [];
          result.permissions.rules[category] = [...existing, ...rules];
        }
      }
    }

    if (layer.tools) {
      result.tools ??= {};
      for (const [name, cfg] of Object.entries(layer.tools)) {
        result.tools[name] = deepMerge(result.tools[name], cfg) as Record<string, unknown>;
      }
    }
  }

  return result;
}
