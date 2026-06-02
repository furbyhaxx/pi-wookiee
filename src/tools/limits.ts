import { parseSize } from "../config/index.ts";

export function clampLimit(value: number | undefined, opts: { default: number; max: number }): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return opts.default;
  return Math.min(Math.floor(value), opts.max);
}

/** Parse a config size string (e.g. "50KB") to bytes; fall back on missing/bad input. */
export function resolveSizeBytes(value: unknown, fallbackBytes: number): number {
  if (typeof value !== "string") return fallbackBytes;
  try {
    return parseSize(value);
  } catch {
    return fallbackBytes;
  }
}
