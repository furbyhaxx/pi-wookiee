/** Pure `⎿` summary-line builders. Kept self-contained (own size formatter)
 *  so they're deterministic and don't depend on pi internals. */

export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

export type ReadSummary =
  | { kind: "file"; lines: number; bytes: number }
  | { kind: "dir"; entries: number }
  | { kind: "image"; scaled: string };

export function readSummary(s: ReadSummary): string {
  if (s.kind === "dir") return `Listed ${s.entries} ${s.entries === 1 ? "entry" : "entries"}`;
  if (s.kind === "image") return `Image ${s.scaled}`;
  return `Read ${plural(s.lines, "line")} (${humanSize(s.bytes)})`;
}

export function writeSummary(s: { lines: number; bytes: number }): string {
  return `Wrote ${plural(s.lines, "line")} (${humanSize(s.bytes)})`;
}

export function editSummary(s: { files: number; added: number; removed: number }): string {
  return `Updated ${plural(s.files, "file")} · +${s.added} −${s.removed}`;
}

export function findSummary(files: number): string {
  return files === 0 ? "No files found" : `Found ${plural(files, "file")}`;
}

export function grepSummary(matches: number): string {
  if (matches === 0) return "No matches";
  return `Found ${matches} match${matches === 1 ? "" : "es"}`;
}

/** Count grep result lines of the form `path:line: text` (skip context/notice lines). */
export function countGrepMatches(text: string): number {
  return text.split("\n").filter((l) => /^.+:\d+: /.test(l)).length;
}

export interface ShellSummary {
  exitCode?: number | null;
  timedOut?: boolean;
  lines: number;
  durationMs?: number;
}

export function shellSummary(s: ShellSummary): string {
  const parts: string[] = [];
  if (s.timedOut) parts.push("timed out", "killed");
  else parts.push(`exit ${s.exitCode ?? "?"}`);
  parts.push(plural(s.lines, "line"));
  if (typeof s.durationMs === "number" && !s.timedOut) parts.push(`${s.durationMs}ms`);
  return parts.join(" · ");
}
