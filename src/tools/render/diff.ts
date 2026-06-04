/**
 * Build a display diff in the grammar `renderDiff` parses:
 *   /^([+-\s])(\s*\d*)\s(.*)$/   →  prefix, right-aligned line number, content.
 *
 * We don't ship pi's `generateDiffString` (not exported at runtime), and our
 * edits are exact substring replacements, so a common prefix/suffix trim gives
 * a tight, correct hunk: removed lines numbered against the old file, added
 * lines against the new file. Counts feed the "Added X, removed Y" summary.
 */

export interface DiffResult {
  text: string;
  added: number;
  removed: number;
}

export interface DiffOptions {
  /** Context lines to keep around the change (default 0). */
  context?: number;
}

export function buildDiffText(oldContent: string, newContent: string, opts: DiffOptions = {}): DiffResult {
  if (oldContent === newContent) return { text: "", added: 0, removed: 0 };

  const oldLines = oldContent.split("\n");
  const newLines = newContent.split("\n");

  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const context = Math.max(0, opts.context ?? 0);
  const ctxStart = Math.max(0, prefix - context);

  const removedStart = prefix;
  const removedEnd = oldLines.length - suffix;
  const addedStart = prefix;
  const addedEnd = newLines.length - suffix;

  const width = String(Math.max(oldLines.length, newLines.length)).length;
  const fmt = (sign: "+" | "-" | " ", num: number, content: string) =>
    `${sign}${String(num).padStart(width)} ${content}`;

  const out: string[] = [];
  for (let i = ctxStart; i < prefix; i++) out.push(fmt(" ", i + 1, oldLines[i]));
  for (let i = removedStart; i < removedEnd; i++) out.push(fmt("-", i + 1, oldLines[i]));
  for (let i = addedStart; i < addedEnd; i++) out.push(fmt("+", i + 1, newLines[i]));
  const ctxEnd = Math.min(oldLines.length, removedEnd + context);
  for (let i = removedEnd; i < ctxEnd; i++) out.push(fmt(" ", i + 1, oldLines[i]));

  return { text: out.join("\n"), added: addedEnd - addedStart, removed: removedEnd - removedStart };
}
