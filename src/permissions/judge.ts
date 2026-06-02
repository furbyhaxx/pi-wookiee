import type { MatchTrace, PermissionRequest } from "./types.ts";

export interface JudgeVerdict {
  action: "allow" | "deny" | "suggest";
  suggestion?: "allow" | "deny";
  reason: string;
}

export interface JudgeMessage {
  role: "user" | "system";
  content: string;
}

const SYSTEM = [
  "You are a security gatekeeper for an AI coding agent's tool calls.",
  'Respond with ONLY a JSON object: {"action":"allow"|"deny"|"suggest","suggestion"?:"allow"|"deny","reason":string}.',
  "allow = clearly safe; deny = clearly dangerous; suggest = let a human decide (include your suggestion).",
  "Be concise. Default to suggest when unsure.",
].join(" ");

export function buildJudgeMessages(req: PermissionRequest, traces: MatchTrace[]): JudgeMessage[] {
  const body = {
    tool: req.tool,
    params: req.params,
    reason: req.reason ?? null,
    cwd: req.cwd,
    matchedRules: traces,
  };
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: `Evaluate this tool call:\n${JSON.stringify(body, null, 2)}` },
  ];
}

export function parseJudgeResponse(text: string): JudgeVerdict {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const obj = JSON.parse(text.slice(start, end + 1));
      const action = obj.action === "allow" || obj.action === "deny" ? obj.action : "suggest";
      const verdict: JudgeVerdict = { action, reason: typeof obj.reason === "string" ? obj.reason : "" };
      if (obj.suggestion === "allow" || obj.suggestion === "deny") verdict.suggestion = obj.suggestion;
      return verdict;
    } catch {
      /* fall through */
    }
  }
  return { action: "suggest", reason: "judge response was not valid JSON" };
}

export type ModelCall = (messages: JudgeMessage[]) => Promise<string>;

/** Run the judge; any error → a `suggest` verdict (never throws). */
export async function runJudge(
  req: PermissionRequest,
  traces: MatchTrace[],
  modelCall: ModelCall,
): Promise<JudgeVerdict> {
  try {
    const text = await modelCall(buildJudgeMessages(req, traces));
    return parseJudgeResponse(text);
  } catch (err: any) {
    return { action: "suggest", reason: `judge unavailable: ${err?.message ?? err}` };
  }
}
