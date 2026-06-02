import { registerToolOptionsSchema, type ToolOptionsValidator } from "../config/index.ts";

const limitObj: ToolOptionsValidator = (o) => {
  const errs: string[] = [];
  const lim = (o as any).limit;
  if (lim !== undefined && (typeof lim !== "object" || lim === null)) errs.push("options.limit must be a mapping");
  return errs;
};

export function registerToolOptionsSchemas(): void {
  for (const t of ["file_read", "find", "grep"]) registerToolOptionsSchema(t, limitObj);
  registerToolOptionsSchema("shell", (o) => {
    const errs: string[] = [];
    const bg = (o as any).background;
    if (bg && typeof bg.max_concurrent !== "undefined" && typeof bg.max_concurrent !== "number") errs.push("shell.options.background.max_concurrent must be a number");
    return errs;
  });
}
