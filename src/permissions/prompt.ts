import type { PromptChoice } from "./engine.ts";

/** Propose an allow-always pattern: commands → "<first two tokens> *"; paths → exact value. */
export function derivePattern(tool: string, value: string): string {
  if (tool === "shell") {
    const tokens = value.trim().split(/\s+/);
    const head = tokens.slice(0, Math.min(2, tokens.length)).join(" ");
    return `${head} *`;
  }
  return value;
}

/** Minimal UI surface (subset of ctx.ui) for testability. */
export interface PromptUI {
  select(title: string, options: string[]): Promise<string | undefined>;
  input(title: string, placeholder?: string): Promise<string | undefined>;
  /** Use when the value must be editable and visibly pre-filled, not merely a placeholder. */
  editor?(title: string, prefill?: string): Promise<string | undefined>;
}

export async function runInteractivePrompt(
  ui: PromptUI,
  tool: string,
  matcherValue: string,
  category: string,
  display: string,
): Promise<PromptChoice> {
  const choice = await ui.select(display, ["Allow once", "Allow always", "Deny"]);
  if (choice === "Allow once") return { kind: "allow-once" };
  if (choice === "Allow always") {
    const proposed = derivePattern(tool, matcherValue);
    const edited = ui.editor
      ? await ui.editor("Pattern to allow always", proposed)
      : await ui.input(`Pattern to allow always (${proposed})`, proposed);
    return { kind: "allow-always", category, pattern: edited?.trim() || proposed };
  }
  const reason = (await ui.input("Reason for denial (optional)")) ?? "";
  return { kind: "deny", reason: reason || undefined };
}
