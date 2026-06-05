import { truncateToWidth, type Component } from "@earendil-works/pi-tui";
import { keyHint, renderDiff } from "@earendil-works/pi-coding-agent";
import { headerLine, bodyLines, intentLine, BULLET, CONNECTOR } from "./frame.ts";
import { readSummary, writeSummary, editSummary, findSummary, grepSummary, countGrepMatches } from "./summaries.ts";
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

/** Human-readable verb per tool — now consistent across all tools. */
const VERB: Record<string, string> = {
  file_read: "Read",
  file_write: "Write",
  file_edit: "Update",
  find: "Find",
  grep: "Grep",
  shell: "Shell Exec",
  shell_write: "Shell Input",
  shells: "List Shells",
};

type Theme = { fg?: (key: string, s: string) => string; bold?: (s: string) => string } | undefined;
interface ResultLike { content?: Array<{ type: string; text?: string; mimeType?: string }>; details?: any }
interface ResultOpts { expanded?: boolean; isPartial?: boolean }

/** Blink animation state stored in ctx.state per tool call. */
interface BlinkState {
  _blinkTimer?: ReturnType<typeof setInterval>;
  _blinkFrame: number;
}

/** Blink frames: alternate between normal and muted colour on the same bullet character. */
const BLINK_INTERVAL_MS = 500;

function comp(lines: string[]): Component {
  return {
    render: (width: number) => {
      const safeLines = lines.map((line) => line.replace(/\r\n?|\n/g, " ↵ "));
      return Number.isFinite(width) && width > 0 ? safeLines.map((l) => truncateToWidth(l, width)) : safeLines;
    },
    invalidate: () => {},
  };
}

function fg(theme: Theme, key: string, s: string): string {
  return theme?.fg ? theme.fg(key, s) : s;
}
function bold(theme: Theme, s: string): string {
  return theme?.bold ? theme.bold(s) : s;
}

function ansiRegex(): RegExp {
  const st = "(?:\\u0007|\\u001B\\u005C|\\u009C)";
  const osc = `(?:\\u001B\\][\\s\\S]*?${st})`;
  const csi = "[\\u001B\\u009B][[\\]()#;?]*(?:\\d{1,4}(?:[;:]\\d{0,4})*)?[\\dA-PR-TZcf-nq-uy=><~]";
  return new RegExp(`${osc}|${csi}`, "g");
}
const ANSI_RE = ansiRegex();

function stripAnsi(s: string): string {
  return s.includes("\u001B") || s.includes("\u009B") ? s.replace(ANSI_RE, "") : s;
}

function sanitizeDisplayText(s: string): string {
  const normalized = stripAnsi(s).replace(/\r\n?/g, "\n").replace(/\t/g, "   ");
  return Array.from(normalized).filter((char) => {
    const code = char.codePointAt(0);
    if (code === undefined) return false;
    if (code === 0x0a) return true;
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return false;
    if (code >= 0xfff9 && code <= 0xfffb) return false;
    return true;
  }).join("");
}

function oneLine(s: unknown): string {
  return sanitizeDisplayText(String(s ?? "")).replace(/\n+/g, " ↵ ").trim();
}

function textOf(result: ResultLike): string {
  const raw = (result.content ?? []).map((c) => (c.type === "image" ? "" : c.text ?? "")).join("\n");
  return sanitizeDisplayText(raw);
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
function colorDiff(diff: string): string[] {
  const safeDiff = sanitizeDisplayText(diff);
  try {
    return renderDiff(safeDiff).split("\n");
  } catch {
    return safeDiff.split("\n");
  }
}

/**
 * Manage the blink animation for the bullet while a tool call is in-flight.
 * Returns a pre-styled bullet string: blinking when pending, green on success, red on error.
 */
function animatedBullet(theme: Theme, ctx: any): string {
  const state = ctx?.state as BlinkState | undefined;
  if (!state) return fg(theme, "toolTitle", BULLET);

  const isPartial: boolean = ctx?.isPartial ?? true;
  const isError: boolean = ctx?.isError ?? false;

  if (!isPartial) {
    // Execution done — kill timer, show final state colour.
    if (state._blinkTimer != null) {
      clearInterval(state._blinkTimer);
      state._blinkTimer = undefined;
    }
    return isError ? fg(theme, "error", BULLET) : fg(theme, "success", BULLET);
  }

  // Still running — start timer once.
  if (state._blinkTimer == null) {
    state._blinkFrame = 0;
    state._blinkTimer = setInterval(() => {
      state._blinkFrame = (state._blinkFrame + 1) % 2;
      ctx.invalidate?.();
    }, BLINK_INTERVAL_MS);
  }

  const frame = state._blinkFrame ?? 0;
  // Frame 0 = bright (toolTitle), Frame 1 = dim (muted) — creates a visible blink.
  return frame === 0
    ? fg(theme, "toolTitle", BULLET)
    : fg(theme, "muted", BULLET);
}

export interface ToolRenderers {
  renderShell: "self";
  renderCall: (args: any, theme: Theme, ctx: any) => Component;
  renderResult: (result: ResultLike, options: ResultOpts, theme: Theme, ctx: any) => Component;
}

/** Styled connector glyph (muted). */
function styledConnector(theme: Theme): string {
  return fg(theme, "muted", CONNECTOR);
}

function header(theme: Theme, name: string, target: string, bullet: string, reason?: string): Component {
  const verb = bold(theme, fg(theme, "toolTitle", VERB[name] ?? name));
  const lines = [headerLine(`${verb}(${fg(theme, "accent", target)})`, bullet)];
  if (reason) lines.push(intentLine(fg(theme, "muted", reason)));
  return comp(lines);
}

function callTarget(name: string, args: any): string {
  switch (name) {
    case "file_read":
    case "file_write":
      return oneLine(args?.path ?? "?");
    case "file_edit": {
      const edits: any[] = args?.edits ?? [];
      const first = oneLine(edits[0]?.path ?? "?");
      return edits.length > 1 ? `${first} ${fg(undefined, "muted", `+${edits.length - 1} more`)}` : first;
    }
    case "find":
    case "grep": {
      const pat = trunc(oneLine(args?.pattern ?? ""));
      return args?.path ? `${pat} in ${oneLine(args.path)}` : pat;
    }
    case "shell": {
      const t = args?.type && args.type !== "oneshot" ? ` · ${oneLine(args.type)}` : "";
      return `${trunc(oneLine(args?.command ?? ""))}${t}`;
    }
    case "shell_write":
      return `→ session ${oneLine(args?.session_id ?? "?")}`;
    case "shells":
      return `${oneLine(args?.action ?? "?")}${args?.session_id != null ? ` ${oneLine(args.session_id)}` : ""}`;
    default:
      return "";
  }
}

export function makeToolRenderers(name: string, cap: number, showReason = true): ToolRenderers {
  return {
    renderShell: "self",

    renderCall: (args, theme, ctx) => {
      const rawReason = typeof args?.reason === "string" ? oneLine(args.reason) : "";
      const reason = showReason && rawReason ? rawReason : undefined;
      const bullet = animatedBullet(theme, ctx);

      // For file_edit: when multiple files, the "+N more" part needs muted styling with the real theme.
      let target = callTarget(name, args);
      if (name === "file_edit") {
        const edits: any[] = args?.edits ?? [];
        const first = oneLine(edits[0]?.path ?? "?");
        target = edits.length > 1
          ? `${first} ${fg(theme, "muted", `+${edits.length - 1} more`)}`
          : first;
      }

      return header(theme, name, target, bullet, reason);
    },

    renderResult: (result, options, theme, ctx) => {
      const expanded = options.expanded ?? false;
      const dim = (s: string) => fg(theme, "muted", s);
      const connector = styledConnector(theme);

      const out = (summary: string, lines?: string[], tail = false) =>
        comp(bodyLines({ summary, lines, collapsedLines: cap, expanded, tail, expandHint: expandHint(), dim, connector }));

      const d = result.details ?? {};
      const text = textOf(result);

      switch (name) {
        case "file_read": {
          if (d.kind === "image") return out(dim(readSummary({ kind: "image", scaled: d.mimeType ? `${d.mimeType}${d.scaled ? " (scaled)" : ""}` : "(scaled)" })));
          if (d.kind === "dir") {
            const lines = text ? text.split("\n").filter((l) => l.length) : [];
            return out(dim(readSummary({ kind: "dir", entries: lines.length })), lines.map((l) => fg(theme, "toolOutput", l)));
          }
          const lines = text ? text.split("\n") : [];
          const body = gutter(lines, typeof d.offset === "number" ? d.offset : 1).map((l) => fg(theme, "toolOutput", l));
          return out(dim(readSummary({ kind: "file", lines: lines.length, bytes: Buffer.byteLength(text) })), body);
        }

        case "file_write":
          return out(dim(writeSummary({ lines: d.lines ?? text.split("\n").length, bytes: d.bytes ?? Buffer.byteLength(text) })));

        case "file_edit": {
          const summary = dim(editSummary({ files: d.fileCount ?? (d.files?.length ?? 1), added: d.added ?? 0, removed: d.removed ?? 0 }));
          const body = d.diff ? colorDiff(d.diff) : [];
          return out(summary, body);
        }

        case "find": {
          const trimmed = text.trim();
          if (!trimmed || trimmed === "No files found matching pattern") return out(dim(findSummary(0)));
          const lines = trimmed.split("\n").filter((l) => l.length);
          return out(dim(findSummary(lines.length)), lines.map((l) => fg(theme, "toolOutput", l)));
        }

        case "grep": {
          const trimmed = text.trim();
          if (!trimmed || trimmed === "No matches found") return out(dim(grepSummary(0)));
          const lines = trimmed.split("\n").filter((l) => l.length);
          return out(dim(grepSummary(countGrepMatches(trimmed))), lines.map((l) => fg(theme, "toolOutput", l)));
        }

        case "shell": {
          if (d.taskId != null && d.kind) {
            const kindLabel = d.kind === "monitor" ? "Monitor" : "Shell";
            return out(`${fg(theme, "success", "▶")} ${dim(`${kindLabel} task ${d.taskId} started`)}`);  
          }
          if (d.exitCode !== undefined || d.timedOut) {
            const lines = text.split("\n").slice(1); // drop the "exit N" / "Timed out." prefix line
            const lineCount = d.lines ?? lines.length;

            // Colour exit code: green for 0, red for anything else; timed-out always red.
            const exitPart = d.timedOut
              ? fg(theme, "error", "timed out · killed")
              : d.exitCode === 0
                ? fg(theme, "success", `exit ${d.exitCode}`)
                : fg(theme, "error", `exit ${d.exitCode}`);

            const metaParts: string[] = [
              `${lineCount} line${lineCount === 1 ? "" : "s"}`,
              ...(typeof d.durationMs === "number" && !d.timedOut ? [`${d.durationMs}ms`] : []),
            ];
            const summary = `${exitPart} ${dim("·")} ${dim(metaParts.join(" · "))}`;
            return out(summary, lines.map((l) => fg(theme, "toolOutput", l)), true);
          }
          const [first, ...rest] = text.split("\n");
          return out(first ?? "", rest, true);
        }

        case "shells": {
          if (Array.isArray(d.sessions)) {
            const safeSessions = (d.sessions as SessionRow[]).map((s) => ({
              ...s,
              kind: oneLine(s.kind),
              command: oneLine(s.command),
            }));
            const rows = sessionsTable(
              safeSessions,
              (s) => fg(theme, "success", s),   // ▶ running = green
              (s) => fg(theme, "muted", s),      // ✓ done = muted
            );
            return out(
              dim(`${safeSessions.length} session${safeSessions.length === 1 ? "" : "s"}`),
              rows.map((r) => fg(theme, "toolOutput", r)),
            );
          }
          if (d.taskId != null) {
            const lines = text ? text.split("\n") : [];
            const runLabel = d.running ? fg(theme, "success", "running") : dim("done");
            return out(
              `${dim(`task ${d.taskId}`)} ${dim("(")}${runLabel}${dim(")")} ${dim("·")} ${dim(`${lines.length} line${lines.length === 1 ? "" : "s"}`)}`,
              lines.map((l) => fg(theme, "toolOutput", l)),
              true,
            );
          }
          return out(dim(text.split("\n")[0] ?? ""));
        }

        case "shell_write":
          return out(d.ok
            ? dim(`sent${typeof d.bytes === "number" ? ` ${d.bytes} bytes` : ""}`)
            : fg(theme, "error", text || "write failed"));

        default:
          return out(text.split("\n")[0] ?? "", text.split("\n").slice(1));
      }
    },
  };
}
