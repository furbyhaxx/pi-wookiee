/**
 * Pure layout helpers for the Claude-Code-style tool frame:
 *
 *   ● Read(foo.ts)
 *     ⎿  Read 58 lines (1.9 KB)
 *          1  import ...
 *          … +55 lines (ctrl+r to expand)
 *
 * `renderShell: "self"` means a wookiee tool draws this entire frame itself.
 * The header comes from `renderCall`, the connector summary + body from
 * `renderResult`; the two stack inside the self-render container.
 *
 * These helpers are theme-agnostic — callers pre-style content lines and pass
 * an optional `dim` for the hint. That keeps the tricky layout/collapse math
 * unit-testable without pulling in the live pi theme.
 */

export const BULLET = "●";
export const CONNECTOR = "⎿";
export const INTENT = "↳";

/** A dim "intent" line under the header carrying the agent's `reason`. */
export function intentLine(reason: string): string {
  return `  ${INTENT} ${reason}`;
}

/** Column at which the connector summary text starts ("  ⎿  " = 5 cells). */
const BODY_INDENT = "     ";

export interface CollapseResult {
  shown: string[];
  hidden: number;
  /** true when the kept lines are the tail (elision is before them). */
  atTail: boolean;
}

export interface CollapseOptions {
  tail?: boolean;
  expanded?: boolean;
}

/** Keep at most `max` lines (head or tail); report how many were elided. */
export function collapse(lines: string[], max: number, opts: CollapseOptions = {}): CollapseResult {
  const tail = opts.tail ?? false;
  if (opts.expanded || max < 0 || lines.length <= max) {
    return { shown: lines, hidden: 0, atTail: tail };
  }
  const hidden = lines.length - max;
  const shown = tail ? lines.slice(lines.length - max) : lines.slice(0, max);
  return { shown, hidden, atTail: tail };
}

export function headerLine(title: string, bullet = BULLET): string {
  return `${bullet} ${title}`;
}

export interface BodyOptions {
  summary: string;
  lines?: string[];
  /** Max body lines when not expanded. <0 means no cap. Default: no cap. */
  collapsedLines?: number;
  tail?: boolean;
  expanded?: boolean;
  expandHint?: string;
  /** Style applied to the "… +N lines" hint (default: identity). */
  dim?: (s: string) => string;
  /** Pre-styled connector glyph (default: CONNECTOR). */
  connector?: string;
}

export function bodyLines(o: BodyOptions): string[] {
  const connector = o.connector ?? CONNECTOR;
  const out = [`  ${connector}  ${o.summary}`];
  const lines = o.lines ?? [];
  if (lines.length === 0) return out;

  const cap = o.collapsedLines ?? -1;
  const { shown, hidden, atTail } = collapse(lines, cap, { tail: o.tail, expanded: o.expanded });
  const dim = o.dim ?? ((s: string) => s);
  const hint = hidden > 0
    ? `${BODY_INDENT}${dim(`… +${hidden} line${hidden === 1 ? "" : "s"}${o.expandHint ? ` (${o.expandHint})` : ""}`)}`
    : undefined;

  const body = shown.map((l) => `${BODY_INDENT}${l}`);
  if (hint && atTail) return [...out, hint, ...body];
  if (hint) return [...out, ...body, hint];
  return [...out, ...body];
}
