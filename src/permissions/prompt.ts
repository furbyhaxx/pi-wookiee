import type { PromptChoice } from "./engine.ts";

function tokenizeShellLike(command: string): string[] {
  const tokens: string[] = [];
  let buf = "";
  let quote: "single" | "double" | undefined;
  let escaped = false;

  const flush = () => {
    if (buf.length > 0) tokens.push(buf);
    buf = "";
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (escaped) {
      buf += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      buf += ch;
      if (quote !== "single") escaped = true;
      continue;
    }
    if (quote === "single") {
      buf += ch;
      if (ch === "'") quote = undefined;
      continue;
    }
    if (quote === "double") {
      buf += ch;
      if (ch === '"') quote = undefined;
      continue;
    }
    if (ch === "'") {
      quote = "single";
      buf += ch;
      continue;
    }
    if (ch === '"') {
      quote = "double";
      buf += ch;
      continue;
    }
    if (/\s/.test(ch)) {
      flush();
      continue;
    }
    buf += ch;
  }
  flush();
  return tokens;
}

function stripOuterQuotes(token: string): string {
  if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
    return token.slice(1, -1);
  }
  return token;
}

/** Propose an allow-always pattern: commands → useful prefix + wildcard; paths → exact value. */
export function derivePattern(tool: string, value: string): string {
  if (tool === "shell") {
    const tokens = tokenizeShellLike(value.trim());
    if (tokens.length === 0) return "*";
    if (tokens.length === 1) return `${tokens[0]} *`;

    const first = stripOuterQuotes(tokens[0]!);
    if (first === "ssh") {
      const prefix: string[] = [tokens[0]!];
      let i = 1;
      while (i < tokens.length) {
        const token = tokens[i]!;
        if (token.startsWith("'") || token.startsWith('"')) break;
        prefix.push(token);
        i += 1;
      }
      return `${prefix.join(" ")} *`;
    }

    if (first === "sudo") {
      const prefix: string[] = [tokens[0]!];
      for (let i = 1; i < tokens.length; i++) {
        const token = tokens[i]!;
        const plain = stripOuterQuotes(token);
        if (/^\d+$/.test(plain) || token === "--" || token.startsWith("'") || token.startsWith('"')) break;
        prefix.push(token);
      }
      return `${prefix.join(" ")} *`;
    }

    const quotedAt = tokens.findIndex((t) => t.startsWith("'") || t.startsWith('"'));
    if (quotedAt > 0) {
      return `${tokens.slice(0, quotedAt).join(" ")} *`;
    }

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
