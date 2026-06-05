import {
  DISPLAY_MODES,
  defaultConfig,
  DEFAULT_TOOL_CONFIG,
  isDecision,
  type Diagnostic,
  type DisplayMode,
  type RawConfig,
  type Rule,
  type ToolConfig,
  type WookieeConfig,
} from "./schema.ts";
import { getToolOptionsValidator } from "./options-registry.ts";

const KNOWN_TOOL_KEYS = new Set([
  "enabled",
  "read_only",
  "matcher_param",
  "path_matcher_param",
  "formater",
  "display",
  "display_options",
  "options",
]);

function asBool(value: unknown, fallback: boolean, path: string, diags: Diagnostic[]): boolean {
  if (typeof value === "boolean") return value;
  if (value !== undefined) {
    diags.push({ level: "warning", path, message: `expected boolean, got ${typeof value}; using ${fallback}` });
  }
  return fallback;
}

function asString(value: unknown, fallback: string, path: string, diags: Diagnostic[]): string {
  if (typeof value === "string") return value;
  if (value !== undefined) {
    diags.push({ level: "warning", path, message: `expected string, got ${typeof value}; using default` });
  }
  return fallback;
}

function cloneTool(tool: ToolConfig): ToolConfig {
  return {
    ...tool,
    options: structuredClone(tool.options),
    display_options: tool.display_options ? { ...tool.display_options } : undefined,
  };
}

function validateTool(name: string, raw: Record<string, unknown>, diags: Diagnostic[], base: ToolConfig = DEFAULT_TOOL_CONFIG): ToolConfig {
  const tool: ToolConfig = cloneTool(base);

  tool.enabled = asBool(raw.enabled, base.enabled, `tools.${name}.enabled`, diags);
  tool.read_only = asBool(raw.read_only, base.read_only, `tools.${name}.read_only`, diags);

  if (typeof raw.matcher_param === "string") tool.matcher_param = raw.matcher_param;
  else if (raw.matcher_param !== undefined)
    diags.push({ level: "warning", path: `tools.${name}.matcher_param`, message: "expected string; keeping default" });

  if (raw.path_matcher_param === null || typeof raw.path_matcher_param === "string") {
    tool.path_matcher_param = raw.path_matcher_param as string | null;
  } else if (raw.path_matcher_param !== undefined) {
    diags.push({
      level: "warning",
      path: `tools.${name}.path_matcher_param`,
      message: "expected string or null; keeping default",
    });
  }

  if (typeof raw.formater === "string") tool.formater = raw.formater;
  else if (raw.formater !== undefined)
    diags.push({ level: "warning", path: `tools.${name}.formater`, message: "expected string; keeping default" });

  if ((DISPLAY_MODES as readonly string[]).includes(raw.display as string)) {
    tool.display = raw.display as DisplayMode;
  } else if (raw.display !== undefined) {
    diags.push({
      level: "warning",
      path: `tools.${name}.display`,
      message: `'${String(raw.display)}' is not one of [${DISPLAY_MODES.join(", ")}]; using '${base.display}'`,
    });
  }

  if (raw.display_options !== undefined) {
    if (typeof raw.display_options === "object" && raw.display_options !== null && !Array.isArray(raw.display_options)) {
      const dopts = raw.display_options as Record<string, unknown>;
      const out: typeof tool.display_options = tool.display_options ? { ...tool.display_options } : {};
      const cl = dopts.collapsed_lines;
      if (typeof cl === "number") {
        out.collapsed_lines = cl;
      } else if (cl !== undefined) {
        diags.push({
          level: "warning",
          path: `tools.${name}.display_options.collapsed_lines`,
          message: `expected number, got ${typeof cl}; ignoring`,
        });
      }
      const sr = dopts.show_reason;
      if (typeof sr === "boolean") {
        out.show_reason = sr;
      } else if (sr !== undefined) {
        diags.push({
          level: "warning",
          path: `tools.${name}.display_options.show_reason`,
          message: `expected boolean, got ${typeof sr}; ignoring`,
        });
      }
      if (Object.keys(out).length > 0) tool.display_options = out;
    } else {
      diags.push({ level: "warning", path: `tools.${name}.display_options`, message: "expected a mapping; ignoring" });
    }
  }

  if (raw.options !== undefined) {
    if (typeof raw.options === "object" && raw.options !== null && !Array.isArray(raw.options)) {
      tool.options = structuredClone(raw.options) as Record<string, unknown>;
      const validator = getToolOptionsValidator(name);
      if (validator) {
        for (const err of validator(tool.options)) {
          diags.push({ level: "warning", path: `tools.${name}.options`, message: err });
        }
      }
    } else {
      diags.push({ level: "warning", path: `tools.${name}.options`, message: "expected a mapping; ignoring" });
    }
  }

  for (const key of Object.keys(raw)) {
    if (!KNOWN_TOOL_KEYS.has(key)) {
      diags.push({ level: "warning", path: `tools.${name}.${key}`, message: `unknown key; ignoring` });
    }
  }

  return tool;
}

export function validateConfig(raw: RawConfig, diagnostics: Diagnostic[]): WookieeConfig {
  const config = defaultConfig();

  if (raw.permissions) {
    if (raw.permissions.llm_judge) {
      const j = raw.permissions.llm_judge;
      config.permissions.llm_judge.enabled = asBool(
        j.enabled,
        false,
        "permissions.llm_judge.enabled",
        diagnostics,
      );
      config.permissions.llm_judge.model = asString(j.model, "", "permissions.llm_judge.model", diagnostics);
    }
    if (raw.permissions.rules) {
      for (const [category, rawRules] of Object.entries(raw.permissions.rules)) {
        if (!Array.isArray(rawRules)) {
          diagnostics.push({
            level: "warning",
            path: `permissions.rules.${category}`,
            message: "expected an array of rules; dropping category (defaults to ask)",
          });
          config.permissions.rules[category] = [];
          continue;
        }
        const valid: Rule[] = [];
        rawRules.forEach(([pattern, decision], i) => {
          if (typeof pattern !== "string" || !isDecision(decision)) {
            // FAIL-OPEN GUARD: drop the rule; floor is the default `ask`, never `allow`.
            diagnostics.push({
              level: "warning",
              path: `permissions.rules.${category}[${i}]`,
              message: `invalid rule [${JSON.stringify(pattern)}, ${JSON.stringify(decision)}]; dropping (defaults to ask)`,
            });
            return;
          }
          valid.push([pattern, decision]);
        });
        config.permissions.rules[category] = valid;
      }
    }
  }

  if (raw.tools) {
    const defaultAliasBase: Record<string, string> = {
      file_read: "read",
      file_write: "write",
      file_edit: "edit",
    };
    for (const [name, rawTool] of Object.entries(raw.tools)) {
      const base = config.tools[name] ?? config.tools[defaultAliasBase[name] ?? ""] ?? DEFAULT_TOOL_CONFIG;
      config.tools[name] = validateTool(name, rawTool, diagnostics, base);
    }
  }

  return config;
}
