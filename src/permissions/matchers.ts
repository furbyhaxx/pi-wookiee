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

/**
 * Split a compound command into segments on shell operators while respecting
 * single and double quotes plus backslash escapes.
 */
export function splitCommand(command: string): string[] {
  const out: string[] = [];
  let buf = "";
  let quote: "single" | "double" | undefined;
  let escaped = false;

  const flush = () => {
    const part = buf.trim();
    if (part) out.push(part);
    buf = "";
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    const next = command[i + 1];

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

    if (ch === "&" && next === "&") {
      flush();
      i += 1;
      continue;
    }
    if (ch === "|" && next === "|") {
      flush();
      i += 1;
      continue;
    }
    if (ch === "|" || ch === ";" || ch === "\n") {
      flush();
      continue;
    }

    buf += ch;
  }

  flush();
  return out;
}

/**
 * Built-in catastrophic-command denials — a HARD FLOOR.
 *
 * Intentionally NARROW: only commands with no legitimate development use
 * (full root/home wipe, filesystem format, fork bomb). They are deliberately
 * precise so they never block legitimate absolute-path operations like
 * `rm -rf /home/user/project/node_modules` — broader/ambiguous deletes fall
 * through to the default `ask` (judge or user prompt), never to `allow`.
 *
 * These are NOT user-overridable: they combine via most-restrictive, so a
 * `deny` always wins. That is intentional for this tiny set of unambiguously
 * destructive commands. (This refines the spec's "config-overridable" note:
 * the hard floor is fixed; everything else is fully config-driven.)
 *
 * Note on prefix semantics: `"rm -rf /"` matches `rm -rf /` and
 * `rm -rf / --no-preserve-root` (trailing tokens) but NOT `rm -rf /home/...`
 * (the `/` token must match exactly). The literal shell-glob `rm -rf /*`
 * therefore is NOT hard-denied here; it falls through to `ask`.
 *
 * Targets are LITERAL (root /, home ~, cwd ., parent ..) — wildcard-target
 * forms like `rm -rf *` are intentionally NOT included because the prefix
 * matcher treats trailing `*` as a wildcard that would over-block every
 * `rm -rf <path>`; such glob-target deletes fall through to `ask`.
 */
export const DANGER_RULES: Rule[] = [
  // full root wipe
  ["rm -rf /", "deny"],
  ["rm -fr /", "deny"],
  // home wipe
  ["rm -rf ~", "deny"],
  ["rm -fr ~", "deny"],
  ["rm -rf ~/", "deny"],
  ["rm -fr ~/", "deny"],
  // current-directory wipe
  ["rm -rf .", "deny"],
  ["rm -fr .", "deny"],
  ["rm -rf ./", "deny"],
  ["rm -fr ./", "deny"],
  // parent-directory wipe
  ["rm -rf ..", "deny"],
  ["rm -fr ..", "deny"],
  ["rm -rf ../", "deny"],
  ["rm -fr ../", "deny"],
  // filesystem format
  ["mkfs*", "deny"],
  // fork bomb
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
