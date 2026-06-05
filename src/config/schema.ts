export const DECISIONS = ["allow", "deny", "ask"] as const;
export type Decision = (typeof DECISIONS)[number];

export function isDecision(v: unknown): v is Decision {
  return typeof v === "string" && (DECISIONS as readonly string[]).includes(v);
}

/** An ordered permission rule: [pattern, decision]. */
export type Rule = [pattern: string, decision: Decision];

export interface LlmJudgeConfig {
  enabled: boolean;
  model: string; // "provider/model-id"
}

export interface PermissionsConfig {
  llm_judge: LlmJudgeConfig;
  /** Ordered rules per category, e.g. "paths", "shell". */
  rules: Record<string, Rule[]>;
}

export type DisplayMode = "collapsed" | "expanded";
export const DISPLAY_MODES = ["collapsed", "expanded"] as const;

/** Per-tool result-rendering tuning (drives the collapse cap of the frame). */
export interface DisplayOptions {
  /** Max body lines shown when collapsed; omit/negative for no cap. */
  collapsed_lines?: number;
  /** Show the agent's `reason` as an intent line under the header (default true). */
  show_reason?: boolean;
}

export interface ToolConfig {
  enabled: boolean;
  read_only: boolean;
  matcher_param?: string;
  path_matcher_param: string | null;
  formater?: string;
  display: DisplayMode;
  display_options?: DisplayOptions;
  options: Record<string, unknown>;
}

export interface WookieeConfig {
  permissions: PermissionsConfig;
  tools: Record<string, ToolConfig>;
}

export interface Diagnostic {
  level: "warning" | "error";
  scope?: "global" | "project";
  path: string;
  message: string;
}

export const DEFAULT_TOOL_CONFIG: ToolConfig = {
  enabled: true,
  read_only: false,
  path_matcher_param: null,
  display: "collapsed",
  options: {},
};

function defaultTool(overrides: Partial<ToolConfig> = {}): ToolConfig {
  return {
    ...DEFAULT_TOOL_CONFIG,
    ...overrides,
    options: structuredClone(overrides.options ?? DEFAULT_TOOL_CONFIG.options),
    display_options: overrides.display_options ? { ...overrides.display_options } : undefined,
  };
}

/**
 * Built-in wookiee-governed tool defaults.
 *
 * Empty permission rules still evaluate to `ask`, so these defaults are deliberately
 * conservative: every bundled tool is governed even when no settings.yaml exists.
 * The read/write/edit keys are the user-facing config aliases; `aliasToolKeys()`
 * mirrors them to file_read/file_write/file_edit after each load.
 */
export function defaultToolConfigs(): Record<string, ToolConfig> {
  return {
    read: defaultTool({ read_only: true, matcher_param: "path", path_matcher_param: "path" }),
    write: defaultTool({ matcher_param: "path", path_matcher_param: "path" }),
    edit: defaultTool({ matcher_param: "edits[].path", path_matcher_param: "edits[].path" }),
    find: defaultTool({ read_only: true, matcher_param: "path", path_matcher_param: "path" }),
    grep: defaultTool({ read_only: true, matcher_param: "path", path_matcher_param: "path" }),
    shell: defaultTool({ matcher_param: "command", path_matcher_param: "command" }),
    shell_write: defaultTool({ matcher_param: "session_id", path_matcher_param: null }),
    shells: defaultTool({ matcher_param: "action", path_matcher_param: null }),
  };
}

export function defaultConfig(): WookieeConfig {
  return {
    permissions: {
      llm_judge: { enabled: false, model: "" },
      rules: { paths: [["./**", "allow"]], shell: [] },
    },
    tools: defaultToolConfigs(),
  };
}

/** A fresh default config (callers must not mutate the canonical one). */
export const DEFAULT_CONFIG: WookieeConfig = defaultConfig();

// ---- Raw (post-normalization, pre-validation) shapes ----
/** A rule whose decision has not yet been validated. */
export type RawRule = [pattern: string, decision: unknown];

export interface RawConfig {
  permissions?: {
    llm_judge?: Record<string, unknown>;
    rules?: Record<string, RawRule[]>;
  };
  tools?: Record<string, Record<string, unknown>>;
}
