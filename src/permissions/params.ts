/**
 * Resolve a matcher spec to the string values it selects from tool params.
 * Supports plain keys ("path") and a single array-projection ("edits[].path").
 */
export function resolveParamValues(params: Record<string, unknown>, spec: string): string[] {
  const arrayMatch = /^([^[]+)\[\]\.(.+)$/.exec(spec);
  if (arrayMatch) {
    const [, arrayKey, field] = arrayMatch;
    const arr = params[arrayKey];
    if (!Array.isArray(arr)) return [];
    const out: string[] = [];
    for (const item of arr) {
      if (item && typeof item === "object") {
        const v = (item as Record<string, unknown>)[field];
        if (typeof v === "string") out.push(v);
      }
    }
    return out;
  }
  const v = params[spec];
  return typeof v === "string" ? [v] : [];
}
