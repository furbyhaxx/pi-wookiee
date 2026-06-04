import { truncateToWidth, type Component } from "@earendil-works/pi-tui";
import { keyHint, renderDiff } from "@earendil-works/pi-coding-agent";
import { headerLine, bodyLines, intentLine } from "./frame.ts";
import { readSummary, writeSummary, editSummary, shellSummary, findSummary, grepSummary, countGrepMatches } from "./summaries.ts";
import { gutter, sessionsTable, type SessionRow } from "./format.ts";

/** Default collapsed-body caps per tool (overridable via display_options.collapsed_lines). */
export const DEFAULT_CAPS: Record<string, number> = {
  file_read: 15,
  file_write: 0,
  file_edit: 20,
  find: 20,
  grep: 20,
  shell: 15,
  shell_write: 0,
  shells: 30,
};

const VERB: Record<string, string> = {
  file_read: "Read",
  file_write: "Write",
  file_edit: "Update",
  find: "Find",
  grep: "Grep",
  shell: "shell",
  shell_write: "shell_write",
  shells: "shells",
};

type Theme = { fg?: (key: string, s: string) => string; bold?: (s: string) => string } | undefined;
interface ResultLike { content?: Array<{ type: string; text?: string; mimeType?: string }>; details?: any }
interface ResultOpts { expanded?: boolean; isPartial?: boolean }

function comp(lines: string[]): Component {
  // Every rendered line MUST fit the terminal width or pi's TUI hard-crashes
  // ("Rendered line N exceeds terminal width"). truncateToWidth is ANSI-aware.
  return {
    render: (width: number) =>
      Number.isFinite(width) && width > 0 ? lines.map((l) => truncateToWidth(l, width)) : lines,
    invalidate: () => {},
  };
}
function fg(theme: Theme, key: string, s: string): string {
  return theme?.fg ? theme.fg(key, s) : s;
}
function bold(theme: Theme, s: string): string {
  return theme?.bold ? theme.bold(s) : s;
}
function textOf(result: ResultLike): string {
  return (result.content ?? []).map((c) => (c.type === "image" ? "" : c.text ?? "")).join("\n");
}
function expandHint(): string {
  try {
    return keyHint("app.tools.expand" as any, "to expand");
  } catch {
    return "ctrl+r to expand";
  }
}
function trunc(s: string, n = 64): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
/** Colorize a diff via pi's renderDiff, degrading to plain text when the TUI
 *  theme isn't initialized (non-interactive render / tests). */
function colorDiff(diff: string): string[] {
  try {
    return renderDiff(diff).split("\n");
  } catch {
    return diff.split("\n");
  }
}

export interface ToolRenderers {
  renderShell: "self";
  renderCall: (args: any, theme: Theme, ctx: any) => Component;
  renderResult: (result: ResultLike, options: ResultOpts, theme: Theme, ctx: any) => Component;
}

function header(theme: Theme, name: string, target: string, reason?: string): Component {
  const verb = bold(theme, fg(theme, "toolTitle", VERB[name] ?? name));
  const lines = [headerLine(`${verb}(${fg(theme, "accent", target)})`)];
  if (reason) lines.push(intentLine(fg(theme, "muted", reason)));
  return comp(lines);
}

function callTarget(name: string, args: any): string {
  switch (name) {
    case "file_read":
    case "file_write":
      return String(args?.path ?? "?");
    case "file_edit": {
      const edits: any[] = args?.edits ?? [];
      const first = edits[0]?.path ?? "?";
      return edits.length > 1 ? `${first} +${edits.length - 1}` : String(first);
    }
    case "find":
    case "grep": {
      const pat = trunc(String(args?.pattern ?? ""));
      return args?.path ? `${pat} in ${args.path}` : pat;
    }
    case "shell": {
      const t = args?.type && args.type !== "oneshot" ? ` · ${args.type}` : "";
      return `${trunc(String(args?.command ?? ""))}${t}`;
    }
    case "shell_write":
      return `→ session ${args?.session_id ?? "?"}`;
    case "shells":
      return `${args?.action ?? "?"}${args?.session_id != null ? ` ${args.session_id}` : ""}`;
    default:
      return "";
  }
}

export function makeToolRenderers(name: string, cap: number, showReason = true): ToolRenderers {
  return {
    renderShell: "self",
    renderCall: (args, theme) => {
      const reason = showReason && typeof args?.reason === "string" && args.reason.trim() ? args.reason.trim() : undefined;
      return header(theme, name, callTarget(name, args), reason);
    },
    renderResult: (result, options, theme) => {
      const expanded = options.expanded ?? false;
      const dim = (s: string) => fg(theme, "muted", s);
      const out = (summary: string, lines?: string[], tail = false) =>
        comp(bodyLines({ summary, lines, collapsedLines: cap, expanded, tail, expandHint: expandHint(), dim }));
      const d = result.details ?? {};
      const text = textOf(result);

      switch (name) {
        case "file_read": {
          if (d.kind === "image") return out(`Image${d.mimeType ? ` ${d.mimeType}` : ""}${d.scaled ? " (scaled)" : ""}`);
          if (d.kind === "dir") {
            const lines = text ? text.split("\n").filter((l) => l.length) : [];
            return out(readSummary({ kind: "dir", entries: lines.length }), lines.map((l) => fg(theme, "toolOutput", l)));
          }
          const lines = text ? text.split("\n") : [];
          const body = gutter(lines, typeof d.offset === "number" ? d.offset : 1).map((l) => fg(theme, "toolOutput", l));
          return out(readSummary({ kind: "file", lines: lines.length, bytes: Buffer.byteLength(text) }), body);
        }
        case "file_write":
          return out(writeSummary({ lines: d.lines ?? text.split("\n").length, bytes: d.bytes ?? Buffer.byteLength(text) }));
        case "file_edit": {
          const summary = editSummary({ files: d.fileCount ?? (d.files?.length ?? 1), added: d.added ?? 0, removed: d.removed ?? 0 });
          const body = d.diff ? colorDiff(d.diff) : [];
          return out(summary, body);
        }
        case "find": {
          const trimmed = text.trim();
          if (!trimmed || trimmed === "No files found matching pattern") return out(findSummary(0));
          const lines = trimmed.split("\n").filter((l) => l.length);
          return out(findSummary(lines.length), lines.map((l) => fg(theme, "toolOutput", l)));
        }
        case "grep": {
          const trimmed = text.trim();
          if (!trimmed || trimmed === "No matches found") return out(grepSummary(0));
          const lines = trimmed.split("\n").filter((l) => l.length);
          return out(grepSummary(countGrepMatches(trimmed)), lines.map((l) => fg(theme, "toolOutput", l)));
        }
        case "shell": {
          if (d.taskId != null && d.kind) return out(`▶ task ${d.taskId} started (${d.kind})`);
          if (d.exitCode !== undefined || d.timedOut) {
            const lines = text.split("\n").slice(1); // drop the "exit N" / "Timed out." prefix line
            const summary = shellSummary({ exitCode: d.exitCode, timedOut: d.timedOut, lines: d.lines ?? lines.length, durationMs: d.durationMs });
            return out(summary, lines.map((l) => fg(theme, "toolOutput", l)), true);
          }
          const [first, ...rest] = text.split("\n");
          return out(first ?? "", rest, true);
        }
        case "shells": {
          if (Array.isArray(d.sessions)) {
            const rows = sessionsTable(d.sessions as SessionRow[]);
            return out(`${d.sessions.length} session${d.sessions.length === 1 ? "" : "s"}`, rows.map((r) => fg(theme, "toolOutput", r)));
          }
          if (d.taskId != null) {
            const lines = text ? text.split("\n") : [];
            return out(`task ${d.taskId}${d.running ? " (running)" : ""} · ${lines.length} line${lines.length === 1 ? "" : "s"}`, lines.map((l) => fg(theme, "toolOutput", l)), true);
          }
          return out(text.split("\n")[0] ?? "");
        }
        case "shell_write":
          return out(d.ok ? `sent${typeof d.bytes === "number" ? ` ${d.bytes} bytes` : ""}` : text || "write failed");
        default:
          return out(text.split("\n")[0] ?? "", text.split("\n").slice(1));
      }
    },
  };
}
