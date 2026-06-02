/** Returns an array of error strings (empty = valid). */
export type ToolOptionsValidator = (options: Record<string, unknown>) => string[];

const registry = new Map<string, ToolOptionsValidator>();

/** Cycle-3 tools call this to let the loader validate their `options` block. */
export function registerToolOptionsSchema(toolName: string, validator: ToolOptionsValidator): void {
  registry.set(toolName, validator);
}

export function getToolOptionsValidator(toolName: string): ToolOptionsValidator | undefined {
  return registry.get(toolName);
}

export function resetToolOptionsSchemas(): void {
  registry.clear();
}
