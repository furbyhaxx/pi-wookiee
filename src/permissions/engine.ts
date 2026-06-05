import { isAbsolute, resolve } from "node:path";
import { homedir } from "node:os";
import type { Decision, WookieeConfig } from "../config/index.ts";
import type { Evaluation, MatchTrace, Outcome, PermissionRequest } from "./types.ts";
import { resolveParamValues } from "./params.ts";
import { DANGER_RULES, matchCommandPrefix, matchGlob, mostRestrictive, splitCommand } from "./matchers.ts";
import { grantKey } from "./grants.ts";
import type { JudgeVerdict } from "./judge.ts";

function expandPath(value: string, cwd: string): string {
  let v = value;
  if (v === "~") v = homedir();
  else if (v.startsWith("~/")) v = `${homedir()}/${v.slice(2)}`;
  return isAbsolute(v) ? v : resolve(cwd, v);
}

/**
 * Normalize a path RULE pattern so it can match the absolute path we test against.
 * Paths are matched as absolute, so a relative ("./**") or "~"-based pattern must be
 * anchored too: expand "~", resolve "./" / "../" / bare-relative patterns against cwd.
 * Absolute patterns ("/tmp/**") and bare globs ("**\/.env", "*.ts") are left as-is so
 * they keep matching anywhere.
 */
function normalizePattern(pattern: string, cwd: string): string {
  if (pattern === "~") return homedir();
  if (pattern.startsWith("~/")) return `${homedir()}/${pattern.slice(2)}`;
  if (pattern.startsWith("/") || pattern.startsWith("*")) return pattern;
  // "./x", "../x", or bare-relative "x" → anchor to cwd
  return resolve(cwd, pattern);
}

function matchPathCategory(rules: Array<[string, Decision]>, absPath: string, cwd: string): { decision: Decision; pattern: string } | undefined {
  let hit: { decision: Decision; pattern: string } | undefined;
  for (const [pattern, decision] of rules) {
    // normalize for matching, but report the ORIGINAL pattern in the trace
    if (matchGlob(absPath, normalizePattern(pattern, cwd))) hit = { decision, pattern };
  }
  return hit;
}

function matchCommandCategory(rules: Array<[string, Decision]>, command: string): { decision: Decision; pattern: string } | undefined {
  let hit: { decision: Decision; pattern: string } | undefined;
  for (const [pattern, decision] of rules) {
    if (matchCommandPrefix(command, pattern)) hit = { decision, pattern };
  }
  return hit;
}

export function evaluateRules(req: PermissionRequest, config: WookieeConfig): Evaluation {
  const tool = config.tools[req.tool];
  const traces: MatchTrace[] = [];
  const decisions: Decision[] = [];
  if (!tool) return { decision: "ask", traces };

  // Generic path matching: the param value IS a path. NOT for shell — a command
  // string is not a path; the shell branch below extracts real paths from its tokens.
  if (tool.path_matcher_param && req.tool !== "shell") {
    const pathRules = config.permissions.rules.paths ?? [];
    for (const raw of resolveParamValues(req.params, tool.path_matcher_param)) {
      const abs = expandPath(raw, req.cwd);
      const hit = matchPathCategory(pathRules, abs, req.cwd);
      if (hit) { traces.push({ category: "paths", pattern: hit.pattern, decision: hit.decision, value: abs }); decisions.push(hit.decision); }
    }
  }

  if (tool.matcher_param) {
    const values = resolveParamValues(req.params, tool.matcher_param);
    const category = config.permissions.rules[req.tool] ?? [];
    if (req.tool === "shell") {
      const pathRules = config.permissions.rules.paths ?? [];
      for (const command of values) {
        // hard-floor danger check against the FULL command (catches multi-token /
        // un-splittable patterns such as the fork bomb that splitCommand would break)
        const fullDanger = matchCommandCategory(DANGER_RULES, command);
        if (fullDanger) { traces.push({ category: "danger", pattern: fullDanger.pattern, decision: "deny", value: command }); decisions.push("deny"); }
        for (const segment of splitCommand(command)) {
          const danger = matchCommandCategory(DANGER_RULES, segment);
          if (danger) { traces.push({ category: "danger", pattern: danger.pattern, decision: "deny", value: segment }); decisions.push("deny"); }
          const userHit = matchCommandCategory(category, segment);
          if (userHit) { traces.push({ category: req.tool, pattern: userHit.pattern, decision: userHit.decision, value: segment }); decisions.push(userHit.decision); }
          for (const tok of segment.split(/\s+/).slice(1)) {
            if (tok.startsWith("-")) continue;
            if (tok.includes("/") || tok.startsWith("~")) {
              const abs = expandPath(tok, req.cwd);
              const ph = matchPathCategory(pathRules, abs, req.cwd);
              if (ph) { traces.push({ category: "paths", pattern: ph.pattern, decision: ph.decision, value: abs }); decisions.push(ph.decision); }
            }
          }
        }
      }
    } else {
      for (const value of values) {
        const hit = matchCommandCategory(category, value);
        if (hit) { traces.push({ category: req.tool, pattern: hit.pattern, decision: hit.decision, value }); decisions.push(hit.decision); }
      }
    }
  }

  return { decision: mostRestrictive(decisions), traces };
}

export type PromptChoice =
  | { kind: "allow-once" }
  | { kind: "allow-always"; category: string; pattern: string }
  | { kind: "deny"; reason?: string };

export interface DecideDeps {
  grants: { has(key: string): boolean; add(key: string): void };
  judge?: (req: PermissionRequest, traces: MatchTrace[]) => Promise<JudgeVerdict>;
  prompt?: (req: PermissionRequest, ev: Evaluation, suggestion?: JudgeVerdict) => Promise<PromptChoice>;
  hasUI: boolean;
  onAllowAlways?: (category: string, pattern: string) => Promise<void>;
}

function ruleDeny(ev: Evaluation): Outcome {
  const why = ev.traces.find((t) => t.decision === "deny");
  return { decision: "deny", reason: why ? `blocked by rule ${why.category}:${why.pattern}` : "blocked by policy", source: "rule" };
}

function shellSegments(req: PermissionRequest, matcherParam: string): string[] {
  return resolveParamValues(req.params, matcherParam).flatMap((command) => splitCommand(command));
}

function withMatcherValue(req: PermissionRequest, matcherParam: string, value: string): PermissionRequest {
  return {
    ...req,
    params: {
      ...req.params,
      [matcherParam]: value,
    },
  };
}

async function decideShellSegments(
  req: PermissionRequest,
  config: WookieeConfig,
  deps: DecideDeps,
  matcherParam: string,
): Promise<Outcome> {
  let source: Outcome["source"] = "rule";

  for (const segment of shellSegments(req, matcherParam)) {
    const segReq = withMatcherValue(req, matcherParam, segment);
    const ev = evaluateRules(segReq, config);
    if (ev.decision === "deny") return ruleDeny(ev);
    if (ev.decision === "allow") continue;

    const key = grantKey(req.tool, segment);
    if (deps.grants.has(key)) {
      if (source === "rule") source = "grant";
      continue;
    }

    let suggestion: JudgeVerdict | undefined;
    if (deps.judge) {
      const verdict = await deps.judge(segReq, ev.traces);
      if (verdict.action === "allow") {
        if (source === "rule") source = "judge";
        continue;
      }
      if (verdict.action === "deny") {
        return { decision: "deny", reason: verdict.reason, source: "judge" };
      }
      suggestion = verdict;
    }

    if (!deps.hasUI || !deps.prompt) {
      return { decision: "deny", reason: suggestion?.reason ?? "no UI to confirm this action; denied", source: "no-ui" };
    }

    const choice = await deps.prompt(segReq, ev, suggestion);
    if (choice.kind === "allow-once") {
      deps.grants.add(key);
      source = "user";
      continue;
    }
    if (choice.kind === "allow-always") {
      deps.grants.add(key);
      if (deps.onAllowAlways) await deps.onAllowAlways(choice.category, choice.pattern);
      source = "user";
      continue;
    }
    return { decision: "deny", reason: choice.reason ?? "denied by user", source: "user" };
  }

  return { decision: "allow", source };
}

export async function decide(req: PermissionRequest, config: WookieeConfig, deps: DecideDeps): Promise<Outcome> {
  const tool = config.tools[req.tool];
  if (tool && tool.enabled === false) {
    return { decision: "deny", reason: `tool '${req.tool}' is disabled by wookiee config`, source: "disabled" };
  }

  if (req.tool === "shell" && tool?.matcher_param) {
    return decideShellSegments(req, config, deps, tool.matcher_param);
  }

  const matcherValue = tool?.matcher_param ? resolveParamValues(req.params, tool.matcher_param).join(", ") : "";
  const key = grantKey(req.tool, matcherValue);

  const ev = evaluateRules(req, config);
  if (ev.decision === "allow") return { decision: "allow", source: "rule" };
  if (ev.decision === "deny") return ruleDeny(ev);

  if (deps.grants.has(key)) return { decision: "allow", source: "grant" };

  let suggestion: JudgeVerdict | undefined;
  if (deps.judge) {
    const verdict = await deps.judge(req, ev.traces);
    if (verdict.action === "allow") return { decision: "allow", source: "judge" };
    if (verdict.action === "deny") return { decision: "deny", reason: verdict.reason, source: "judge" };
    suggestion = verdict;
  }

  if (!deps.hasUI || !deps.prompt) {
    return { decision: "deny", reason: suggestion?.reason ?? "no UI to confirm this action; denied", source: "no-ui" };
  }

  const choice = await deps.prompt(req, ev, suggestion);
  if (choice.kind === "allow-once") {
    deps.grants.add(key);
    return { decision: "allow", source: "user" };
  }
  if (choice.kind === "allow-always") {
    deps.grants.add(key);
    if (deps.onAllowAlways) await deps.onAllowAlways(choice.category, choice.pattern);
    return { decision: "allow", source: "user" };
  }
  return { decision: "deny", reason: choice.reason ?? "denied by user", source: "user" };
}
