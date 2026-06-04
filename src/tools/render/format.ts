/** Pure body-formatting helpers used by the tool renderers. */

/** Prefix each line with a right-aligned line number gutter ("  N  text"). */
export function gutter(lines: string[], startLine = 1): string[] {
  const width = String(startLine + lines.length - 1).length;
  return lines.map((line, i) => `${String(startLine + i).padStart(width)}  ${line}`);
}

export interface SessionRow {
  id: number;
  kind: string;
  command: string;
  running: boolean;
}

/** Render one aligned row per shell session with a running/done glyph. */
export function sessionsTable(sessions: SessionRow[]): string[] {
  if (sessions.length === 0) return [];
  const idW = Math.max(...sessions.map((s) => String(s.id).length));
  const kindW = Math.max(...sessions.map((s) => s.kind.length));
  return sessions.map(
    (s) => `${s.running ? "▶" : "✓"} ${String(s.id).padEnd(idW)}  ${s.kind.padEnd(kindW)}  ${s.command}`,
  );
}
