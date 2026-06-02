import { minimatch } from "minimatch";
import type { Decision, Rule } from "../config/index.ts";

/** Match an absolute path against a gitignore-style glob. dot:true so dotfiles match. */
export function matchGlob(absPath: string, pattern: string): boolean {
  return minimatch(absPath, pattern, { dot: true });
}

/**
 * Claude-Code-style command prefix match. The pattern is matched against the
 * command token-by-token; a trailing `*` (or `*` as its own token) matches the
 * rest. Matching is anchored at the start and respects token boundaries.
 */
export function matchCommandPrefix(command: string, pattern: string): boolean {
  const cmdTokens = command.trim().split(/\s+/);
  const patTokens = pattern.trim().split(/\s+/);
  for (let i = 0; i < patTokens.length; i++) {
    const pat = patTokens[i];
    if (pat === "*") return true;
    const tok = cmdTokens[i];
    if (tok === undefined) return false;
    if (pat.endsWith("*")) {
      const prefix = pat.slice(0, -1);
      if (!tok.startsWith(prefix)) return false;
      if (i === patTokens.length - 1) return true;
    } else if (tok !== pat) {
      return false;
    }
  }
  // pattern fully consumed without a wildcard: command must have at least as many tokens
  return cmdTokens.length >= patTokens.length;
}

const SPLIT_RE = /\s*(?:&&|\|\||[|;\n])\s*/;

/** Split a compound command into segments on shell operators. */
export function splitCommand(command: string): string[] {
  return command
    .split(SPLIT_RE)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Built-in always-deny dangerous command patterns (config-overridable). */
export const DANGER_RULES: Rule[] = [
  ["rm -rf /", "deny"],
  ["rm -rf /*", "deny"],
  ["rm -fr /", "deny"],
  ["rm -rf ~", "deny"],
  ["rm -rf ~/*", "deny"],
  ["mkfs*", "deny"],
  ["dd *", "deny"],
  [":(){ :|:& };:", "deny"],
];

const RANK: Record<Decision, number> = { allow: 0, ask: 1, deny: 2 };

/** Combine decisions: deny > ask > allow. Empty input defaults to "ask". */
export function mostRestrictive(decisions: Decision[]): Decision {
  let worst: Decision = "ask";
  let worstRank = -1;
  let sawAny = false;
  for (const d of decisions) {
    sawAny = true;
    if (RANK[d] > worstRank) {
      worst = d;
      worstRank = RANK[d];
    }
  }
  return sawAny ? worst : "ask";
}
