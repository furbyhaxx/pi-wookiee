import type { Decision } from "../config/index.ts";

export interface PermissionRequest {
  tool: string;
  params: Record<string, unknown>;
  cwd: string;
  reason?: string;
}

export interface MatchTrace {
  category: string;
  pattern: string;
  decision: Decision;
  value: string;
}

export interface Evaluation {
  decision: Decision;
  traces: MatchTrace[];
}

export interface Outcome {
  decision: "allow" | "deny";
  reason?: string;
  source: "rule" | "grant" | "judge" | "user" | "no-ui" | "claimed" | "disabled";
}
