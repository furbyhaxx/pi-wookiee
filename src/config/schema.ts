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

export interface ToolConfig {
  enabled: boolean;
  read_only: boolean;
  matcher_param?: string;
  path_matcher_param: string | null;
  formater?: string;
  display: DisplayMode;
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

export function defaultConfig(): WookieeConfig {
  return {
    permissions: {
      llm_judge: { enabled: false, model: "" },
      rules: { paths: [], shell: [] },
    },
    tools: {},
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
