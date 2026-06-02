/** Built-in pi tools we replace/remove from the active set. */
export const BUILTIN_TOOL_NAMES = ["read", "write", "edit", "bash", "find", "grep", "ls"] as const;

/** config key (settings.yaml) → registered LLM tool name. */
export const CONFIG_KEY_TO_TOOL: Record<string, string> = {
  read: "file_read",
  write: "file_write",
  edit: "file_edit",
  find: "find",
  grep: "grep",
  shell: "shell",
};

/** Tool names this suite registers (incl. the shell management tools). */
export const WOOKIEE_TOOL_NAMES = ["file_read", "file_write", "file_edit", "find", "grep", "shell", "shell_write", "shells"] as const;

import type { WookieeConfig } from "../config/index.ts";

/** Mirror config.tools[configKey] → config.tools[toolName] so the permission
 *  engine (which gates by the registered tool name) finds the config. Idempotent. */
export function aliasToolKeys(config: WookieeConfig): void {
  for (const [cfgKey, toolName] of Object.entries(CONFIG_KEY_TO_TOOL)) {
    if (cfgKey !== toolName && config.tools[cfgKey] && !config.tools[toolName]) {
      config.tools[toolName] = config.tools[cfgKey];
    }
  }
}
