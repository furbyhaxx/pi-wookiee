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
